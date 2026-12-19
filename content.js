(() => {
  const {
    SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY, LB_RANKS_KEY,
    loadState, saveSeen, migrateSeen, matchesSeen, parseYearFilter, yearMatchesFilter,
    indexLetterboxdRanks, letterboxdRankFor, letterboxdRankForId, normalizeRankIndex, ranksAreFresh, syncLetterboxdRanks,
    saveImdbChart, saveImdbGermanTitles, fillImdbChartGermanTitles, posterUrl,
  } = SeenHider;

  const BTN_CLASS = "imdb-seen-hider-btn";
  const BTN_SEEN_CLASS = "imdb-seen-hider-btn--marked";
  const HIDDEN_CLASS = "imdb-seen-hider-hidden";
  const LB_CLASS = "imdb-seen-hider-lb";
  const ROW_ATTR = "data-imdb-seen-hider-id";
  const YEAR_ATTR = "data-imdb-seen-hider-year";
  const TITLE_RE = /\/title\/(tt\d+)\b/;
  const PURE_YEAR_RE = /^(19|20)\d{2}$/;

  let seenTitles = {};
  let yearFilter = null;
  let ignoreSeen = false;
  let yearIndex = {};
  let chartMeta = {};
  let letterboxdRanks = { updatedAt: 0, complete: false, films: [] };
  let rankLookup = indexLetterboxdRanks([]);

  function load() {
    return loadState().then((state) => {
      seenTitles = state.seenTitles;
      yearFilter = state.yearFilter;
      ignoreSeen = state.ignoreSeen;
      setLetterboxdRanks(state.letterboxdRanks);
    });
  }

  function setLetterboxdRanks(index) {
    letterboxdRanks = index || { updatedAt: 0, complete: false, films: [] };
    rankLookup = indexLetterboxdRanks(letterboxdRanks.films);
  }

  function chartPosition(row) {
    const heading = row.querySelector("h3");
    const match = (heading?.textContent || "").trim().match(/^(\d+)\./);
    return match ? Number(match[1]) : null;
  }

  function extractId(href) {
    const match = (href || "").match(TITLE_RE);
    return match ? match[1] : null;
  }

  function textField(value) {
    if (!value) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value.text === "string") return value.text.trim();
    return "";
  }

  function filmYear(...values) {
    for (const value of values) {
      const year = typeof value === "number" ? value : null;
      if (year >= 1880 && year <= 2100) return year;
    }
    return null;
  }

  function rebuildYearIndex() {
    const meta = {};
    function add(id, title, year) {
      if (!id || !/^tt\d+$/.test(id)) return;
      if (!meta[id]) meta[id] = { titles: [], year: null, poster: "" };
      if (title && !meta[id].titles.includes(title)) meta[id].titles.push(title);
      if (meta[id].year == null && year != null) meta[id].year = year;
    }
    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 40) return;
      if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
      const id = [node.id, node.titleId, node.const, node.url, node["@id"]].map((value) => {
        if (typeof value !== "string") return "";
        const match = value.match(/\b(tt\d+)\b/);
        return match ? match[1] : "";
      }).find(Boolean);
      if (id) {
        const year = filmYear(
          node.releaseYear?.year,
          typeof node.releaseYear === "number" ? node.releaseYear : null,
          node.releaseDate?.year,
          node.year
        );
        add(id, textField(node.titleText), year);
        add(id, textField(node.originalTitleText), null);
        add(id, textField(node.primaryTitle), null);
        add(id, typeof node.name === "string" ? node.name : "", null);
        const image = typeof node.primaryImage === "string" ? node.primaryImage
          : node.primaryImage?.url || (typeof node.image === "string" ? node.image : node.image?.url) || "";
        const poster = posterUrl(image);
        if (poster && !meta[id].poster) meta[id].poster = poster;
      }
      for (const value of Object.values(node)) walk(value, depth + 1);
    }
    const nextData = document.getElementById("__NEXT_DATA__");
    if (nextData?.textContent) { try { walk(JSON.parse(nextData.textContent), 0); } catch {} }
    document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
      try { walk(JSON.parse(script.textContent || "null"), 0); } catch {}
    });
    chartMeta = meta;
    yearIndex = {};
    for (const [id, entry] of Object.entries(meta)) {
      if (entry.year != null) yearIndex[id] = entry.year;
    }
  }

  function isChartRow(el) {
    if (!(el instanceof Element) || !el.classList) return false;
    for (const name of el.classList) {
      if (name === "ipc-metadata-list-summary-item") return true;
      if (name === "cli-parent") return true;
      if (/^ipc-metadata-list-summary-item--/.test(name)) return true;
    }
    return false;
  }

  function closestChartRow(start) {
    let node = start instanceof Element ? start : null;
    while (node && node !== document.body) {
      if (isChartRow(node)) return node;
      node = node.parentElement;
    }
    return start?.closest?.("li") || start?.closest?.("tr") || null;
  }

  function findChartRows() {
    const rows = new Set();
    document.querySelectorAll("li, [class*='ipc-metadata-list-summary-item']").forEach((el) => {
      if (isChartRow(el)) rows.add(el);
    });
    if (rows.size === 0) {
      document.querySelectorAll("h3.ipc-title__text, h3").forEach((h3) => {
        const link = h3.closest("a[href*='/title/tt']") || h3.querySelector("a[href*='/title/tt']");
        if (!link) return;
        const row = closestChartRow(link);
        if (row) rows.add(row);
      });
    }
    return [...rows];
  }

  function titleLinkFrom(row) {
    return (
      row.querySelector("a.ipc-title-link-wrapper[href*='/title/tt']") ||
      row.querySelector("h3.ipc-title__text")?.closest("a[href*='/title/tt']") ||
      row.querySelector("h3 a[href*='/title/tt']") ||
      row.querySelector("a[href*='/title/tt']")
    );
  }

  function titleFrom(row, link) {
    const heading = row.querySelector("h3.ipc-title__text, h3") || link;
    const clone = heading.cloneNode(true);
    clone.querySelectorAll(`.${BTN_CLASS}, .${LB_CLASS}`).forEach((el) => el.remove());
    const raw = (clone.textContent || "").trim();
    return raw.replace(/^\d+\.\s*/, "").replace(/^#\d+\s*/, "").replace(/\s*Seen\s*✓?\s*$/i, "").trim() ||
      extractId(link.getAttribute("href") || link.href) || "Unknown";
  }

  function yearFromDom(row) {
    const metaRoots = row.querySelectorAll(".cli-title-metadata, [class*='cli-title-metadata'], ul.ipc-inline-list");
    for (const root of metaRoots) {
      const items = root.querySelectorAll(":scope > .cli-title-metadata-item, :scope > span, :scope > li, .cli-title-metadata-item");
      for (const el of items) {
        const text = (el.textContent || "").trim();
        if (PURE_YEAR_RE.test(text)) return Number(text);
      }
    }
    const heading = row.querySelector("h3");
    const paren = (heading?.textContent || "").match(/\(((?:19|20)\d{2})\)/);
    if (paren) return Number(paren[1]);
    return null;
  }

  function yearFor(id, row) {
    return yearIndex[id] || yearFromDom(row) || null;
  }

  function collectEntries() {
    rebuildYearIndex();
    const byId = new Map();
    for (const row of findChartRows()) {
      if (row.closest("nav, footer, [data-testid='hero-subnav-bar']")) continue;
      const link = titleLinkFrom(row);
      if (!(link instanceof HTMLAnchorElement)) continue;
      const id = extractId(link.getAttribute("href") || link.href);
      if (!id) continue;
      byId.set(id, { id, row, link, title: titleFrom(row, link), year: yearFor(id, row) });
    }
    if (byId.size === 0) {
      document.querySelectorAll('a.ipc-title-link-wrapper[href*="/title/tt"], h3 a[href*="/title/tt"]').forEach((link) => {
        if (!(link instanceof HTMLAnchorElement)) return;
        const id = extractId(link.getAttribute("href") || link.href);
        if (!id || byId.has(id)) return;
        const row = closestChartRow(link) || link.closest("li") || link.parentElement;
        if (!row) return;
        byId.set(id, { id, row, link, title: titleFrom(row, link), year: yearFor(id, row) });
      });
    }
    const entries = [...byId.values()];
    entries.sort((a, b) => {
      const pos = a.row.compareDocumentPosition(b.row);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return entries.slice(0, 250);
  }

  function isPageEnglish() {
    const path = window.location.pathname;
    return path.startsWith("/chart/top") || path.startsWith("/en/");
  }

  function isPageGerman() {
    return window.location.pathname.startsWith("/de/chart/top");
  }

  function isSeen(id, title, year) {
    if (seenTitles[id]) return true;
    // Cross-match: check if a Letterboxd entry matches this title (English)
    const englishTitle = seenTitles[id]?.titleEnglish || (isPageEnglish() ? title : null);
    if (englishTitle && matchesSeen(seenTitles, englishTitle, year)) return true;
    return false;
  }

  function markSeen(id, title, year) {
    const existing = seenTitles[id];
    const entry = existing ? { ...existing } : { title, titleEnglish: null, year, source: "imdb" };

    // Update title: if page is English, this IS the English title
    entry.title = title;
    entry.year = year;
    if (isPageEnglish()) {
      entry.titleEnglish = title;
    }

    const next = { ...seenTitles, [id]: entry };
    return saveSeen(next).then(() => { seenTitles = next; });
  }

  function unmarkSeen(id) {
    const next = { ...seenTitles };
    delete next[id];
    return saveSeen(next).then(() => { seenTitles = next; });
  }

  /**
   * When visiting the English chart, backfill titleEnglish for all seen entries
   * that don't have it yet.
   */
  function backfillEnglishTitles(entries) {
    if (!isPageEnglish()) return;
    let changed = false;
    const next = { ...seenTitles };
    for (const { id, title, year } of entries) {
      if (!next[id]) continue;
      if (next[id].titleEnglish) continue;
      next[id] = { ...next[id], titleEnglish: title, year: next[id].year || year };
      changed = true;
    }
    if (changed) {
      saveSeen(next);
      seenTitles = next;
    }
  }

  function ensureButton(entry) {
    const { id, row, title, year } = entry;
    const marked = isSeen(id, title, year);
    let btn = row.querySelector(`.${BTN_CLASS}`);

    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = BTN_CLASS;
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const englishTitle = isPageEnglish() ? title : null;
        const crossKey = !seenTitles[id] && englishTitle ? SeenHider.findSeenKey(seenTitles, englishTitle, year) : null;
        if (seenTitles[id]) {
          unmarkSeen(id).then(() => applyState());
        } else if (crossKey) {
          const next = { ...seenTitles };
          delete next[crossKey];
          saveSeen(next).then(() => { seenTitles = next; applyState(); });
        } else {
          markSeen(id, title, year).then(() => applyState());
        }
      }, true);

      const titleLink =
        row.querySelector("a.ipc-title-link-wrapper") ||
        row.querySelector("h3.ipc-title__text, h3")?.closest("a") ||
        entry.link;
      if (titleLink?.parentElement) {
        titleLink.insertAdjacentElement("afterend", btn);
      } else {
        row.prepend(btn);
      }
    }

    btn.textContent = marked ? "Seen \u2713" : "Seen";
    btn.classList.toggle(BTN_SEEN_CLASS, marked);
    btn.title = marked
      ? year ? `Marked seen \xb7 ${year} (click to unmark)` : "Marked seen (click to unmark)"
      : year ? `Hide this film (mark as seen) \xb7 ${year}` : "Hide this film (mark as seen)";
    btn.setAttribute("aria-label", marked ? `Unmark ${title} as seen` : `Mark ${title} as seen`);
  }

  function rankForEntry(entry) {
    const byId = letterboxdRankForId(rankLookup, entry.id);
    if (byId != null) return byId;
    const year = chartMeta[entry.id]?.year ?? entry.year;
    const titles = [...(chartMeta[entry.id]?.titles || []), entry.title];
    for (const title of titles) {
      if (!title) continue;
      const rank = letterboxdRankFor(rankLookup, title, year);
      if (rank != null) return rank;
    }
    return null;
  }

  function ensureLbBadge(entry) {
    const { row } = entry;
    const existing = row.querySelector(`.${LB_CLASS}`);
    const rank = rankForEntry(entry);
    const showAbsent = rank == null && letterboxdRanks.complete && isPageEnglish();
    if (rank == null && !showAbsent) {
      existing?.remove();
      return false;
    }

    const badge = existing || document.createElement("span");
    badge.className = LB_CLASS;
    badge.classList.toggle(`${LB_CLASS}--absent`, rank == null);
    const position = chartPosition(row);
    const imdbBit = position ? ` · IMDb #${position}` : "";
    if (rank == null) {
      badge.textContent = "LB —";
      badge.title = `Not in the Letterboxd Top 500${imdbBit}`;
      badge.setAttribute("aria-label", `Not in the Letterboxd Top 500${imdbBit}`);
    } else {
      badge.textContent = `LB #${rank}`;
      badge.title = `Letterboxd Top 500 #${rank}${imdbBit}`;
      badge.setAttribute("aria-label", `Letterboxd Top 500 number ${rank}${imdbBit}`);
    }

    if (!existing) {
      const btn = row.querySelector(`.${BTN_CLASS}`);
      const titleLink =
        row.querySelector("a.ipc-title-link-wrapper") ||
        row.querySelector("h3.ipc-title__text, h3")?.closest("a") ||
        entry.link;
      if (btn) btn.insertAdjacentElement("beforebegin", badge);
      else if (titleLink?.parentElement) titleLink.insertAdjacentElement("afterend", badge);
      else row.append(badge);
    }
    return true;
  }

  function setImdbNote(text) {
    let el = document.getElementById("seen-hider-imdb-status");
    if (!text) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "seen-hider-imdb-status";
      el.style.cssText = [
        "position:fixed",
        "z-index:2147483647",
        "right:12px",
        "bottom:12px",
        "max-width:280px",
        "padding:8px 10px",
        "border-radius:4px",
        "background:#14181c",
        "color:#fff",
        "font:600 12px/1.3 Arial,Helvetica,sans-serif",
        "box-shadow:0 4px 16px rgba(0,0,0,.35)",
      ].join(";");
      document.documentElement.appendChild(el);
    }
    if (el.textContent !== text) el.textContent = text;
  }

  function applyState() {
    const entries = collectEntries();
    backfillEnglishTitles(entries);
    let visibleRows = 0;
    let badges = 0;

    for (const entry of entries) {
      const { id, row, title, year } = entry;
      row.setAttribute(ROW_ATTR, id);
      if (year != null) row.setAttribute(YEAR_ATTR, String(year));
      else row.removeAttribute(YEAR_ATTR);

      const seenHidden = !ignoreSeen && isSeen(id, title, year);
      const yearHidden = yearFilter != null && !yearMatchesFilter(year, yearFilter);
      if (seenHidden || yearHidden) {
        row.classList.add(HIDDEN_CLASS);
      } else {
        row.classList.remove(HIDDEN_CLASS);
        visibleRows += 1;
      }
      ensureButton(entry);
      if (ensureLbBadge(entry) && !seenHidden && !yearHidden) badges += 1;
    }

    rememberImdbChart(entries);
    rememberGermanTitles(entries);
    rememberStoredGermanTitles();

    const stored = letterboxdRanks.films?.length || 0;
    if (!entries.length || badges > 0) setImdbNote("");
    else if (!stored) setImdbNote("Letterboxd ranks aren’t loaded yet. Open the Top 500 list and stay on page 1.");
    else if (!visibleRows) setImdbNote("Letterboxd ranks are loaded. These rows are hidden by the seen or year filter.");
    else setImdbNote(`Saved ${stored} Letterboxd ranks, but none matched this chart. Use the English IMDb Top 250.`);
  }

  let lastChartSig = "";
  let chartSave = Promise.resolve();
  function posterFromRow(row) {
    const img = row.querySelector(".cli-poster-container img, img.ipc-image, img");
    if (!img) return "";
    const candidates = [
      img.currentSrc,
      img.getAttribute("src"),
      img.getAttribute("data-src"),
      (img.getAttribute("srcset") || "").split(",")[0]?.trim().split(/\s+/)[0],
    ];
    for (const candidate of candidates) {
      const poster = posterUrl(candidate || "");
      if (poster) return poster;
    }
    return "";
  }

  function rememberImdbChart(entries) {
    if (!isPageEnglish()) return;
    const films = [];
    const seenRank = new Set();
    entries.forEach((entry, index) => {
      const rank = chartPosition(entry.row) || index + 1;
      if (!entry.id || rank < 1 || rank > 250 || seenRank.has(rank)) return;
      seenRank.add(rank);
      const poster = posterFromRow(entry.row) || chartMeta[entry.id]?.poster || "";
      films.push({ rank, title: entry.title, year: entry.year, tt: entry.id, poster });
    });
    if (films.length < 100) return;
    const sig = films.map((film) => `${film.rank}:${film.tt}:${film.year}:${film.title}:${film.poster}`).join("|");
    if (sig === lastChartSig) return;
    lastChartSig = sig;
    chartSave = chartSave.then(() => saveImdbChart(films), () => saveImdbChart(films));
  }

  function rememberStoredGermanTitles() {
    if (!isPageEnglish()) return;
    chartSave = chartSave.then(() => fillImdbChartGermanTitles(), () => fillImdbChartGermanTitles());
  }

  let lastGermanSig = "";
  function rememberGermanTitles(entries) {
    if (!isPageGerman()) return;
    const titles = {};
    for (const entry of entries) {
      if (entry.id && entry.title) titles[entry.id] = entry.title;
    }
    const ids = Object.keys(titles);
    if (ids.length < 100) return;
    const sig = ids.sort().map((id) => `${id}:${titles[id]}`).join("|");
    if (sig === lastGermanSig) return;
    lastGermanSig = sig;
    chartSave = chartSave.then(() => saveImdbGermanTitles(titles), () => saveImdbGermanTitles(titles));
  }

  let scheduled = false;
  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; applyState(); });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let changed = false;
    if (changes[SEEN_KEY]) { seenTitles = migrateSeen(changes[SEEN_KEY].newValue); changed = true; }
    if (changes[YEAR_KEY]) { yearFilter = parseYearFilter(changes[YEAR_KEY].newValue); changed = true; }
    if (changes[IGNORE_SEEN_KEY]) { ignoreSeen = changes[IGNORE_SEEN_KEY].newValue === true; changed = true; }
    if (changes[LB_RANKS_KEY]) { setLetterboxdRanks(normalizeRankIndex(changes[LB_RANKS_KEY].newValue)); changed = true; }
    if (changed) applyState();
  });

  load().then(() => {
    applyState();
    const storedRanks = letterboxdRanks.films?.length || 0;
    if (storedRanks < 400 && !ranksAreFresh(letterboxdRanks)) syncLetterboxdRanks().catch(() => {});
    setTimeout(applyState, 500);
    setTimeout(applyState, 1500);
    setTimeout(applyState, 3000);
    const observer = new MutationObserver(scheduleApply);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
})();
