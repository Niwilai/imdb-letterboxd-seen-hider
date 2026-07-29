// Shared helpers for IMDb + Letterboxd content scripts and popup.
//
// Storage shape:
//   seenTitles = {
//     "tt0050083": { title: "Die zwölf Geschworenen", titleEnglish: "12 Angry Men", year: 1957, source: "imdb" },
//     "12-angry-men": { title: "12 Angry Men", year: 1957, source: "letterboxd" }
//   }
//
// IMDb entries are keyed by tt id; Letterboxd entries by slug.
// Cross-matching uses titleEnglish (IMDb) or title (Letterboxd) + year.

var SeenHider = (() => {
  const SEEN_KEY = "seenTitles";
  const YEAR_KEY = "yearFilter";
  const IGNORE_SEEN_KEY = "ignoreSeen";

  function normalizeTitle(title) {
    if (!title) return "";
    return title
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[''`]/g, "")
      .replace(/[^\w\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(the|a|an)\s+/, "");
  }

  function migrateSeen(raw) {
    if (!raw || typeof raw !== "object") return {};
    const out = {};
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === "string") {
        out[key] = { title: value, titleEnglish: null, year: null, source: "imdb" };
      } else if (value && typeof value === "object") {
        out[key] = {
          title: value.title || null,
          titleEnglish: value.titleEnglish || null,
          year: typeof value.year === "number" ? value.year : null,
          source: value.source || (/^tt\d+$/.test(key) ? "imdb" : "letterboxd"),
        };
      }
    }
    return out;
  }

  function parseYearFilter(raw) {
    if (raw == null) return null;
    if (typeof raw === "number") return raw;
    if (typeof raw === "object" && (raw.from != null || raw.to != null)) return raw;
    return null;
  }

  function yearMatchesFilter(year, filter) {
    if (filter == null) return true;
    if (year == null) return false;
    if (typeof filter === "number") return year === filter;
    const from = typeof filter.from === "number" ? filter.from : -Infinity;
    const to = typeof filter.to === "number" ? filter.to : Infinity;
    return year >= from && year <= to;
  }

  const STORAGE = chrome.storage.sync;
  const MIGRATED_KEY = "_migratedToSync";

  function migrateLocalToSync() {
    return chrome.storage.local.get(null).then((local) => {
      if (!local[SEEN_KEY] || local[MIGRATED_KEY]) return;
      return STORAGE.get(SEEN_KEY).then((sync) => {
        const merged = { ...migrateSeen(local[SEEN_KEY]), ...migrateSeen(sync[SEEN_KEY]) };
        return STORAGE.set({
          [SEEN_KEY]: merged,
          [YEAR_KEY]: local[YEAR_KEY] ?? null,
          [IGNORE_SEEN_KEY]: local[IGNORE_SEEN_KEY] ?? false,
        }).then(() => chrome.storage.local.set({ [MIGRATED_KEY]: true }));
      });
    });
  }

  function loadState() {
    return migrateLocalToSync().then(() =>
      STORAGE.get([SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY]).then((data) => ({
        seenTitles: migrateSeen(data[SEEN_KEY]),
        yearFilter: parseYearFilter(data[YEAR_KEY]),
        ignoreSeen: data[IGNORE_SEEN_KEY] === true,
      }))
    );
  }

  function saveSeen(seenTitles) {
    return STORAGE.set({ [SEEN_KEY]: seenTitles });
  }

  function englishTitleOf(entry) {
    if (entry.source === "letterboxd") return entry.title;
    return entry.titleEnglish || entry.title;
  }

  /**
   * Check if a title+year matches any seen entry (from either source).
   * Used by Letterboxd to check IMDb marks, and by IMDb to check Letterboxd marks.
   */
  function matchesSeen(seenTitles, englishTitle, year) {
    const norm = normalizeTitle(englishTitle);
    if (!norm) return false;

    for (const entry of Object.values(seenTitles)) {
      const entryNorm = normalizeTitle(englishTitleOf(entry));
      if (entryNorm !== norm) continue;
      if (entry.year != null && year != null && entry.year !== year) continue;
      return true;
    }
    return false;
  }

  /**
   * Find the key of a matching seen entry (for bidirectional lookup).
   */
  function findSeenKey(seenTitles, englishTitle, year) {
    const norm = normalizeTitle(englishTitle);
    if (!norm) return null;

    for (const [key, entry] of Object.entries(seenTitles)) {
      const entryNorm = normalizeTitle(englishTitleOf(entry));
      if (entryNorm !== norm) continue;
      if (entry.year != null && year != null && entry.year !== year) continue;
      return key;
    }
    return null;
  }

  return {
    SEEN_KEY,
    YEAR_KEY,
    IGNORE_SEEN_KEY,
    normalizeTitle,
    migrateSeen,
    loadState,
    STORAGE,
    saveSeen,
    englishTitleOf,
    matchesSeen,
    findSeenKey,
    parseYearFilter,
    yearMatchesFilter,
  };
})();
