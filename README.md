# IMDb & Letterboxd Seen Hider

A Chrome extension that hides films you've already seen on:

- **IMDb Top 250** (`imdb.com/chart/top`)
- **Letterboxd Top 500** (`letterboxd.com/official/list/letterboxds-top-500-films/detail`)

Marking a film on one site hides it on both (bidirectional cross-matching).

## Features

- One-click **Seen** button next to each film
- Films disappear from the list once marked
- **Year filter** — show only films from a specific year (presets + custom input)
- **Temporary show** — toggle to reveal all seen films without losing your marks
- Cross-site matching uses normalized English titles + release year
- All data stored in `chrome.storage.sync` — syncs across your Chrome browsers via your Google account

## Cross-site matching

When you mark a film on IMDb while using the **English** version of the page, the English title is stored automatically. That title is then matched against Letterboxd entries (which are always in English).

If you use IMDb in another language, visit the English chart once (`imdb.com/chart/top`) so the extension can backfill English titles for your existing marks.

Letterboxd titles are always in English, so marking a film there automatically enables cross-matching with IMDb.

## Installation

1. Clone or download this repository
2. Open `chrome://extensions` and enable **Developer mode**
3. Click **Load unpacked** and select the project folder
4. Navigate to the IMDb Top 250 or Letterboxd Top 500

## Usage

- Click **Seen** next to any film to hide it
- Click the extension icon to manage marks, filter by year, or temporarily show all films
- Use **Unhide** in the popup to restore individual films
- Use **Clear all** to reset everything

## Privacy

All data stays in your browser. No external requests are made.

## Attribution

This extension was written with AI assistance.
