# Save Temp Chat — ChatGPT Temporary to Permanent Converter

A Chrome extension that saves ChatGPT temporary chats as permanent conversations. One click converts a temp chat into a normal, saved thread — everything runs locally in the browser with zero server calls.

> Store listing copy → [STORE_LISTING.md](STORE_LISTING.md) · Privacy policy → [PRIVACY.md](PRIVACY.md)

## Features

- **One-click conversion** from temporary chat to permanent saved chat
- **Full conversation preservation** — keeps every prompt and AI response
- **Auto re-injection** — saved chats reappear when you reopen the thread
- **100% local** — no external network calls; uses `chrome.storage.local` only
- **Lightweight** — under 25 KB, no frameworks, no dependencies

## How it works

1. You open a temporary ChatGPT conversation.
2. Click the extension icon → "Convert to Permanent Chat".
3. The popup scrapes the visible conversation DOM from the active tab.
4. HTML + message list are stored in `chrome.storage.local`.
5. A new `chatgpt.com` tab opens.
6. The content script pastes a short context primer and injects the saved HTML.
7. The thread now lives as a permanent chat in your ChatGPT history.

## Install (Chrome)

1. Go to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.

## Usage

1. Open a temporary chat at `https://chatgpt.com/` or `https://chat.openai.com/`.
2. Click the extension icon in your toolbar.
3. Click **Convert to Permanent Chat**.
4. A new tab opens with the conversation saved and restored.

## Permissions

| Permission | Why |
|------------|-----|
| `activeTab` | Read the active ChatGPT page URL and trigger scraping |
| `storage` | Save and restore cloned conversations locally |
| `scripting` | Inject scraping and restoration scripts into ChatGPT pages |

## Limitations

- Works only on ChatGPT domains listed in `manifest.json`.
- The page must be fully loaded so conversation turns are present in the DOM.
- If ChatGPT changes its DOM structure (selectors), the scraper may need updates.

## Development

| File | Purpose |
|------|---------|
| [manifest.json](manifest.json) | Extension manifest (MV3) |
| [popup.html](popup.html) | Popup UI |
| [popup.js](popup.js) | Popup logic — scrape + store |
| [content.js](content.js) | Content script — inject + prime |
| [background.js](background.js) | Minimal service worker |

## License

MIT
