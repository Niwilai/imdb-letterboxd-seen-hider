// Shared helpers for IMDb + Letterboxd content scripts and popup.
//
// Storage shape:
//   seenTitles = {
//     "tt0050083": { title: "Die zwölf Geschworenen", titleEnglish: "12 Angry Men", year: 1957, source: "imdb" },
//     "12-angry-men": { title: "12 Angry Men", year: 1957, source: "letterboxd" }
//   }
//   letterboxdRanks = {
//     updatedAt: 1710000000000,
//     complete: true,
//     films: [{ rank: 4, title: "12 Angry Men", year: 1957, slug: "12-angry-men" }]
//   }
//   imdbChart = {
//     updatedAt: 1710000000000,
//     films: [{ rank: 1, title: "The Shawshank Redemption", titleDe: "Die Verurteilten", year: 1994, tt: "tt0111161", poster: "https://..." }]
//   }
//
// IMDb entries are keyed by tt id; Letterboxd entries by slug.
// Cross-matching uses titleEnglish (IMDb) or title (Letterboxd) + year.
// letterboxdRanks is the official Top 500 in list order, matched the same way.

var SeenHider = (() => {
  const SEEN_KEY = "seenTitles";
  const YEAR_KEY = "yearFilter";
  const IGNORE_SEEN_KEY = "ignoreSeen";
  const LB_RANKS_KEY = "letterboxdRanks";
  const IMDB_CHART_KEY = "imdbChart";
  const TITLE_LANG_KEY = "titleLang";
  const LB_LIST_SLUG = "letterboxds-top-500-films";
  const LB_PAGE_SIZE = 100;
  const LB_LIST_LENGTH = 500;
  const LB_NOTABLE_LIMIT = 250;
  const LB_OUTSIDE_RANK = LB_LIST_LENGTH + 1;
  const LB_MAX_PAGES = 12;
  const LB_STALE_MS = 12 * 60 * 60 * 1000;

  function normalizeTitle(title) {
    if (!title) return "";
    return title
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[''`]/g, "")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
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

  let bundledSeen = null;
  function loadBundledSeen() {
    if (bundledSeen) return Promise.resolve(bundledSeen);
    if (!chrome.runtime?.getURL) return Promise.resolve({});
    return fetch(chrome.runtime.getURL("seen-films.json")).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then((data) => {
      const raw = data?.seen && typeof data.seen === "object" && !Array.isArray(data.seen) ? data.seen : data;
      bundledSeen = migrateSeen(raw);
      return bundledSeen;
    }).catch(() => ({}));
  }

  function loadState() {
    return chrome.storage.local.get([SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY, LB_RANKS_KEY]).then((data) => {
      const state = {
        yearFilter: parseYearFilter(data[YEAR_KEY]),
        ignoreSeen: data[IGNORE_SEEN_KEY] === true,
        letterboxdRanks: normalizeRankIndex(data[LB_RANKS_KEY]),
      };
      if (data[SEEN_KEY] != null) {
        return { ...state, seenTitles: migrateSeen(data[SEEN_KEY]) };
      }
      return loadBundledSeen().then((seenTitles) => {
        if (!Object.keys(seenTitles).length) return { ...state, seenTitles: {} };
        return chrome.storage.local.set({ [SEEN_KEY]: seenTitles }).then(() => ({
          ...state,
          seenTitles,
        }));
      });
    });
  }

  function saveSeen(seenTitles) {
    return chrome.storage.local.set({ [SEEN_KEY]: seenTitles });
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

  function emptyRankIndex() {
    return { updatedAt: 0, complete: false, films: [] };
  }

  function isCompleteRankSet(films) {
    if (!films || films.length !== LB_LIST_LENGTH) return false;
    const ranks = new Set();
    for (const film of films) {
      if (film.rank < 1 || film.rank > LB_LIST_LENGTH || ranks.has(film.rank)) return false;
      ranks.add(film.rank);
    }
    return ranks.size === LB_LIST_LENGTH;
  }

  function normalizeRankIndex(raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.films)) return emptyRankIndex();
    const films = [];
    const seen = new Set();
    for (const film of raw.films) {
      if (!film || typeof film.title !== "string" || !film.title) continue;
      const rank = Number(film.rank);
      if (!Number.isFinite(rank) || rank < 1) continue;
      const slug = typeof film.slug === "string" && film.slug ? film.slug : null;
      const key = slug || `rank:${rank}:${film.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const tt = typeof film.tt === "string" && /^tt\d+$/.test(film.tt) ? film.tt : null;
      const originalTitle = typeof film.originalTitle === "string" ? film.originalTitle.trim() : "";
      const poster = posterUrl(film.poster);
      films.push({
        rank,
        title: film.title,
        year: typeof film.year === "number" ? film.year : null,
        slug,
        tt,
        originalTitle: originalTitle && originalTitle !== film.title ? originalTitle : null,
        ttMiss: film.ttMiss === true && !tt,
        poster,
      });
    }
    films.sort((a, b) => a.rank - b.rank);
    return {
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
      complete: raw.complete === true && isCompleteRankSet(films),
      films,
    };
  }

  function ranksAreFresh(index) {
    return !!index && index.complete === true && Date.now() - index.updatedAt < LB_STALE_MS;
  }

  function parseTitleYear(raw) {
    const text = String(raw || "").replace(/\s+/g, " ").trim();
    const match = text.match(/^(.+?)\s*\((\d{4})\)\s*$/);
    if (match) return { title: match[1].trim(), year: Number(match[2]) };
    return { title: text, year: null };
  }

  function slugFromHref(href) {
    const match = String(href || "").match(/\/film\/([^/?#]+)/);
    return match ? match[1] : null;
  }

  function isDefaultTop500Path(pathname) {
    if (!pathname || !pathname.includes("/letterboxds-top-500-films")) return false;
    return !/\/by\//.test(pathname);
  }

  function pageNumberFromPath(pathname) {
    const match = String(pathname || "").match(/\/page\/(\d+)\/?$/);
    const page = match ? Number(match[1]) : 1;
    return Number.isFinite(page) && page > 0 ? page : 1;
  }

  function top500PageUrl(page, detail) {
    const base = `https://letterboxd.com/official/list/${LB_LIST_SLUG}`;
    const view = detail ? "/detail" : "";
    return page > 1 ? `${base}${view}/page/${page}/` : `${base}${view}/`;
  }

  function isBlockedListHtml(html) {
    const text = String(html || "");
    if (/data-item-(?:slug|name)|data-film-slug|list-detailed-entry|posteritem/.test(text)) return false;
    return /Just a moment|challenge-platform|cf-browser-verification/i.test(text);
  }

  function explicitRank(item) {
    const sources = [
      item.getAttribute?.("data-rank"),
      item.getAttribute?.("data-list-position"),
    ];
    const labeled = item.querySelector?.(
      ".list-number, .listitem-number, [class*='list-number'], [class*='listitem-number']"
    );
    if (labeled) sources.push(labeled.textContent);
    for (const source of sources) {
      const rank = Number.parseInt(String(source || "").trim(), 10);
      if (Number.isFinite(rank) && rank >= 1 && rank <= LB_LIST_LENGTH) return rank;
    }
    return null;
  }

  function filmFromListItem(item) {
    const marker = "[data-item-name], [data-item-slug], [data-film-slug], [data-film-name]";
    const el = item.matches?.(marker)
      ? item
      : (item.querySelector?.(marker) || item);
    const name =
      el.getAttribute?.("data-item-name") ||
      el.getAttribute?.("data-item-full-display-name") ||
      el.getAttribute?.("data-film-name") ||
      "";
    let { title, year } = parseTitleYear(name);
    const slug =
      el.getAttribute?.("data-item-slug") ||
      el.getAttribute?.("data-film-slug") ||
      slugFromHref(el.getAttribute?.("data-item-link") || el.getAttribute?.("data-target-link") || "") ||
      slugFromHref(el.getAttribute?.("href") || "") ||
      slugFromHref(item.querySelector?.('a[href*="/film/"]')?.getAttribute("href") || "");

    if (!title) {
      const heading = item.matches?.("h1, h2, h3, .headline-2")
        ? item
        : item.querySelector?.("h1, h2, h3, .headline-2")
          || (item.matches?.("a") ? item : item.querySelector?.("a[href*='/film/']"));
      const raw = (heading?.textContent || "").replace(/^\d+\s*[.)]\s*/, "").trim();
      if (raw) {
        const parsed = parseTitleYear(raw);
        title = parsed.title;
        if (parsed.year != null) year = parsed.year;
      }
    }
    if (!title) {
      const alt = item.querySelector?.("img[alt]")?.getAttribute("alt") || "";
      if (alt) {
        const parsed = parseTitleYear(alt);
        title = parsed.title;
        if (year == null) year = parsed.year;
      }
    }
    if (year == null) {
      const attr = el.getAttribute?.("data-film-release-year") || el.getAttribute?.("data-release-year");
      const parsedYear = Number(attr);
      if (attr && Number.isFinite(parsedYear)) year = parsedYear;
    }
    if (!title || !slug) return null;
    return { title, year, slug };
  }

  function isListChrome(el) {
    return !!el.closest?.("nav, footer, header, .pagination, .paginate-pages");
  }

  function posterItems(doc) {
    const scoped = doc.querySelector("ul.poster-list, .poster-list");
    if (scoped) {
      const direct = [...scoped.querySelectorAll(":scope > li")].filter((li) => {
        if (isListChrome(li)) return false;
        return li.matches("li.posteritem, li.numbered-list-item, li.listitem") ||
          !!li.querySelector("[data-item-slug], [data-film-slug], [data-item-name]");
      });
      if (direct.length) return direct;
    }

    const items = [...doc.querySelectorAll("li.posteritem, li.numbered-list-item, li.listitem, .listitem")]
      .filter((el) => !isListChrome(el));
    const groups = new Map();
    for (const item of items) {
      const parent = item.parentElement || doc.body;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(item);
    }
    let best = [];
    for (const group of groups.values()) {
      if (group.length > best.length) best = group;
    }
    return best;
  }

  function attributeRows(doc) {
    const rows = [];
    const seen = new Set();
    for (const el of doc.querySelectorAll("[data-item-slug], [data-film-slug], [data-item-name]")) {
      const row = el.closest("li, article, tr, .listitem") || el;
      if (isListChrome(row) || seen.has(row)) continue;
      seen.add(row);
      rows.push(row);
    }
    const groups = new Map();
    for (const row of rows) {
      const parent = row.parentElement || doc.body;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(row);
    }
    let best = [];
    for (const group of groups.values()) {
      if (group.length > best.length) best = group;
    }
    return best;
  }

  function listEntryNodes(doc) {
    const detailed = [...doc.querySelectorAll("article.list-detailed-entry")].filter((el) => !isListChrome(el));
    if (detailed.length >= 10) return detailed;
    const posters = posterItems(doc);
    if (posters.length >= 10) return posters;
    const attrs = attributeRows(doc);
    if (attrs.length) return attrs;
    if (detailed.length) return detailed;
    return posters;
  }

  function parseLetterboxdListDocument(doc, pageNumber, pageSize) {
    const page = pageNumber > 0 ? pageNumber : 1;
    const size = pageSize > 0 ? pageSize : LB_PAGE_SIZE;
    const offset = (page - 1) * size;
    const items = listEntryNodes(doc);
    const firstExplicit = items.map(explicitRank).find((rank) => rank != null) ?? null;
    const useExplicit = firstExplicit != null && (
      page === 1 ? firstExplicit === 1 : firstExplicit === offset + 1 || firstExplicit > size
    );

    const films = [];
    const seen = new Set();
    for (const item of items) {
      if (films.length >= size) break;
      const film = filmFromListItem(item);
      if (!film || seen.has(film.slug)) continue;
      seen.add(film.slug);
      const fromMarkup = explicitRank(item);
      const rank = useExplicit && fromMarkup ? fromMarkup : offset + films.length + 1;
      films.push({ rank, title: film.title, year: film.year, slug: film.slug });
    }
    return films;
  }

  function filmsFromTop500Document(doc, pathname) {
    if (!isDefaultTop500Path(pathname)) return [];
    return parseLetterboxdListDocument(doc, pageNumberFromPath(pathname), LB_PAGE_SIZE);
  }

  function top500PagesFromDocument(doc, pageHref) {
    const current = new URL(pageHref, "https://letterboxd.com");
    const wantDetail = current.pathname.includes("/detail");
    const found = new Map();

    function consider(href) {
      let url;
      try { url = new URL(href, current.origin); } catch { return; }
      if (url.origin !== "https://letterboxd.com" && url.origin !== current.origin) return;
      if (!isDefaultTop500Path(url.pathname)) return;
      if (url.pathname.includes("/detail") !== wantDetail) return;
      const page = pageNumberFromPath(url.pathname);
      if (page > LB_MAX_PAGES) return;
      const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
      if (!found.has(page)) found.set(page, `${url.origin}${path}`);
    }

    if (isDefaultTop500Path(current.pathname)) consider(current.pathname);
    if (doc?.querySelectorAll) {
      for (const anchor of doc.querySelectorAll("a[href]")) consider(anchor.getAttribute("href"));
    }

    const highest = found.size ? Math.max(...found.keys()) : 1;
    const last = Math.min(LB_MAX_PAGES, Math.max(highest, 5));
    for (let page = 1; page <= last; page++) {
      if (!found.has(page)) found.set(page, top500PageUrl(page, wantDetail));
    }
    return [...found.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([page, url]) => ({ page, url }));
  }

  function inferRankPageSize(count) {
    if (count >= 90 && count <= 120) return LB_PAGE_SIZE;
    if (count >= 20) return count;
    return LB_PAGE_SIZE;
  }

  function mergeRankFilms(base, incoming) {
    const bySlug = new Map();
    for (const film of base || []) {
      if (film?.slug) bySlug.set(film.slug, film);
    }
    for (const film of incoming || []) {
      if (!film?.slug) continue;
      const prev = bySlug.get(film.slug);
      bySlug.set(film.slug, prev ? { ...prev, ...film, poster: film.poster || prev.poster || "" } : film);
    }
    return [...bySlug.values()].sort((a, b) => a.rank - b.rank);
  }

  function sameRankFilms(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].slug !== b[i].slug || a[i].rank !== b[i].rank || a[i].year !== b[i].year || a[i].title !== b[i].title || a[i].tt !== b[i].tt || a[i].originalTitle !== b[i].originalTitle || a[i].ttMiss !== b[i].ttMiss || a[i].poster !== b[i].poster) {
        return false;
      }
    }
    return true;
  }

  function titleNorms(title) {
    const raw = String(title || "").replace(/\s+/g, " ").trim()
      .replace(/\s*Seen\s*✓?\s*$/i, "")
      .trim();
    const withoutRank = raw.replace(/^\d+\.\s*/, "").replace(/^#\d+\s*/, "").trim();
    const withoutYear = withoutRank.replace(/\s*\(\d{4}\)\s*$/, "").replace(/\s+\d{4}$/, "").trim();
    const norms = [];
    for (const value of [withoutYear, withoutRank, raw]) {
      const norm = normalizeTitle(value);
      if (norm && !norms.includes(norm)) norms.push(norm);
    }
    return norms;
  }

  function indexLetterboxdRanks(films) {
    const byKey = new Map();
    const byTitle = new Map();
    const byTt = new Map();
    for (const film of films || []) {
      for (const title of [film.title, film.originalTitle]) {
        for (const norm of titleNorms(title)) {
          if (film.year != null) byKey.set(`${norm}|${film.year}`, film.rank);
          if (!byTitle.has(norm)) byTitle.set(norm, []);
          const list = byTitle.get(norm);
          if (!list.includes(film)) list.push(film);
        }
      }
      if (film.tt) {
        const prev = byTt.get(film.tt);
        if (prev == null || film.rank < prev) byTt.set(film.tt, film.rank);
      }
    }
    return { byKey, byTitle, byTt };
  }

  function letterboxdRankForId(index, tt) {
    if (!index?.byTt || typeof tt !== "string") return null;
    const rank = index.byTt.get(tt);
    return Number.isFinite(rank) ? rank : null;
  }

  function imdbLinksFromFilmHtml(html) {
    const text = String(html || "");
    if (!text) return null;
    if (/Just a moment|challenge-platform|cf-browser-verification/i.test(text) && !/imdb\.com\/title\/tt\d+/i.test(text)) {
      return null;
    }
    const tt = text.match(/imdb\.com\/title\/(tt\d+)/i)?.[1] || null;
    const originalMatch = text.match(/"originalName":"((?:\\.|[^"\\])*)"/);
    let originalTitle = "";
    if (originalMatch) {
      try { originalTitle = JSON.parse(`"${originalMatch[1]}"`); } catch { originalTitle = originalMatch[1]; }
    }
    originalTitle = String(originalTitle || "").replace(/\s+/g, " ").trim();
    return { tt, originalTitle: originalTitle || null };
  }

  function letterboxdRankFor(index, title, year) {
    if (!index) return null;
    const norms = titleNorms(title);
    if (!norms.length) return null;
    if (year != null) {
      for (const norm of norms) {
        const key = `${norm}|${year}`;
        if (index.byKey.has(key)) return index.byKey.get(key);
      }
    }
    const hits = [];
    for (const norm of norms) {
      for (const film of index.byTitle.get(norm) || []) {
        if (!hits.includes(film)) hits.push(film);
      }
    }
    if (!hits.length) return null;
    if (hits.length === 1) return hits[0].rank;
    if (year != null) {
      const exact = hits.find((film) => film.year === year);
      if (exact) return exact.rank;
    }
    return null;
  }

  function loadLetterboxdRanks() {
    return chrome.storage.local.get(LB_RANKS_KEY).then((data) => normalizeRankIndex(data[LB_RANKS_KEY]));
  }

  function posterUrl(value) {
    if (typeof value !== "string" || !value) return "";
    const raw = value.startsWith("//") ? `https:${value}` : value;
    try {
      const url = new URL(raw);
      return url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function letterboxdPosterUrl(slug) {
    if (typeof slug !== "string" || !slug) return "";
    return `https://letterboxd.com/film/${encodeURIComponent(slug)}/image-150/`;
  }

  function usablePoster(value) {
    const href = posterUrl(value);
    if (!href) return "";
    try {
      const url = new URL(href);
      if (/(^|\.)letterboxd\.com$/i.test(url.hostname) && /\/image-\d+\/?$/.test(url.pathname)) return "";
    } catch {
      return "";
    }
    return href;
  }

  function posterFromImdbSuggestion(data, tt) {
    const rows = Array.isArray(data?.d) ? data.d : [];
    const hit = rows.find((row) => row && row.id === tt);
    return usablePoster(hit?.i?.imageUrl);
  }

  function posterThumb(value) {
    const href = posterUrl(value);
    if (!href) return "";
    try {
      const url = new URL(href);
      if (!/(^|\.)media-amazon\.com$/i.test(url.hostname)) return href;
      if (/\._V1_[^/]*\.[A-Za-z]+$/i.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\._V1_[^/]*(\.[A-Za-z]+)$/i, "._V1_UX92_$1");
      } else if (/\.[A-Za-z]+$/.test(url.pathname)) {
        url.pathname = url.pathname.replace(/(\.[A-Za-z]+)$/, "._V1_UX92_$1");
      }
      return url.href;
    } catch {
      return href;
    }
  }

  function ttFromValue(value) {
    if (typeof value !== "string") return "";
    const match = value.match(/\b(tt\d+)\b/);
    return match ? match[1] : "";
  }

  function imageUrlFromNode(node) {
    if (!node || typeof node !== "object") return "";
    if (typeof node.primaryImage === "string") return node.primaryImage;
    if (node.primaryImage && typeof node.primaryImage.url === "string") return node.primaryImage.url;
    if (typeof node.image === "string") return node.image;
    if (node.image && typeof node.image.url === "string") return node.image.url;
    return "";
  }

  function postersFromImdbChartHtml(html) {
    const posters = {};
    if (typeof html !== "string" || !html) return posters;

    function remember(tt, url) {
      const poster = posterUrl(url);
      if (tt && poster && !posters[tt]) posters[tt] = poster;
    }

    function takeNode(node) {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      const tt = ttFromValue(node.id) || ttFromValue(node.titleId) || ttFromValue(node.const) ||
        ttFromValue(node.url) || ttFromValue(node["@id"]);
      remember(tt, imageUrlFromNode(node));
    }

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 40) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
        return;
      }
      takeNode(node);
      if (node.item) takeNode(node.item);
      if (node.node) takeNode(node.node);
      for (const value of Object.values(node)) walk(value, depth + 1);
    }

    const next = html.match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (next?.[1]) {
      try {
        const data = JSON.parse(next[1]);
        const edges = data?.props?.pageProps?.pageData?.chartTitles?.edges;
        if (Array.isArray(edges)) {
          for (const edge of edges) takeNode(edge?.node || edge?.item || edge);
        }
        walk(data, 0);
      } catch {}
    }

    const ldRe = /<script[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let ld;
    while ((ld = ldRe.exec(html))) {
      try { walk(JSON.parse(ld[1]), 0); } catch {}
    }
    return posters;
  }

  function chartMissingPosters(chart) {
    const films = chart?.films || [];
    return films.some((film) => film.tt && !film.poster);
  }

  function titleFromNode(node) {
    if (!node || typeof node !== "object") return "";
    if (typeof node.titleText === "string") return node.titleText.trim();
    if (node.titleText && typeof node.titleText.text === "string") return node.titleText.text.trim();
    if (typeof node.name === "string") return node.name.trim();
    if (typeof node.title === "string") return node.title.trim();
    return "";
  }

  function filmsFromImdbChartHtml(html) {
    if (!imdbChartHtmlLooksReal(html)) return [];
    const locale = imdbChartHtmlLocale(html);
    if (locale && !locale.startsWith("en")) return [];
    const next = html.match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!next?.[1]) return [];
    let edges = null;
    try {
      edges = JSON.parse(next[1])?.props?.pageProps?.pageData?.chartTitles?.edges;
    } catch {
      return [];
    }
    return filmsFromImdbChartEdges(edges);
  }

  function filmsFromImdbChartEdges(edges) {
    if (!Array.isArray(edges)) return [];
    const films = [];
    const seenRank = new Set();
    const seenTt = new Set();
    for (const edge of edges) {
      const node = edge?.node || edge?.item || edge;
      const tt = ttFromValue(node?.id);
      const rank = Number(edge?.currentRank);
      const title = titleFromNode(node);
      const year = typeof node?.releaseYear?.year === "number" ? node.releaseYear.year : null;
      if (!tt || !title || !Number.isFinite(rank) || rank < 1 || rank > 250) continue;
      if (seenRank.has(rank) || seenTt.has(tt)) continue;
      seenRank.add(rank);
      seenTt.add(tt);
      films.push({
        rank,
        title,
        year,
        tt,
        poster: posterUrl(imageUrlFromNode(node)),
      });
    }
    films.sort((a, b) => a.rank - b.rank);
    return films;
  }

  function fetchImdbChartFilms() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    return fetch("https://caching.graphql.imdb.com/", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-imdb-client-name": "imdb-web-next-localized",
        "x-imdb-user-language": "en-US",
      },
      body: JSON.stringify({
        query: "query Top250 { chartTitles(first: 250, chart: { chartType: TOP_RATED_MOVIES }) { edges { currentRank node { id titleText { text } releaseYear { year } primaryImage { url } } } } }",
      }),
      signal: controller.signal,
    }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then((data) => filmsFromImdbChartEdges(data?.data?.chartTitles?.edges)).finally(() => clearTimeout(timer));
  }

  function refreshImdbChart() {
    return fetchImdbChartFilms().catch(() => []).then((films) => {
      if (films.length >= 100) return films;
      return readImdbChartHtml().then((html) => filmsFromImdbChartHtml(html));
    }).then((films) => {
      if (films.length < 100) {
        return loadImdbChart().then((chart) => ({ ok: false, chart }));
      }
      return saveImdbChart(films).then(() => loadImdbChart()).then((chart) => ({
        ok: chart.films.length >= 100,
        chart,
      }));
    }).catch(() => loadImdbChart().then((chart) => ({ ok: false, chart })));
  }

  function keepLetterboxdFilmDetails(films, previousFilms) {
    const previous = new Map((previousFilms || []).filter((film) => film?.slug).map((film) => [film.slug, film]));
    return (films || []).map((film) => {
      const old = film?.slug ? previous.get(film.slug) : null;
      if (!old) return film;
      const tt = film.tt || old.tt || null;
      return {
        ...film,
        tt,
        originalTitle: film.originalTitle || old.originalTitle || null,
        poster: film.poster || old.poster || "",
        ttMiss: !tt && old.ttMiss === true,
      };
    });
  }

  function updateMovieLists() {
    return Promise.all([
      refreshImdbChart(),
      loadLetterboxdRanks().then((previous) => syncLetterboxdRanks({ force: true }).then((result) => ({ previous, result }))),
    ]).then(([imdb, letterboxd]) => {
      const previous = letterboxd.previous;
      const result = letterboxd.result || {};
      const collected = result.index || previous;
      const letterboxdOk = result.ok === true && !!collected?.films?.length;
      const finish = (ranks) => Promise.resolve({
        imdbOk: imdb.ok === true,
        imdbChart: imdb.chart,
        letterboxdOk,
        letterboxdError: result.error || (letterboxdOk ? null : "unreachable"),
        letterboxdRanks: ranks,
      });
      if (!letterboxdOk) return finish(previous);
      const films = keepLetterboxdFilmDetails(collected.films, previous.films);
      const changed = films.some((film, i) => (
        film.tt !== collected.films[i].tt ||
        film.originalTitle !== collected.films[i].originalTitle ||
        film.poster !== collected.films[i].poster ||
        film.ttMiss !== collected.films[i].ttMiss
      ));
      if (!changed) return finish(collected);
      return saveLetterboxdRanks({ updatedAt: collected.updatedAt || Date.now(), films }).then(finish);
    });
  }

  function titlesFromImdbChartHtml(html) {
    const titles = {};
    if (typeof html !== "string" || !html) return titles;

    function remember(tt, title) {
      const clean = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
      if (tt && clean && !titles[tt]) titles[tt] = clean;
    }

    function takeNode(node) {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      const tt = ttFromValue(node.id) || ttFromValue(node.titleId) || ttFromValue(node.const) ||
        ttFromValue(node.url) || ttFromValue(node["@id"]);
      remember(tt, titleFromNode(node));
    }

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 40) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
        return;
      }
      takeNode(node);
      if (node.item) takeNode(node.item);
      if (node.node) takeNode(node.node);
      for (const value of Object.values(node)) walk(value, depth + 1);
    }

    const next = html.match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (next?.[1]) {
      try {
        const data = JSON.parse(next[1]);
        const edges = data?.props?.pageProps?.pageData?.chartTitles?.edges;
        if (Array.isArray(edges)) {
          for (const edge of edges) takeNode(edge?.node || edge?.item || edge);
        }
        walk(data, 0);
      } catch {}
    }

    const ldRe = /<script[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let ld;
    while ((ld = ldRe.exec(html))) {
      try { walk(JSON.parse(ld[1]), 0); } catch {}
    }
    return titles;
  }

  function imdbChartHtmlLocale(html) {
    if (typeof html !== "string" || !html) return "";
    const lang = (html.match(/<html\b[^>]*\blang=["']([^"']+)["']/i) || [])[1];
    if (lang) return lang.toLowerCase();
    const next = html.match(/<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!next?.[1]) return "";
    try {
      const data = JSON.parse(next[1]);
      const locale = data?.props?.pageProps?.translationContext?.i18n?.locale || data?.locale || "";
      return typeof locale === "string" ? locale.toLowerCase() : "";
    } catch {
      return "";
    }
  }

  function imdbChartHtmlLooksGerman(html) {
    return imdbChartHtmlLooksReal(html) && imdbChartHtmlLocale(html).startsWith("de");
  }

  function chartMissingGermanTitles(chart) {
    const films = chart?.films || [];
    return films.some((film) => film.tt && !film.titleDe);
  }

  function applyChartGermanTitles(chart, titles) {
    const films = (chart?.films || []).map((film) => ({
      ...film,
      titleDe: film.titleDe || (typeof titles?.[film.tt] === "string" ? titles[film.tt] : "") || "",
    }));
    return { updatedAt: chart?.updatedAt || 0, films };
  }

  function normalizeTitleLang(value) {
    return value === "de" ? "de" : "en";
  }

  function loadTitleLang() {
    return chrome.storage.local.get(TITLE_LANG_KEY).then((data) => normalizeTitleLang(data[TITLE_LANG_KEY]));
  }

  function saveTitleLang(value) {
    const titleLang = normalizeTitleLang(value);
    return chrome.storage.local.set({ [TITLE_LANG_KEY]: titleLang }).then(() => titleLang);
  }

  function applyChartPosters(chart, posters) {
    const films = (chart?.films || []).map((film) => ({
      ...film,
      poster: film.poster || posterUrl(posters?.[film.tt]) || "",
    }));
    return { updatedAt: chart?.updatedAt || 0, films };
  }

  function normalizeImdbChart(raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.films)) return { updatedAt: 0, films: [] };
    const films = [];
    const seenTt = new Set();
    const seenRank = new Set();
    for (const film of raw.films) {
      if (!film || typeof film.title !== "string" || !film.title) continue;
      const rank = Number(film.rank);
      const tt = typeof film.tt === "string" && /^tt\d+$/.test(film.tt) ? film.tt : "";
      if (!Number.isFinite(rank) || rank < 1 || rank > 250) continue;
      if ((tt && seenTt.has(tt)) || seenRank.has(rank)) continue;
      if (tt) seenTt.add(tt);
      seenRank.add(rank);
      const poster = posterUrl(film.poster);
      const titleDe = typeof film.titleDe === "string" ? film.titleDe.replace(/\s+/g, " ").trim() : "";
      films.push({
        rank,
        title: film.title,
        titleDe,
        year: typeof film.year === "number" ? film.year : null,
        tt,
        poster,
      });
    }
    films.sort((a, b) => a.rank - b.rank);
    return { updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0, films };
  }

  let bundledGermanTitles = null;
  function loadBundledGermanTitles() {
    if (bundledGermanTitles) return Promise.resolve(bundledGermanTitles);
    if (!chrome.runtime?.getURL) return Promise.resolve({});
    return fetch(chrome.runtime.getURL("imdb-titles-de.json")).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then((data) => {
      bundledGermanTitles = data && typeof data === "object" && !Array.isArray(data) ? data : {};
      return bundledGermanTitles;
    }).catch(() => ({}));
  }

  let bundledLetterboxdGermanTitles = null;
  function loadBundledLetterboxdGermanTitles() {
    if (bundledLetterboxdGermanTitles) return Promise.resolve(bundledLetterboxdGermanTitles);
    if (!chrome.runtime?.getURL) return Promise.resolve({ bySlug: {}, byTt: {}, ttBySlug: {}, posterByTt: {}, posterBySlug: {} });
    return fetch(chrome.runtime.getURL("letterboxd-titles-de.json")).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then((data) => {
      const bySlug = data?.bySlug && typeof data.bySlug === "object" && !Array.isArray(data.bySlug) ? data.bySlug : {};
      const byTt = data?.byTt && typeof data.byTt === "object" && !Array.isArray(data.byTt) ? data.byTt : {};
      const ttBySlug = data?.ttBySlug && typeof data.ttBySlug === "object" && !Array.isArray(data.ttBySlug) ? data.ttBySlug : {};
      const posterByTt = data?.posterByTt && typeof data.posterByTt === "object" && !Array.isArray(data.posterByTt) ? data.posterByTt : {};
      const posterBySlug = data?.posterBySlug && typeof data.posterBySlug === "object" && !Array.isArray(data.posterBySlug) ? data.posterBySlug : {};
      bundledLetterboxdGermanTitles = { bySlug, byTt, ttBySlug, posterByTt, posterBySlug };
      return bundledLetterboxdGermanTitles;
    }).catch(() => ({ bySlug: {}, byTt: {}, ttBySlug: {}, posterByTt: {}, posterBySlug: {} }));
  }

  function letterboxdTt(film, titles) {
    if (typeof film?.tt === "string" && /^tt\d+$/.test(film.tt)) return film.tt;
    const mapped = film?.slug && typeof titles?.ttBySlug?.[film.slug] === "string" ? titles.ttBySlug[film.slug] : "";
    return /^tt\d+$/.test(mapped) ? mapped : "";
  }

  function letterboxdBundledPoster(film, titles) {
    const tt = letterboxdTt(film, titles);
    const fromTt = tt && typeof titles?.posterByTt?.[tt] === "string" ? titles.posterByTt[tt] : "";
    if (usablePoster(fromTt)) return usablePoster(fromTt);
    const fromSlug = film?.slug && typeof titles?.posterBySlug?.[film.slug] === "string" ? titles.posterBySlug[film.slug] : "";
    return usablePoster(fromSlug);
  }

  function imdbTitleUrl(tt) {
    return typeof tt === "string" && /^tt\d+$/.test(tt) ? `https://www.imdb.com/title/${tt}/` : "";
  }

  function letterboxdFilmUrl(slug) {
    return typeof slug === "string" && slug ? `https://letterboxd.com/film/${encodeURIComponent(slug)}/` : "";
  }

  function letterboxdGermanTitle(film, titles) {
    const byTt = titles?.byTt || {};
    const bySlug = titles?.bySlug || {};
    const fromTt = film?.tt && typeof byTt[film.tt] === "string" ? byTt[film.tt].replace(/\s+/g, " ").trim() : "";
    if (fromTt) return fromTt;
    const fromSlug = film?.slug && typeof bySlug[film.slug] === "string" ? bySlug[film.slug].replace(/\s+/g, " ").trim() : "";
    return fromSlug;
  }

  function loadImdbChart() {
    return Promise.all([
      chrome.storage.local.get(IMDB_CHART_KEY).then((data) => normalizeImdbChart(data[IMDB_CHART_KEY])),
      loadBundledGermanTitles(),
    ]).then(([chart, titles]) => {
      if (!chart.films.length) return chart;
      const next = applyChartGermanTitles(chart, titles);
      if (!next.films.some((film, i) => film.titleDe !== chart.films[i].titleDe)) return next;
      return saveImdbChart(next.films).then((saved) => saved || next);
    });
  }

  function saveImdbChart(films) {
    const chart = normalizeImdbChart({ updatedAt: Date.now(), films });
    if (!chart.films.length) return Promise.resolve(null);
    return chrome.storage.local.get(IMDB_CHART_KEY).then((data) => {
      const prev = normalizeImdbChart(data[IMDB_CHART_KEY]);
      if (chart.films.length < prev.films.length && chart.films.length < 250) return prev;
      const prevByTt = new Map(prev.films.filter((film) => film.tt).map((film) => [film.tt, film]));
      chart.films = chart.films.map((film) => {
        const old = film.tt ? prevByTt.get(film.tt) : null;
        if (!old) return film;
        return {
          ...film,
          poster: film.poster || old.poster,
          titleDe: film.titleDe || old.titleDe,
        };
      });
      const same = prev.films.length === chart.films.length && prev.films.every((film, i) =>
        film.tt === chart.films[i].tt &&
        film.rank === chart.films[i].rank &&
        film.title === chart.films[i].title &&
        film.titleDe === chart.films[i].titleDe &&
        film.year === chart.films[i].year &&
        film.poster === chart.films[i].poster
      );
      if (same) return prev;
      return chrome.storage.local.set({ [IMDB_CHART_KEY]: chart }).then(() => chart);
    });
  }

  function imdbChartHtmlLooksReal(html) {
    return typeof html === "string" && html.length > 1000 &&
      (html.includes("__NEXT_DATA__") || html.includes("application/ld+json")) &&
      /\/title\/tt\d+/.test(html);
  }

  function fetchImdbChartHtml(url, looksReal) {
    const target = url || "https://www.imdb.com/chart/top/";
    const accept = looksReal || imdbChartHtmlLooksReal;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    return fetch(target, {
      credentials: "include",
      redirect: "follow",
      cache: "no-cache",
      signal: controller.signal,
    }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.text();
    }).then((html) => {
      if (!accept(html)) throw new Error("blocked");
      return html;
    }).finally(() => clearTimeout(timer));
  }

  function htmlFromImdbTab(tabId) {
    if (!tabId || !chrome.scripting?.executeScript) return Promise.resolve("");
    return chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.documentElement?.outerHTML || "",
    }).then((results) => results?.[0]?.result || "").catch(() => "");
  }

  function waitForTabComplete(tabId, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error("timeout"));
      }, timeoutMs);
      function onUpdated(id, info) {
        if (id !== tabId || info.status !== "complete") return;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.get(tabId).then((tab) => {
        if (tab.status === "complete") {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      }).catch((error) => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(error);
      });
    });
  }

  function readOpenImdbChartHtml(patterns) {
    if (!chrome.tabs?.query) return Promise.resolve("");
    return chrome.tabs.query({
      url: patterns || ["https://www.imdb.com/chart/top*", "https://www.imdb.com/en/chart/top*"],
    }).then((tabs) => {
      const tab = (tabs || []).find((entry) => entry.id != null);
      if (!tab) return "";
      return htmlFromImdbTab(tab.id);
    }).catch(() => "");
  }

  function readFreshImdbChartHtml(url, looksReal) {
    const target = url || "https://www.imdb.com/chart/top/";
    const accept = looksReal || imdbChartHtmlLooksReal;
    if (!chrome.tabs?.create || !chrome.tabs?.remove) return Promise.resolve("");
    let tabId = null;
    return chrome.tabs.create({ url: target, active: false }).then((tab) => {
      tabId = tab.id;
      return waitForTabComplete(tabId, 20000).then(() => htmlFromImdbTab(tabId)).then((html) => {
        if (accept(html)) return html;
        return new Promise((resolve) => setTimeout(resolve, 1200)).then(() => htmlFromImdbTab(tabId));
      });
    }).catch(() => "").finally(() => {
      if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
    });
  }

  function readImdbChartHtml() {
    return fetchImdbChartHtml().catch(() => readOpenImdbChartHtml()).then((html) => {
      if (imdbChartHtmlLooksReal(html)) return html;
      return readFreshImdbChartHtml();
    }).then((html) => (imdbChartHtmlLooksReal(html) ? html : ""));
  }

  function readImdbGermanChartHtml() {
    const url = "https://www.imdb.com/de/chart/top/";
    const patterns = ["https://www.imdb.com/de/chart/top*"];
    return fetchImdbChartHtml(url, imdbChartHtmlLooksGerman).catch(() => readOpenImdbChartHtml(patterns)).then((html) => (
      imdbChartHtmlLooksGerman(html) ? html : ""
    ));
  }

  let posterFill = null;
  function fillImdbChartPosters() {
    if (posterFill) return posterFill;
    posterFill = loadImdbChart().then((chart) => {
      if (!chart.films.length || !chartMissingPosters(chart)) return chart;
      return readImdbChartHtml().then((html) => {
        const posters = postersFromImdbChartHtml(html);
        if (!Object.keys(posters).length) return chart;
        const next = applyChartPosters(chart, posters);
        if (!next.films.some((film, i) => film.poster !== chart.films[i].poster)) return chart;
        return saveImdbChart(next.films).then((saved) => saved || next);
      });
    }).finally(() => {
      posterFill = null;
    });
    return posterFill;
  }

  function ranksMissingNotablePosters(rankIndex, germanTitles) {
    const ranks = rankIndex?.films ? normalizeRankIndex(rankIndex) : normalizeRankIndex({ films: rankIndex || [] });
    return ranks.films.some((film) => (
      film.rank >= 1 && film.rank <= LB_NOTABLE_LIMIT && !usablePoster(film.poster) && !!letterboxdTt(film, germanTitles)
    ));
  }

  function fetchImdbSuggestionPoster(tt) {
    if (!/^tt\d+$/.test(tt)) return Promise.resolve("");
    return fetch(`https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(tt)}.json`).then((response) => {
      if (!response.ok) return "";
      return response.json().then((data) => posterFromImdbSuggestion(data, tt));
    }).catch(() => "");
  }

  let notablePosterFill = null;
  function fillLetterboxdNotablePosters() {
    if (notablePosterFill) return notablePosterFill;
    notablePosterFill = Promise.all([
      loadLetterboxdRanks(),
      loadBundledLetterboxdGermanTitles(),
    ]).then(async ([ranks, titles]) => {
      const missing = ranks.films.filter((film) => (
        film.rank >= 1 && film.rank <= LB_NOTABLE_LIMIT && film.slug && !usablePoster(film.poster) && letterboxdTt(film, titles)
      ));
      if (!missing.length) return ranks;
      const posters = new Map();
      let nextIndex = 0;
      async function worker() {
        while (nextIndex < missing.length) {
          const film = missing[nextIndex];
          nextIndex += 1;
          const poster = await fetchImdbSuggestionPoster(letterboxdTt(film, titles));
          if (poster) posters.set(film.slug, poster);
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (!posters.size) return ranks;
      const next = ranks.films.map((film) => (
        posters.has(film.slug) ? { ...film, poster: posters.get(film.slug) } : film
      ));
      return commitLetterboxdRanks(next, false);
    }).finally(() => {
      notablePosterFill = null;
    });
    return notablePosterFill;
  }

  let germanTitleFill = null;
  function fillImdbChartGermanTitles() {
    if (germanTitleFill) return germanTitleFill;
    germanTitleFill = loadImdbChart().finally(() => {
      germanTitleFill = null;
    });
    return germanTitleFill;
  }

  function saveImdbGermanTitles(titlesByTt) {
    return loadImdbChart().then((chart) => {
      if (!chart.films.length) return chart;
      const next = applyChartGermanTitles(chart, titlesByTt || {});
      if (!next.films.some((film, i) => film.titleDe !== chart.films[i].titleDe)) return chart;
      return saveImdbChart(next.films).then((saved) => saved || next);
    });
  }

  function combinedByMedian(imdbFilms, rankIndex) {
    const films = rankIndex?.films || (Array.isArray(rankIndex) ? rankIndex : []);
    const index = rankIndex && rankIndex.byTt ? rankIndex : indexLetterboxdRanks(films);
    const byRank = new Map(films.map((film) => [film.rank, film]));
    const rows = [];
    for (const film of normalizeImdbChart({ films: imdbFilms }).films) {
      let lbRank = letterboxdRankForId(index, film.tt);
      if (lbRank == null) lbRank = letterboxdRankFor(index, film.title, film.year);
      const onList = lbRank != null;
      const lbPlace = onList ? lbRank : LB_OUTSIDE_RANK;
      const lbFilm = onList ? byRank.get(lbRank) : null;
      rows.push({
        tt: film.tt,
        slug: lbFilm?.slug || "",
        title: film.title,
        titleDe: film.titleDe,
        year: film.year,
        poster: film.poster,
        imdbRank: film.rank,
        lbRank: onList ? lbRank : null,
        median: (film.rank + lbPlace) / 2,
      });
    }
    rows.sort((a, b) => {
      const worseA = Math.max(a.imdbRank, a.lbRank == null ? LB_OUTSIDE_RANK : a.lbRank);
      const worseB = Math.max(b.imdbRank, b.lbRank == null ? LB_OUTSIDE_RANK : b.lbRank);
      return a.median - b.median || worseA - worseB || a.imdbRank - b.imdbRank || a.title.localeCompare(b.title);
    });
    return rows.map((row, i) => ({ place: i + 1, ...row }));
  }

  function letterboxdNotableMentions(imdbFilms, rankIndex, germanTitles) {
    const ranks = rankIndex?.films ? normalizeRankIndex(rankIndex) : normalizeRankIndex({ films: rankIndex || [] });
    const matched = new Set();
    for (const row of combinedByMedian(imdbFilms, ranks)) {
      if (row.lbRank != null) matched.add(row.lbRank);
    }
    return ranks.films
      .filter((film) => film.rank >= 1 && film.rank <= LB_NOTABLE_LIMIT && !matched.has(film.rank))
      .map((film, i) => ({
        place: i + 1,
        tt: letterboxdTt(film, germanTitles),
        slug: film.slug || "",
        title: film.title,
        titleDe: letterboxdGermanTitle(film, germanTitles),
        year: film.year,
        poster: usablePoster(film.poster) || letterboxdBundledPoster(film, germanTitles),
        lbRank: film.rank,
      }));
  }

  function rankBound(value) {
    if (value == null || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function filterCombinedRows(rows, bounds) {
    const filter = bounds || {};
    let imdbFrom = rankBound(filter.imdbFrom);
    let imdbTo = rankBound(filter.imdbTo);
    let lbFrom = rankBound(filter.lbFrom);
    let lbTo = rankBound(filter.lbTo);
    if (imdbFrom != null && imdbTo != null && imdbFrom > imdbTo) {
      const swap = imdbFrom;
      imdbFrom = imdbTo;
      imdbTo = swap;
    }
    if (lbFrom != null && lbTo != null && lbFrom > lbTo) {
      const swap = lbFrom;
      lbFrom = lbTo;
      lbTo = swap;
    }
    return (rows || []).filter((row) => {
      const lbPlace = row.lbRank == null ? LB_OUTSIDE_RANK : row.lbRank;
      if (imdbFrom != null && row.imdbRank < imdbFrom) return false;
      if (imdbTo != null && row.imdbRank > imdbTo) return false;
      if (lbFrom != null && lbPlace < lbFrom) return false;
      if (lbTo != null && lbPlace > lbTo) return false;
      return true;
    });
  }

  function chartExport(chart) {
    const normalized = normalizeImdbChart(chart);
    return {
      updatedAt: normalized.updatedAt,
      films: normalized.films.map((film) => {
        const row = {
          rank: film.rank,
          title: film.title,
          year: film.year,
          tt: film.tt,
        };
        if (film.titleDe) row.titleDe = film.titleDe;
        if (film.poster) row.poster = film.poster;
        return row;
      }),
    };
  }

  function rankExport(index) {
    const normalized = normalizeRankIndex(index);
    return {
      updatedAt: normalized.updatedAt,
      films: normalized.films.map((film) => {
        const row = {
          rank: film.rank,
          title: film.title,
          year: film.year,
          slug: film.slug,
        };
        if (film.tt) row.tt = film.tt;
        if (film.originalTitle) row.originalTitle = film.originalTitle;
        if (film.poster) row.poster = film.poster;
        return row;
      }),
    };
  }

  function parseImportedJson(data) {
    const result = { seen: null, ranks: null, chart: null };
    if (!data || typeof data !== "object" || Array.isArray(data)) return result;
    const chartRaw = data.imdbChart && Array.isArray(data.imdbChart.films)
      ? data.imdbChart
      : (data.kind === "imdb-chart" && Array.isArray(data.films) ? data : null);
    if (chartRaw) {
      const chart = normalizeImdbChart(chartRaw);
      if (chart.films.length) result.chart = chart;
    }
    const rankRaw = data.letterboxdRanks && Array.isArray(data.letterboxdRanks.films)
      ? data.letterboxdRanks
      : (!chartRaw && Array.isArray(data.films) ? data : null);
    if (rankRaw) {
      const ranks = normalizeRankIndex(rankRaw);
      if (ranks.films.length) result.ranks = ranks;
    }
    if (data.seen && typeof data.seen === "object" && !Array.isArray(data.seen)) {
      const seen = migrateSeen(data.seen);
      if (Object.keys(seen).length) result.seen = seen;
    } else if (!result.ranks && !result.chart) {
      const seen = migrateSeen(data);
      if (Object.keys(seen).length) result.seen = seen;
    }
    return result;
  }

  function replaceLetterboxdRanks(raw) {
    const index = normalizeRankIndex(raw);
    if (!index.films.length) return Promise.resolve(null);
    return saveLetterboxdRanks({
      updatedAt: typeof raw?.updatedAt === "number" ? raw.updatedAt : Date.now(),
      films: index.films,
    });
  }

  function saveLetterboxdRanks(index) {
    const normalized = normalizeRankIndex({
      updatedAt: index.updatedAt,
      complete: isCompleteRankSet(index.films),
      films: index.films,
    });
    normalized.complete = isCompleteRankSet(normalized.films);
    return chrome.storage.local.set({ [LB_RANKS_KEY]: normalized }).then(() => normalized);
  }

  let rankWrite = Promise.resolve();
  function enqueueRankWrite(task) {
    const run = rankWrite.then(() => task(), () => task());
    rankWrite = run.then(() => undefined, () => undefined);
    return run;
  }

  function commitLetterboxdRanks(films, replace) {
    return enqueueRankWrite(() => loadLetterboxdRanks().then((prev) => {
      const next = replace ? mergeRankFilms([], films) : mergeRankFilms(prev.films, films);
      if (!replace && next.length < prev.films.length) return prev;
      if (sameRankFilms(prev.films, next)) return prev;
      return saveLetterboxdRanks({ updatedAt: Date.now(), films: next });
    }));
  }

  function upsertLetterboxdRanks(pageFilms) {
    if (!pageFilms?.length) return loadLetterboxdRanks();
    return enqueueRankWrite(() => loadLetterboxdRanks().then((prev) => {
      const films = mergeRankFilms(prev.films, pageFilms);
      if (sameRankFilms(prev.films, films)) return prev;
      return saveLetterboxdRanks({ updatedAt: Date.now(), films });
    }));
  }

  function fetchListHtml(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    return fetch(url, {
      credentials: "include",
      redirect: "follow",
      cache: "no-cache",
      signal: controller.signal,
    }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.text();
    }).then((html) => {
      if (isBlockedListHtml(html)) throw new Error("blocked");
      return html;
    }).finally(() => clearTimeout(timer));
  }

  function collectLetterboxdTop500(fetchText) {
    const get = fetchText || fetchListHtml;

    function collect(detail) {
      const films = [];
      const seen = new Set();
      let pageSize = LB_PAGE_SIZE;
      let gotPage = false;

      function step(page) {
        if (page > LB_MAX_PAGES) {
          return Promise.resolve({ films, reachedEnd: true, gotPage });
        }
        return Promise.resolve()
          .then(() => get(top500PageUrl(page, detail)))
          .then((html) => {
            const doc = new DOMParser().parseFromString(html, "text/html");
            const pageFilms = parseLetterboxdListDocument(doc, page, page === 1 ? LB_PAGE_SIZE : pageSize);
            if (!pageFilms.length) {
              return { films, reachedEnd: gotPage, gotPage };
            }
            if (page === 1 && pageFilms.length >= 20 && pageFilms.length < LB_PAGE_SIZE) {
              pageSize = pageFilms.length;
            }
            for (const film of pageFilms) {
              if (seen.has(film.slug)) continue;
              seen.add(film.slug);
              films.push(film);
            }
            gotPage = true;
            if (films.length >= LB_LIST_LENGTH || pageFilms.length < pageSize) {
              return { films, reachedEnd: true, gotPage };
            }
            return step(page + 1);
          })
          .catch(() => (page >= LB_MAX_PAGES ? { films, reachedEnd: false, gotPage } : step(page + 1)));
      }

      return step(1);
    }

    return collect(true).then((detailResult) => {
      if (detailResult.films.length >= LB_LIST_LENGTH) return detailResult;
      return collect(false).then((posterResult) => (
        posterResult.films.length > detailResult.films.length ? posterResult : detailResult
      ));
    });
  }

  let rankSync = null;

  function syncLetterboxdRanks(options) {
    const opts = options || {};
    if (rankSync && !opts.force) return rankSync;

    const run = (rankSync || Promise.resolve()).then(() => {
      const attempts = [];
      if (opts.fetchText) attempts.push(opts.fetchText);
      attempts.push(fetchListHtml);
      let best = { films: [], reachedEnd: false, gotPage: false };

      function tryNext(index) {
        if (index >= attempts.length || best.films.length >= LB_LIST_LENGTH) return Promise.resolve(best);
        return collectLetterboxdTop500(attempts[index]).then((result) => {
          if (result.films.length > best.films.length) best = result;
          if (result.films.length >= LB_LIST_LENGTH) return best;
          return tryNext(index + 1);
        }).catch(() => tryNext(index + 1));
      }

      return tryNext(0).then((collected) => enqueueRankWrite(() => loadLetterboxdRanks().then((prev) => {
        if (!collected.films.length) {
          return { ok: false, index: prev, error: "unreachable" };
        }
        const films = collected.films.length >= LB_LIST_LENGTH
          ? mergeRankFilms([], collected.films).filter((film) => film.rank >= 1 && film.rank <= LB_LIST_LENGTH)
          : mergeRankFilms(prev.films, collected.films);
        if (sameRankFilms(prev.films, films)) {
          return { ok: true, index: prev, error: prev.complete ? null : "partial" };
        }
        return saveLetterboxdRanks({ updatedAt: Date.now(), films }).then((index) => ({
          ok: true,
          index,
          error: index.complete ? null : "partial",
        }));
      })));
    });

    rankSync = run.finally(() => {
      if (rankSync === run) rankSync = null;
    });
    return rankSync;
  }

  function shadowRootOf(el) {
    if (!el) return null;
    if (el.shadowRoot) return el.shadowRoot;
    try {
      return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) || null;
    } catch {
      return null;
    }
  }

  function forEachInTree(root, selector, visit, seen) {
    if (!root?.querySelectorAll || seen.has(root)) return;
    seen.add(root);
    root.querySelectorAll(selector).forEach(visit);
    root.querySelectorAll("template").forEach((tpl) => {
      if (tpl.content) forEachInTree(tpl.content, selector, visit, seen);
    });
  }

  function forEachInShadow(root, selector, visit, seen) {
    if (!root?.querySelectorAll || seen.has(root)) return;
    seen.add(root);
    root.querySelectorAll("*").forEach((el) => {
      const shadow = shadowRootOf(el);
      if (!shadow || seen.has(shadow)) return;
      forEachInTree(shadow, selector, visit, seen);
      forEachInShadow(shadow, selector, visit, seen);
    });
  }

  function rowForFilmNode(el) {
    // The detail list draws its divider on div.listitem, which wraps the article.
    // Hiding only the article leaves that border behind the previous row's border.
    const listitem = el.closest?.(".listitem, li.posteritem, li.numbered-list-item");
    if (listitem) {
      const marks = listitem.querySelectorAll?.("[data-item-slug], [data-film-slug]");
      if (!marks || marks.length <= 1) return listitem;
    }
    const row = el.closest?.("li, article, tr") || el;
    if (row === el) return el;
    const marks = row.querySelectorAll?.("[data-item-slug], [data-film-slug]");
    if (marks && marks.length > 1) return el;
    return row;
  }

  function orderFilmEntries(entries) {
    const copy = entries.slice();
    copy.sort((a, b) => {
      if (!a.row?.compareDocumentPosition || !b.row) return 0;
      const pos = a.row.compareDocumentPosition(b.row);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return copy;
  }

  function largestFilmGroup(entries) {
    if (entries.length < 10) return entries;
    const groups = new Map();
    for (const entry of entries) {
      const parent = entry.row.parentElement || entry.row;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(entry);
    }
    let best = [];
    for (const group of groups.values()) {
      if (group.length > best.length) best = group;
    }
    return best.length >= 10 ? best : entries;
  }

  const FILM_NODE_SELECTOR = "[data-item-slug], [data-film-slug], [data-item-name], a[href*='/film/']";

  function collectFilmEntries(root, pierceShadow) {
    const bySlug = new Map();
    function visit(el) {
      if (el.closest?.("#seen-hider-lb-status")) return;
      const row = rowForFilmNode(el);
      const film = filmFromListItem(row);
      if (!film || bySlug.has(film.slug)) return;
      bySlug.set(film.slug, { ...film, row, chrome: isListChrome(row) });
    }
    forEachInTree(root, FILM_NODE_SELECTOR, visit, new Set());
    if (pierceShadow && bySlug.size < 20) forEachInShadow(root, FILM_NODE_SELECTOR, visit, new Set());
    const entries = [...bySlug.values()];
    const visible = entries.filter((entry) => !entry.chrome);
    return largestFilmGroup(visible.length >= 10 ? visible : entries);
  }

  function filmEntriesInDocument(doc) {
    const root = doc?.querySelectorAll ? doc : null;
    if (!root) return [];
    const main = root.querySelector("section.col-main") || root.querySelector("[role='main']") || root.querySelector("main");
    if (main) {
      const scoped = orderFilmEntries(collectFilmEntries(main, true));
      if (scoped.length >= 10) return scoped;
    }
    return orderFilmEntries(collectFilmEntries(root, true));
  }

  function revealTemplateFilms(doc) {
    if (!doc?.querySelectorAll || doc === document) return doc;
    for (const tpl of [...doc.querySelectorAll("template")]) {
      if (!tpl.content?.childNodes?.length) continue;
      const wrap = doc.createElement("div");
      wrap.appendChild(tpl.content.cloneNode(true));
      (doc.body || doc.documentElement).appendChild(wrap);
    }
    return doc;
  }

  function decodeListText(text) {
    return String(text || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, "\"")
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/\s+/g, " ")
      .trim();
  }

  function filmsInMarkupChunk(chunk) {
    const films = [];
    const seen = new Set();
    const tagRe = /<[^>\s/][^>]*\bdata-item-slug="([^"]+)"[^>]*>/gi;
    let match;
    while ((match = tagRe.exec(chunk))) {
      const tag = match[0];
      const slug = match[1];
      if (!slug || seen.has(slug)) continue;
      const name =
        /data-item-name="([^"]*)"/.exec(tag)?.[1] ||
        /data-item-full-display-name="([^"]*)"/.exec(tag)?.[1] ||
        "";
      const parsed = parseTitleYear(decodeListText(name));
      if (!parsed.title) continue;
      seen.add(slug);
      films.push({ slug, title: parsed.title, year: parsed.year });
    }
    return films;
  }

  function filmsFromListHtml(html, pageNumber, pageSize) {
    const page = pageNumber > 0 ? pageNumber : 1;
    const size = pageSize > 0 ? pageSize : LB_PAGE_SIZE;
    const source = String(html || "");
    const sections = [];
    const listRe = /<ul\b[^>]*class="[^"]*\bposter-list\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi;
    let section;
    while ((section = listRe.exec(source))) sections.push(section[1]);
    const chunks = sections.length ? sections : [source];
    let best = [];
    for (const chunk of chunks) {
      const films = filmsInMarkupChunk(chunk);
      if (films.length > best.length) best = films;
    }
    const offset = (page - 1) * size;
    return best.slice(0, size).map((film, index) => ({
      rank: offset + index + 1,
      title: film.title,
      year: film.year,
      slug: film.slug,
    }));
  }

  return {
    SEEN_KEY,
    YEAR_KEY,
    IGNORE_SEEN_KEY,
    LB_RANKS_KEY,
    IMDB_CHART_KEY,
    TITLE_LANG_KEY,
    LB_OUTSIDE_RANK,
    LB_NOTABLE_LIMIT,
    normalizeTitle,
    migrateSeen,
    loadState,
    saveSeen,
    englishTitleOf,
    matchesSeen,
    findSeenKey,
    parseYearFilter,
    yearMatchesFilter,
    normalizeRankIndex,
    ranksAreFresh,
    isDefaultTop500Path,
    filmsFromTop500Document,
    pageNumberFromPath,
    top500PagesFromDocument,
    inferRankPageSize,
    parseLetterboxdListDocument,
    filmEntriesInDocument,
    revealTemplateFilms,
    filmsFromListHtml,
    isBlockedListHtml,
    commitLetterboxdRanks,
    rankExport,
    chartExport,
    parseImportedJson,
    replaceLetterboxdRanks,
    indexLetterboxdRanks,
    letterboxdRankFor,
    letterboxdRankForId,
    imdbLinksFromFilmHtml,
    loadLetterboxdRanks,
    normalizeImdbChart,
    loadImdbChart,
    saveImdbChart,
    posterUrl,
    letterboxdPosterUrl,
    usablePoster,
    posterFromImdbSuggestion,
    posterThumb,
    postersFromImdbChartHtml,
    chartMissingPosters,
    fillImdbChartPosters,
    ranksMissingNotablePosters,
    fillLetterboxdNotablePosters,
    filmsFromImdbChartHtml,
    refreshImdbChart,
    updateMovieLists,
    titlesFromImdbChartHtml,
    chartMissingGermanTitles,
    fillImdbChartGermanTitles,
    saveImdbGermanTitles,
    loadTitleLang,
    saveTitleLang,
    loadBundledLetterboxdGermanTitles,
    letterboxdTt,
    imdbTitleUrl,
    letterboxdFilmUrl,
    combinedByMedian,
    letterboxdNotableMentions,
    filterCombinedRows,
    upsertLetterboxdRanks,
    syncLetterboxdRanks,
  };
})();
