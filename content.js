// content.js
console.log('[GPT Clone] loaded:', location.href);

const TURN_SEL = 'section[data-testid^="conversation-turn"]';

// One-time handoff keys used to pass the scraped chat from popup → new tab.
const GCC_ONESHOT_KEYS = ['gcc_pending', 'gcc_phase2', 'gcc_html', 'gcc_count', 'gcc_messages', 'gcc_ts'];

// Per-chat saved clones (gcc_chat_<id>) expire after 30 days.
const GCC_CHAT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GCC_PENDING_TTL_MS = 3 * 60 * 1000;

// Cap the priming context to prevent file attachment modal.
const GCC_CTX_MAX_CHARS = 8000;
const GCC_MSG_MAX_CHARS = 400;

// Startup sweep: drop expired per-chat clones.
(async () => {
  try {
    const all = await chrome.storage.local.get(null);
    const now = Date.now();
    const remove = [];
    const restamp = {};
    for (const [key, val] of Object.entries(all)) {
      if (!key.startsWith('gcc_chat_')) continue;
      const savedAt = val && val.savedAt;
      if (typeof savedAt !== 'number') {
        restamp[key] = { ...val, savedAt: now };
      } else if (now - savedAt > GCC_CHAT_TTL_MS) {
        remove.push(key);
      }
    }
    if (remove.length) await chrome.storage.local.remove(remove);
    if (Object.keys(restamp).length) await chrome.storage.local.set(restamp);
  } catch (e) {
    console.warn('[GPT Clone] sweep failed', e);
  }
})();

// ── PHASE 1: Fresh clone on chatgpt.com/ (not /c/, not temp) ─────────────
if (!location.search.includes('temporary-chat') && !location.pathname.startsWith('/c/')) {
  (async () => {
    const init = await chrome.storage.local.get(['gcc_pending', 'gcc_html', 'gcc_ts']);
    if (!init.gcc_pending || !init.gcc_html) return;
    if (!init.gcc_ts || (Date.now() - init.gcc_ts) > GCC_PENDING_TTL_MS) {
      await chrome.storage.local.remove(GCC_ONESHOT_KEYS);
      return;
    }
    startPhase1Poller();
  })();
}

function buildPrimerContext(messages) {
  const header = `[System: Continuing a previous conversation. Read context below, reply ONLY "✓"]`;
  const list = Array.isArray(messages) ? messages : [];

  const formatted = list.map(m => {
    const role = m.role === 'user' ? 'User' : 'Assistant';
    let text = (m.text || '').slice(0, GCC_MSG_MAX_CHARS);
    if ((m.text || '').length > GCC_MSG_MAX_CHARS) text += '…';
    return `${role}: ${text}`;
  });

  const kept = [];
  let used = header.length;
  let truncated = false;
  for (let i = formatted.length - 1; i >= 0; i--) {
    const piece = formatted[i];
    if (used + piece.length + 2 > GCC_CTX_MAX_CHARS) { truncated = true; break; }
    kept.unshift(piece);
    used += piece.length + 2;
  }

  if (kept.length === 0 && formatted.length) {
    kept.push(formatted[formatted.length - 1].slice(0, GCC_CTX_MAX_CHARS - header.length - 32));
    truncated = true;
  }

  const note = truncated ? `\n\n(Note: earlier messages trimmed for length; full conversation is shown above.)` : '';
  return `${header}\n\n${kept.join('\n\n')}${note}`;
}

function startPhase1Poller() {
  injectLoadingOverlay();
  let attempts = 0;
  const poller = setInterval(async () => {
    attempts++;
    if (attempts > 40) { 
      clearInterval(poller);
      removeLoadingOverlay();
      return; 
    }

    const data = await chrome.storage.local.get(['gcc_pending','gcc_html','gcc_count','gcc_messages','gcc_ts']);
    if (!data.gcc_pending || !data.gcc_html) { 
      clearInterval(poller);
      removeLoadingOverlay();
      return; 
    }

    if (!data.gcc_ts || (Date.now() - data.gcc_ts) > GCC_PENDING_TTL_MS) {
      clearInterval(poller);
      removeLoadingOverlay();
      await chrome.storage.local.remove(GCC_ONESHOT_KEYS);
      return;
    }

    const el = document.querySelector('#prompt-textarea, [contenteditable="true"]');
    if (!el) return;

    clearInterval(poller);
    updateLoadingStatus('Preparing conversation...');

    window.__gccHTML = data.gcc_html;
    window.__gccCount = data.gcc_count;

    await chrome.storage.local.set({ gcc_pending: false, gcc_phase2: true });
    const ctx = buildPrimerContext(data.gcc_messages);

    el.focus();
    el.innerHTML = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));

    setTimeout(() => {
      updateLoadingStatus('Pasting conversation...');
      const dt = new DataTransfer();
      dt.setData('text/plain', ctx);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));

      let sendTries = 0;
      const sendWaiter = setInterval(() => {
        sendTries++;
        if (sendTries > 60) {
          clearInterval(sendWaiter);
          updateLoadingStatus('Finalizing...');
          startPhase2();
          return;
        }
        const send =
          document.querySelector('[data-testid="send-button"]') ||
          document.querySelector('button[aria-label="Send message"]') ||
          document.querySelector('button[aria-label="Send prompt"]');
        if (send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') {
          clearInterval(sendWaiter);
          updateLoadingStatus('Sending context to ChatGPT...');
          send.click();
          startPhase2();
        }
      }, 200);
    }, 200);
  }, 300);
}

// ── PHASE 1.5: Re-inject on returning to a cloned /c/ chat ──────────────
if (location.pathname.startsWith('/c/')) {
  const chatId = location.pathname.split('/c/')[1]?.split('/')[0]?.split('?')[0];
  if (chatId) {
    const storageKey = 'gcc_chat_' + chatId;
    let attempts = 0;
    const repoller = setInterval(async () => {
      attempts++;
      if (attempts > 30) { clearInterval(repoller); return; }

      const turns = document.querySelectorAll(TURN_SEL);
      if (turns.length < 1) return;

      const saved = await chrome.storage.local.get([storageKey]);
      if (!saved[storageKey]) { clearInterval(repoller); return; }

      clearInterval(repoller);
      const { html, count, hideTids } = saved[storageKey];
      reInject(html, count, hideTids);
      startPersistenceGuard();
    }, 500);
  }
}

function startPhase2() {
  updateLoadingStatus('Waiting for ChatGPT response...');
  let checks = 0;
  const checker = setInterval(() => {
    checks++;
    if (checks > 120) { 
      clearInterval(checker);
      removeLoadingOverlay();
      return; 
    }

    const turns = document.querySelectorAll(TURN_SEL);
    if (turns.length < 2) return;

    const last = turns[turns.length - 1];
    const role = last.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role');
    if (role !== 'assistant') return;
    if (!(last.innerText?.trim())) return;

    clearInterval(checker);
    updateLoadingStatus('Restoring your conversation...');
    setTimeout(() => {
      doHideAndInject();
      removeLoadingOverlay();
      startPersistenceGuard();
    }, 800);
  }, 300);
}

function doHideAndInject() {
  const html = window.__gccHTML;
  const count = window.__gccCount || 0;
  if (!html) return;

  const turns = document.querySelectorAll(TURN_SEL);
  if (!turns.length) return;

  const hideTids = [];
  turns.forEach(t => {
    const tid = t.getAttribute('data-testid');
    if (tid) hideTids.push(tid);
  });

  const chatId = location.pathname.split('/c/')[1]?.split('/')[0]?.split('?')[0];
  if (chatId) {
    const storageKey = 'gcc_chat_' + chatId;
    chrome.storage.local.set({ [storageKey]: { html, count, hideTids, savedAt: Date.now() } });
  }

  reInject(html, count, hideTids);
  chrome.storage.local.remove(GCC_ONESHOT_KEYS);
}

// ── Shared inject function (used by both fresh clone and re-open) ────────
function reInject(html, count, hideTids) {
  if (hideTids?.length) {
    document.getElementById('gcc-hide')?.remove();
    const style = document.createElement('style');
    style.id = 'gcc-hide';
    style.textContent = hideTids
      .map(tid => `section[data-testid="${tid}"]:not(.gcc-cloned-turn)`)
      .join(',\n') + ' { display: none !important; }';
    document.head.appendChild(style);
  }

  document.querySelectorAll('.gcc-cloned-turn').forEach(e => e.remove());

  const firstTurn = document.querySelector(TURN_SEL);
  if (!firstTurn || !firstTurn.parentElement) return;
  const container = firstTurn.parentElement;

  const temp = document.createElement('div');
  temp.innerHTML = html;
  temp.querySelectorAll('form,[data-testid="send-button"]').forEach(e => e.remove());

  const kids = [...temp.children];
  kids.forEach(node => {
    node.classList.add('gcc-cloned-turn');
    container.insertBefore(node, firstTurn);
  });
}

// ── Clean Hiding Overrides ───────────────────────────────────────────────
// Fixes the "invisible first message" bug. If the user writes a message
// and sends it, ChatGPT reuse/assigns IDs that might clash with our hidden IDs.
// We must aggressively clean up the hiding style block the moment the user interacts
// with the input textbox or clicks the send/submit actions.
function cleanHidingOverrides() {
  const hideStyle = document.getElementById('gcc-hide');
  if (hideStyle) {
    hideStyle.remove();
    console.log('[GPT Clone] Cleared hide stylesheet to prevent blank user message bug.');
  }
}

// Listen to keydown/inputs on prompt textarea as well as form submissions
document.addEventListener('keydown', (e) => {
  const textarea = document.getElementById('prompt-textarea');
  if (textarea && (e.target === textarea || textarea.contains(e.target))) {
    if (e.key === 'Enter' && !e.shiftKey) {
      cleanHidingOverrides();
    }
  }
}, true);

document.addEventListener('click', (e) => {
  const target = e.target;
  if (!target) return;
  const isSendButton = target.closest('[data-testid="send-button"]') || 
                       target.closest('button[aria-label="Send message"]') || 
                       target.closest('button[aria-label="Send prompt"]');
  if (isSendButton) {
    cleanHidingOverrides();
  }
}, true);

// ── Persistence Guard ─────────────────────────────────────────────────────
function startPersistenceGuard() {
  if (window.__gccGuardInterval) {
    clearInterval(window.__gccGuardInterval);
    window.__gccGuardInterval = null;
  }

  const initialChatId = location.pathname.split('/c/')[1]?.split('/')[0]?.split('?')[0];
  if (!initialChatId) return;

  window.__gccGuardInterval = setInterval(async () => {
    const currentChatId = location.pathname.split('/c/')[1]?.split('/')[0]?.split('?')[0];
    if (!currentChatId || currentChatId !== initialChatId) {
      clearInterval(window.__gccGuardInterval);
      window.__gccGuardInterval = null;
      return;
    }

    const key = 'gcc_chat_' + currentChatId;

    // Only apply the hide style if we haven't user-submitted a follow-up turn yet.
    // If turns length is greater than target clones + original priming turns (count + 2),
    // it means a new message was successfully sent, and we should NOT restore hiding styles.
    const turns = document.querySelectorAll(TURN_SEL);
    const saved = await chrome.storage.local.get([key]);
    if (!saved[key]) return;

    const { html, count, hideTids } = saved[key];

    if (turns.length <= (count + 2) && hideTids?.length && !document.getElementById('gcc-hide')) {
      const style = document.createElement('style');
      style.id = 'gcc-hide';
      style.textContent = hideTids
        .map(tid => `section[data-testid="${tid}"]:not(.gcc-cloned-turn)`)
        .join(',\n') + ' { display: none !important; }';
      document.head.appendChild(style);
    }

    if (document.querySelector('.gcc-cloned-turn')) return;
    if (!document.querySelector(TURN_SEL)) return;

    reInject(html, count, hideTids);
  }, 800);
}

// ── SPA Navigation Watcher ────────────────────────────────────────────────
(function watchSPANavigation() {
  let currentPath = location.pathname;

  setInterval(async () => {
    if (location.pathname === currentPath) return;
    currentPath = location.pathname;

    if (!currentPath.startsWith('/c/')) return;

    const chatId = currentPath.split('/c/')[1]?.split('/')[0]?.split('?')[0];
    if (!chatId) return;

    const key = 'gcc_chat_' + chatId;
    const saved = await chrome.storage.local.get([key]);
    if (!saved[key]) return;

    let attempts = 0;
    const poller = setInterval(() => {
      attempts++;
      if (attempts > 40) { clearInterval(poller); return; }
      if (!document.querySelector(TURN_SEL)) return;

      clearInterval(poller);
      setTimeout(() => {
        const { html, count, hideTids } = saved[key];
        reInject(html, count, hideTids);
        startPersistenceGuard();
      }, 800);
    }, 400);
  }, 300);
})();

// ── Loading Overlay Functions ─────────────────────────────────────────────
const FUN_FACTS = [
  "ChatGPT was trained on 570GB of text data from the internet.",
  "The 'T' in ChatGPT stands for 'Transformer', a neural network architecture.",
  "GPT-4 has approximately 1.76 trillion parameters.",
  "The first chatbot, ELIZA, was created in 1966 at MIT.",
  "AI can now generate images, music, and even code in seconds.",
  "OpenAI's GPT-3 can write in over 40 programming languages.",
  "The term 'Artificial Intelligence' was coined in 1956.",
  "Deep learning models are inspired by the human brain's neural networks.",
  "ChatGPT can understand and respond in over 95 languages.",
  "The largest neural networks today use more computing power than a small city.",
  "AI models learn by adjusting billions of mathematical 'weights'.",
  "GPT stands for 'Generative Pre-trained Transformer'.",
  "Modern AI can detect emotions from text with up to 95% accuracy.",
  "The first AI program to beat a world chess champion was Deep Blue in 1997.",
  "Neural networks were first theorized in the 1940s.",
  "AI can now compose music that sounds like it was written by Mozart.",
  "Machine learning algorithms power your smartphone's autocorrect.",
  "The Turing Test was proposed in 1950 to measure machine intelligence.",
  "AI models can be 'fine-tuned' for specific tasks with additional training.",
  "Some AI models are trained on datasets larger than the Library of Congress.",
];

// CSS injected into <head> so React body re-renders can't kill it
const GCC_OVERLAY_CSS = `
  #gcc-loading-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: linear-gradient(180deg, #e8f0f7 0%, #f5e8f7 50%, #f0f0f0 100%);
    z-index: 999999;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    transition: opacity 0.5s ease;
  }
  #gcc-loading-logo {
    width: 64px;
    height: 64px;
    margin-bottom: 32px;
    background: #1a1a1a;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  #gcc-loading-spinner {
    width: 48px;
    height: 48px;
    margin-bottom: 24px;
    border: 3px solid rgba(0, 0, 0, 0.1);
    border-top-color: #1a1a1a;
    border-radius: 50%;
    animation: gcc-spin 1s linear infinite;
  }
  @keyframes gcc-spin {
    to { transform: rotate(360deg); }
  }
  #gcc-loading-title {
    font-size: 24px;
    font-weight: 600;
    color: #1a1a1a;
    margin-bottom: 8px;
  }
  #gcc-loading-status {
    font-size: 15px;
    color: #666;
    margin-bottom: 32px;
    min-height: 22px;
  }
  #gcc-loading-timer {
    font-size: 48px;
    font-weight: 300;
    color: #1a1a1a;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    margin-bottom: 48px;
  }
  #gcc-loading-dots {
    display: inline-block;
    width: 20px;
  }
  #gcc-fun-fact {
    font-size: 15px;
    color: #444;
    line-height: 1.6;
    max-width: 500px;
    text-align: center;
    padding: 0 24px;
    animation: gcc-fade-in 0.5s ease;
  }
  @keyframes gcc-fade-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
`;

const GCC_OVERLAY_HTML = `
  <div id="gcc-loading-logo">
    <svg width="42" height="42" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M25 25H75V40H58V75H42V40H25V25Z" fill="white"/>
      <path d="M58 45H75V60H58V45Z" fill="white"/>
      <path d="M58 65H68V75H58V65Z" fill="white"/>
    </svg>
  </div>
  <div id="gcc-loading-spinner"></div>
  <div id="gcc-loading-title">Converting to Permanent</div>
  <div id="gcc-loading-status">Initializing...</div>
  <div id="gcc-loading-timer">0.0s</div>
  <div id="gcc-fun-fact">Loading...</div>
`;

function _ensureOverlayCSS() {
  if (document.getElementById('gcc-loading-css')) return;
  const style = document.createElement('style');
  style.id = 'gcc-loading-css';
  style.textContent = GCC_OVERLAY_CSS;
  (document.head || document.documentElement).appendChild(style);
}

function _createOverlayElement() {
  const overlay = document.createElement('div');
  overlay.id = 'gcc-loading-overlay';
  overlay.innerHTML = GCC_OVERLAY_HTML;
  return overlay;
}

function _attachOverlay() {
  if (document.getElementById('gcc-loading-overlay')) return;
  _ensureOverlayCSS();
  const overlay = _createOverlayElement();
  // Append to documentElement as last resort if body isn't ready yet
  const parent = document.body || document.documentElement;
  parent.appendChild(overlay);

  // Restore current status text and timer if we're re-injecting
  if (window.__gccCurrentStatus) {
    const statusEl = document.getElementById('gcc-loading-status');
    if (statusEl) statusEl.textContent = window.__gccCurrentStatus;
  }
  if (window.__gccOverlayStartTime) {
    const elapsed = ((Date.now() - window.__gccOverlayStartTime) / 1000).toFixed(1);
    const timerEl = document.getElementById('gcc-loading-timer');
    if (timerEl) timerEl.textContent = elapsed + 's';
  }
}

function injectLoadingOverlay() {
  // Mark overlay as active — guardian will keep it alive
  window.__gccOverlayActive = true;
  window.__gccOverlayStartTime = Date.now();
  window.__gccCurrentStatus = 'Initializing...';

  _attachOverlay();

  // Timer updater — runs on interval, resilient to DOM removal
  window.__gccTimerInterval = setInterval(() => {
    if (!window.__gccOverlayActive) return;
    const elapsed = ((Date.now() - window.__gccOverlayStartTime) / 1000).toFixed(1);
    const timerEl = document.getElementById('gcc-loading-timer');
    if (timerEl) timerEl.textContent = elapsed + 's';
  }, 100);

  // Fun facts rotation
  let currentFactIndex = Math.floor(Math.random() * FUN_FACTS.length);
  const factEl = document.getElementById('gcc-fun-fact');
  if (factEl) factEl.textContent = FUN_FACTS[currentFactIndex];

  window.__gccFactInterval = setInterval(() => {
    if (!window.__gccOverlayActive) return;
    currentFactIndex = (currentFactIndex + 1) % FUN_FACTS.length;
    const factEl = document.getElementById('gcc-fun-fact');
    if (factEl) {
      factEl.style.animation = 'none';
      setTimeout(() => {
        if (!window.__gccOverlayActive) return;
        factEl.textContent = FUN_FACTS[currentFactIndex];
        factEl.style.animation = 'gcc-fade-in 0.5s ease';
      }, 50);
    }
  }, 4000);

  // MutationObserver guardian: if React nukes our overlay, slam it back in
  if (window.__gccOverlayObserver) {
    window.__gccOverlayObserver.disconnect();
  }
  window.__gccOverlayObserver = new MutationObserver(() => {
    if (!window.__gccOverlayActive) return;
    if (!document.getElementById('gcc-loading-overlay')) {
      console.log('[GPT Clone] Overlay was removed by SPA, re-injecting...');
      _attachOverlay();
    }
  });
  // Watch both <html> and <body> for childList changes
  window.__gccOverlayObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // Fallback interval guardian in case MutationObserver misses an edge case
  window.__gccOverlayGuardInterval = setInterval(() => {
    if (!window.__gccOverlayActive) return;
    if (!document.getElementById('gcc-loading-overlay')) {
      console.log('[GPT Clone] Overlay guard: re-injecting overlay...');
      _attachOverlay();
    }
  }, 150);
}

function updateLoadingStatus(message) {
  window.__gccCurrentStatus = message;
  const statusEl = document.getElementById('gcc-loading-status');
  if (statusEl) {
    statusEl.textContent = '';
    statusEl.appendChild(document.createTextNode(message));
    const dotsSpan = document.createElement('span');
    dotsSpan.id = 'gcc-loading-dots';
    statusEl.appendChild(dotsSpan);

    let dotCount = 0;
    if (window.__gccDotsInterval) clearInterval(window.__gccDotsInterval);
    window.__gccDotsInterval = setInterval(() => {
      const dotsEl = document.getElementById('gcc-loading-dots');
      if (dotsEl) {
        dotCount = (dotCount + 1) % 4;
        dotsEl.textContent = '.'.repeat(dotCount);
      }
    }, 500);
  }
}

function removeLoadingOverlay() {
  // Kill the active flag FIRST so the guardian stops re-injecting
  window.__gccOverlayActive = false;
  window.__gccCurrentStatus = null;
  window.__gccOverlayStartTime = null;

  // Disconnect the MutationObserver
  if (window.__gccOverlayObserver) {
    window.__gccOverlayObserver.disconnect();
    window.__gccOverlayObserver = null;
  }

  // Kill the fallback guard interval
  if (window.__gccOverlayGuardInterval) {
    clearInterval(window.__gccOverlayGuardInterval);
    window.__gccOverlayGuardInterval = null;
  }

  if (window.__gccTimerInterval) {
    clearInterval(window.__gccTimerInterval);
    window.__gccTimerInterval = null;
  }
  if (window.__gccDotsInterval) {
    clearInterval(window.__gccDotsInterval);
    window.__gccDotsInterval = null;
  }
  if (window.__gccFactInterval) {
    clearInterval(window.__gccFactInterval);
    window.__gccFactInterval = null;
  }

  const overlay = document.getElementById('gcc-loading-overlay');
  if (overlay) {
    overlay.style.opacity = '0';
    setTimeout(() => {
      overlay.remove();
      // Also clean up the CSS from <head>
      const css = document.getElementById('gcc-loading-css');
      if (css) css.remove();
    }, 500);
  } else {
    const css = document.getElementById('gcc-loading-css');
    if (css) css.remove();
  }
}

