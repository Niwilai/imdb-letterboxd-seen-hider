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
- **Letterboxd rank on IMDb** — each Top 250 row shows that film's place on the [Letterboxd Top 500](https://letterboxd.com/official/list/letterboxds-top-500-films/detail/) (`LB #42`), or `LB —` when it is not on that list
- **Combined ranking** — a popup button opens a page with two tabs. **Combined** lists the IMDb Top 250 by the median of each film's IMDb place and Letterboxd place. **Notable mentions** lists Letterboxd Top 250 films that are not on the IMDb Top 250
- Cross-site matching uses normalized English titles + release year
- All marks stored locally in `chrome.storage.local`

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
- On the English IMDb Top 250, `LB #42` is that film's place on the Letterboxd Top 500. Hover it to see both ranks. `LB —` means the film is not on the Letterboxd list
- Use **Refresh Letterboxd ranks** in the popup if the badges are missing. Opening any page of the Letterboxd Top 500 loads the ranks; the list itself is split across pages, and the extension reads the rest

Ranks are matched by English title and year, so the IMDb chart needs to be the English page (`imdb.com/chart/top`).

## Privacy

Seen marks never leave your browser. To show Letterboxd places on IMDb, the extension requests the pages of [Letterboxd's Top 500](https://letterboxd.com/official/list/letterboxds-top-500-films/detail/) (five pages, 100 films each) and stores those ranks locally. Those requests go only to Letterboxd. Combined ranking covers come from the English IMDb Top 250; if the saved chart has no poster links yet, that page requests the chart and stores the links locally. German titles ship in `imdb-titles-de.json` and are copied onto the IMDb chart JSON as `titleDe`. The Combined ranking toggle only switches between the English `title` and that stored German title. Notable mention covers use Letterboxd poster links.

## Attribution

This extension was written with AI assistance.
