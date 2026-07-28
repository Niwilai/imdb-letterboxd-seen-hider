# IMDb Top 250 Seen Hider

A Chrome extension (Manifest V3) for working through the [IMDb Top 250](https://www.imdb.com/chart/top/) chart without repeatedly scrolling past films you’ve already watched.

It runs on the English chart (`/chart/top`) and locale variants such as the German chart (`/de/chart/top`). Marked titles stay hidden until you unhide them or clear the list. You can also filter the list by release year, including temporarily showing seen films so a year filter covers the full chart.

## Features

- **Mark as seen** — each chart row gets a **Seen** button; clicking it hides that title immediately
- **Persistent marks** — seen titles are stored in `chrome.storage.local` (no IMDb login or account required)
- **Year filter** — preset chips for the last 10 years, plus a custom year field for any year
- **Temporarily show seen films** — pauses hiding without clearing your marks, so you can browse or filter by year across all 250 titles
- **Popup management** — review seen titles, unhide one by one, or permanently clear the seen list
- **Live updates** — changing filters or marks in the popup updates an open chart tab without a reload

## Install (unpacked)

1. Clone or download this repository
2. Open `chrome://extensions`
3. Turn on **Developer mode**
4. Click **Load unpacked** and select this project folder
5. Open [https://www.imdb.com/chart/top/](https://www.imdb.com/chart/top/) or [https://www.imdb.com/de/chart/top/](https://www.imdb.com/de/chart/top/)
6. After code changes, click **Reload** on the extension card, then hard-refresh the chart page

## Usage

1. On the Top 250 page, click **Seen** next to a film to hide it
2. Open the extension popup from the toolbar to:
   - Filter by a recent year or enter a **custom year**
   - Turn on **Temporarily show seen films** when you want year filtering (or browsing) to include marked titles
   - **Unhide** individual films from the seen list
   - **Clear seen list** to permanently delete all marks (this is not temporary)

**Temporarily show seen films** keeps every mark and only stops hiding them.  
**Clear seen list** permanently removes all seen marks.

## How it works

| Piece | Role |
| --- | --- |
| `content.js` / `content.css` | Injects **Seen** controls on chart rows, hides matching titles, applies year / show-seen state |
| `popup.html` / `popup.js` / `popup.css` | UI for year filters, temporary show-seen switch, and seen-list management |
| `manifest.json` | Manifest V3 config: storage permission, chart URL matches, popup + icons |
| `icons/` | Toolbar / extension icons |

Seen titles are keyed by IMDb ID (`tt…`). Release years are read from each row’s metadata (and from embedded page data when available).

## Privacy

- No network requests are made by the extension itself
- No analytics or external services
- All state stays in your browser’s local extension storage

## Attribution

This project was written with AI assistance (Cursor).
