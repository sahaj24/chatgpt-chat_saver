# Chrome Web Store Listing — Save Temp Chat — ChatGPT Temporary to Permanent Converter

> Last Updated: 2026-06-02

## Store Listing

**Extension Name**
Save Temp Chat — ChatGPT Temporary to Permanent Converter

**Short Description**
Save ChatGPT temporary chats permanently in one click. Keep your temp conversations & chat history. 100% local.

**Detailed Description**
See [STORE_LISTING.md](STORE_LISTING.md) for the full copy-paste-ready description.

**Category**
Productivity

**Single Purpose**
Saves ChatGPT temporary chats as permanent conversations stored locally in the browser.

**Primary Language**
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | 🟡 Needs higher quality | `icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 | ⬜ Not created | |
| Screenshot 2 [RECOMMENDED] | 1280×800 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |

### Screenshot Notes
1. **Screenshot 1**: Popup open over a ChatGPT temporary chat showing the "Convert to Permanent Chat" button and the green "Ready" status dot.
2. **Screenshot 2**: The resulting permanent chat tab with the full conversation restored and visible in the ChatGPT sidebar.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `activeTab` | permissions | Read the URL of the active tab to verify the user is on ChatGPT, and scrape the conversation DOM when the user clicks "Convert". Only activates on direct user click of the extension icon. |
| `tabs` | permissions | Open a new ChatGPT tab (`chrome.tabs.create`) to host the permanent copy of the conversation. Also used to query the active tab URL in the popup. |
| `storage` | permissions | Store the scraped conversation HTML and message list in `chrome.storage.local` so the content script in the new tab can read and inject it. Data is purely local and auto-expires after 30 days. |
| `scripting` | permissions | Execute `chrome.scripting.executeScript` to run the DOM scraping function in the ChatGPT tab when the user clicks Convert. |
| `webNavigation` | permissions | Detect when ChatGPT navigates to a `/c/` chat URL (via `onHistoryStateUpdated`) so the background script can perform fallback injection if the content script missed the navigation. |
| `https://chatgpt.com/*` | host_permissions | Run content scripts and execute scraping/injection only on chatgpt.com pages where temporary chats live. |
| `https://chat.openai.com/*` | host_permissions | Legacy ChatGPT domain — some users still access ChatGPT through this URL. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No | No | — | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (locally only) | **No** | ChatGPT conversation HTML is stored in `chrome.storage.local` to re-inject into the new permanent tab. Never transmitted. Auto-deleted after 30 days. | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL**: _(host PRIVACY.md on GitHub Pages or similar)_

See [PRIVACY.md](PRIVACY.md) for the full text.

## Distribution

**Visibility**: Public
**Regions**: All regions
**Pricing**: Free

## Developer Info

**Publisher Name**: Sahaj
**Contact Email**: _(fill in)_
**Support URL**: _(GitHub Issues URL)_
**Homepage URL**: _(GitHub repo URL)_

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.2.0 | 2026-06-02 | SEO-optimized name/description, fixed innerHTML XSS in content.js, synced popup version/branding, updated privacy policy date | Draft |
| 1.1.0 | — | Initial feature-complete build | — |

## Review Notes

### Known Issues / Limitations
- Very large conversations may exceed `chrome.storage.local` quota (~5 MB). The popup catches this and shows an error.
- If ChatGPT changes their DOM selectors (`section[data-testid^="conversation-turn"]`), the scraper breaks and needs a selector update.
- The loading overlay uses `setInterval` timers on `window.__gcc*` — these are cleaned up on removal but could leak if the page navigates mid-conversion.

### Rejection History
_(none yet)_
