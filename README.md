# IMDb & Letterboxd Seen Hider

A Chrome extension that hides films you've already seen on:

- **IMDb Top 250** (`imdb.com/chart/top`)
- **Letterboxd Top 500** (`letterboxd.com/official/list/letterboxds-top-500-films/detail`)

Marking a film on one site hides it on both (bidirectional cross-matching).

## Features

- One-click **Seen** button next to each film
- Films disappear from the list once marked
- **Year filter** — show only films from a custom year or year range. The same year filter applies on IMDb, Letterboxd, and Combined ranking
- **Temporary show** — toggle to reveal all seen films without losing your marks
- **Letterboxd rank on IMDb** — each Top 250 row shows that film's place on the [Letterboxd Top 500](https://letterboxd.com/official/list/letterboxds-top-500-films/detail/) (`LB #42`), or `LB —` when it is not on that list
- **IMDb link on Letterboxd** — each Top 500 row shows an **IMDb** link when the film's IMDb id is known
- **Combined ranking** — a popup button opens a page with two tabs. **Combined** lists the IMDb Top 250 by the median of each film's IMDb place and Letterboxd place. **Notable mentions** lists Letterboxd Top 250 films that are not on the IMDb Top 250. Both tabs can show English or German titles, and both use the same year filter as the popup. Film titles, IMDb places, and Letterboxd places open the IMDb page
- Cross-site matching uses normalized English titles + release year
- Seen films ship in `seen-films.json` and load into the extension when it has no saved marks yet
- Later marks stay in `chrome.storage.local`

## Cross-site matching

When you mark a film on IMDb while using the **English** version of the page, the English title is stored automatically. That title is then matched against Letterboxd entries (which are always in English).

If you use IMDb in another language, visit the English chart once (`imdb.com/chart/top`) so the extension can backfill English titles for your existing marks.

Letterboxd titles are always in English, so marking a film there automatically enables cross-matching with IMDb.

## Installation

1. Clone or download this repository
2. Open `chrome://extensions` and enable **Developer mode**
3. Click **Load unpacked** and select the project folder
4. Open the extension popup once so the seen films in `seen-films.json` are loaded
5. Navigate to the IMDb Top 250 or Letterboxd Top 500

## Usage

- Click **Seen** next to any film to hide it
- Click the extension icon to see the seen-film count, filter by year, or temporarily show all films. Combined ranking uses that same year filter, and changing it on either page updates the other
- To restore one film, turn on **Temporarily show seen films**, then click **Seen ✓** next to that film on IMDb or Letterboxd
- On the English IMDb Top 250, `LB #42` is that film's place on the Letterboxd Top 500. Hover it to see both ranks. `LB —` means the film is not on the Letterboxd list
- On the Letterboxd Top 500, **IMDb** opens that film's IMDb page. Combined ranking titles and place numbers do the same
- Use **Update movie lists** in the popup to reload the IMDb Top 250 and the Letterboxd Top 500 into the extension. Leave the popup open until the status line says it finished. Seen marks stay as they are. **Refresh Letterboxd ranks** still reloads only the Letterboxd places. Opening any page of the Letterboxd Top 500 also loads the ranks; the list itself is split across pages, and the extension reads the rest
- The seen films in the repository are in `seen-films.json`. The extension loads that list when it has no saved marks. Marking or unmarking a film after that stays in the browser. **Export as JSON** writes the current browser list, and **Import from JSON** restores an exported file

Ranks are matched by English title and year, so the IMDb chart needs to be the English page (`imdb.com/chart/top`).

## Privacy

The starting seen list is `seen-films.json` in this repository. Marks you add or remove after that stay in the browser until you export them. To show Letterboxd places on IMDb, the extension requests the pages of [Letterboxd's Top 500](https://letterboxd.com/official/list/letterboxds-top-500-films/detail/) (five pages, 100 films each) and stores those ranks locally. Those requests go only to Letterboxd. **Update movie lists** also requests the English IMDb Top 250 chart and stores both lists in the extension. **Export as JSON** writes `seen-films.json` with the seen marks and those lists. Combined ranking covers come from the English IMDb Top 250; if the saved chart has no poster links yet, that page requests the chart and stores the links locally. German titles for the IMDb Top 250 ship in `imdb-titles-de.json` and are copied onto the IMDb chart JSON as `titleDe`. German titles for Letterboxd films ship in `letterboxd-titles-de.json` and are looked up by IMDb id or Letterboxd slug. That file also maps Letterboxd slugs to IMDb ids so Notable mentions and Letterboxd rows can open the IMDb page. The Combined ranking toggle only switches between the English `title` and that stored German title. Notable mention covers use IMDb poster links shipped in `letterboxd-titles-de.json`.

## Attribution

This extension was written with AI assistance.
