const btn       = document.getElementById('convert-btn');
const statusTxt = document.getElementById('status-text');
const statusDot = document.getElementById('status-dot');

function setStatus(type, text) {
  statusDot.className = 'status-dot ' + type;
  statusTxt.textContent = text;
}

// Reflect a "ready" state as soon as the popup opens.
setStatus('ready', 'Open a ChatGPT temporary chat, then click Convert.');

btn.addEventListener('click', async () => {
  btn.disabled = true;
  setStatus('working', 'Checking active tab...');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.match(/chatgpt\.com|chat\.openai\.com/)) {
    setStatus('error', 'Not on ChatGPT! Open a ChatGPT chat first.');
    btn.disabled = false;
    return;
  }

  try {
    const urlObj = new URL(tab.url);
    if (urlObj.pathname.startsWith('/c/')) {
      setStatus('error', 'This chat is already permanent!');
      btn.disabled = false;
      return;
    }
  } catch (e) {}

  setStatus('working', 'Cloning chat DOM...');

  let result;
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeRealDOM,
    });
    result = res[0]?.result;
  } catch (e) {
    setStatus('error', 'Scrape error: ' + e.message);
    btn.disabled = false;
    return;
  }

  if (!result || !result.html) {
    setStatus('error', 'No messages found on this page.');
    btn.disabled = false;
    return;
  }

  setStatus('working', `Got ${result.count} messages. Storing...`);

  try {
    await chrome.storage.local.set({
      gcc_pending:  true,
      gcc_html:     result.html,
      gcc_count:    result.count,
      gcc_messages: result.messages,
      gcc_ts:       Date.now(),
    });
  } catch (e) {
    // Very large conversations can exceed chrome.storage.local quota.
    setStatus('error', 'Chat too large to store. Try a shorter conversation.');
    await chrome.storage.local.remove(
      ['gcc_pending','gcc_phase2','gcc_html','gcc_count','gcc_messages','gcc_ts']
    ).catch(() => {});
    btn.disabled = false;
    return;
  }

  chrome.tabs.create({ url: 'https://chatgpt.com/', active: true });
});

function scrapeRealDOM() {
  // ChatGPT now uses <section data-testid="conversation-turn-N">
  let turns = [...document.querySelectorAll('section[data-testid^="conversation-turn"]')];

  // Fallback
  if (!turns.length) {
    const seen = new Set();
    turns = [...document.querySelectorAll('[data-message-author-role]')]
      .map(el => {
        const a = el.closest('section') || el.closest('article') || el.closest('[data-testid]') || el;
        if (seen.has(a)) return null; seen.add(a); return a;
      }).filter(Boolean);
  }

  if (!turns.length) return null;

  const messages = [];
  const htmlParts = [];

  turns.forEach(turn => {
    const roleEl = turn.querySelector('[data-message-author-role]');
    const role = roleEl?.getAttribute('data-message-author-role') || 'user';
    const text = (turn.innerText || '').trim();
    if (text) messages.push({ role, text });

    const clone = turn.cloneNode(true);
    clone.querySelectorAll('form,[data-testid="send-button"]').forEach(e => e.remove());
    htmlParts.push(clone.outerHTML);
  });

  return { html: htmlParts.join('\n'), count: turns.length, messages };
}
