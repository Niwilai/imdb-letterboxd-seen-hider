(() => {
  const {
    SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY,
    loadState, saveSeen, migrateSeen, matchesSeen, parseYearFilter, yearMatchesFilter,
    isDefaultTop500Path, parseLetterboxdListDocument, top500PagesFromDocument, inferRankPageSize,
    filmEntriesInDocument, revealTemplateFilms, filmsFromListHtml,
    isBlockedListHtml, commitLetterboxdRanks, loadLetterboxdRanks, imdbLinksFromFilmHtml,
    rankExport, loadBundledLetterboxdGermanTitles, letterboxdTt, imdbTitleUrl, LB_RANKS_KEY, normalizeRankIndex,
  } = SeenHider;

  const BTN_CLASS = "imdb-seen-hider-btn";
  const BTN_SEEN_CLASS = "imdb-seen-hider-btn--marked";
  const HIDDEN_CLASS = "imdb-seen-hider-hidden";
  const ROW_ATTR = "data-seen-hider-slug";
  const YEAR_ATTR = "data-seen-hider-year";

  let seenTitles = {};
  let yearFilter = null;
  let ignoreSeen = false;
  let rankBySlug = new Map();
  let letterboxdIds = { ttBySlug: {} };
  const IMDB_LINK_CLASS = "imdb-seen-hider-imdb";

  function setRankFilms(index) {
    rankBySlug = new Map(normalizeRankIndex(index).films.filter((film) => film.slug).map((film) => [film.slug, film]));
  }

  function load() {
    return Promise.all([loadState(), loadBundledLetterboxdGermanTitles()]).then(([state, titles]) => {
      seenTitles = state.seenTitles;
      yearFilter = state.yearFilter;
      ignoreSeen = state.ignoreSeen;
      setRankFilms(state.letterboxdRanks);
      letterboxdIds = titles || { ttBySlug: {} };
    });
  }

  function ensureImdbLink(entry) {
    const { slug, row, title } = entry;
    const film = rankBySlug.get(slug) || { slug };
    const href = imdbTitleUrl(letterboxdTt(film, letterboxdIds));
    let link = row.querySelector(`.${IMDB_LINK_CLASS}`);
    if (!href) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement("a");
      link.className = IMDB_LINK_CLASS;
      link.target = "_blank";
      link.rel = "noopener";
      const btn = row.querySelector(`.${BTN_CLASS}`);
      if (btn) btn.insertAdjacentElement("beforebegin", link);
      else {
        const titleCell = row.querySelector("h3, .headline-2, .col-title, .prettify");
        if (titleCell) titleCell.insertAdjacentElement("afterend", link);
        else row.appendChild(link);
      }
    }
    link.href = href;
    link.textContent = "IMDb";
    link.title = `Open ${title} on IMDb`;
    link.setAttribute("aria-label", `Open ${title} on IMDb`);
  }

  function collectEntries() {
    return filmEntriesInDocument(document).slice(0, 500).map((film) => ({
      slug: film.slug,
      title: film.title,
      year: film.year,
      row: film.row,
      anchor: film.row.querySelector?.("[data-item-slug], a[href*='/film/']") || film.row,
    }));
  }

  function isSeen(slug, title, year) {
    // Direct Letterboxd mark
    if (seenTitles[slug]) return true;
    // Cross-match against IMDb marks via English title
    return matchesSeen(seenTitles, title, year);
  }

  function markSeen(slug, title, year) {
    const next = { ...seenTitles, [slug]: { title, titleEnglish: null, year, source: "letterboxd" } };
    return saveSeen(next).then(() => { seenTitles = next; });
  }

  function unmarkSeen(slug) {
    const next = { ...seenTitles };
    delete next[slug];
    return saveSeen(next).then(() => { seenTitles = next; });
  }

  function ensureButton(entry) {
    const { slug, row, title, year } = entry;
    const marked = isSeen(slug, title, year);
    const crossKey = !seenTitles[slug] ? SeenHider.findSeenKey(seenTitles, title, year) : null;
    let btn = row.querySelector(`.${BTN_CLASS}`);

    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = BTN_CLASS;
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const directKey = seenTitles[slug] ? slug : SeenHider.findSeenKey(seenTitles, title, year);
        if (directKey) {
          const next = { ...seenTitles };
          delete next[directKey];
          saveSeen(next).then(() => { seenTitles = next; applyState(); });
        } else {
          markSeen(slug, title, year).then(() => applyState());
        }
      }, true);

      const titleLink = row.querySelector('a[href*="/film/"]') || entry.anchor;
      const titleCell = row.querySelector("h3, .headline-2, .col-title, .prettify");
      if (titleCell) {
        titleCell.insertAdjacentElement("afterend", btn);
      } else if (titleLink?.parentElement) {
        titleLink.insertAdjacentElement("afterend", btn);
      } else {
        row.appendChild(btn);
      }
    }

    btn.textContent = marked ? "Seen \u2713" : "Seen";
    btn.classList.toggle(BTN_SEEN_CLASS, marked);
    btn.title = marked
      ? year ? `Marked seen \xb7 ${year} (click to unmark)` : "Marked seen (click to unmark)"
      : year ? `Hide this film (mark as seen) \xb7 ${year}` : "Hide this film (mark as seen)";
    btn.setAttribute("aria-label", marked ? `Unmark ${title} as seen` : `Mark ${title} as seen`);
  }

  function applyState() {
    const entries = collectEntries();
    for (const entry of entries) {
      const { slug, row, title, year } = entry;
      row.setAttribute(ROW_ATTR, slug);
      if (year != null) row.setAttribute(YEAR_ATTR, String(year));
      else row.removeAttribute(YEAR_ATTR);

      if (!ignoreSeen && isSeen(slug, title, year)) {
        row.classList.add(HIDDEN_CLASS);
        continue;
      }

      if (yearFilter != null && !yearMatchesFilter(year, yearFilter)) {
        row.classList.add(HIDDEN_CLASS);
        continue;
      }

      row.classList.remove(HIDDEN_CLASS);
      ensureButton(entry);
      ensureImdbLink(entry);
    }
  }

  let scheduled = false;
  let rankFailed = false;
  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      try { applyState(); } catch { /* a button failure must not stop rank loading */ }
      if (rankFailed && !rankLoadPromise && isDefaultTop500Path(location.pathname)) {
        let count = 0;
        try { count = filmEntriesInDocument(document).length; } catch { count = 0; }
        if (count >= 20) {
          rankFailed = false;
          scheduleRankLoad();
        }
      }
    });
  }

  let rankLoadTimer = null;
  let rankLoadPromise = null;
  let rankLoadedFor = "";

  function setRankStatus(text) {
    let el = document.getElementById("seen-hider-lb-status");
    if (!text) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "seen-hider-lb-status";
      document.documentElement.appendChild(el);
    }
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
    el.textContent = text;
  }

  function rankedFromDocument(doc, page, pageSize, html) {
    const size = pageSize > 0 ? pageSize : 100;
    const parsed = doc ? parseLetterboxdListDocument(doc, page, size) : [];
    const loose = doc ? filmEntriesInDocument(doc).slice(0, size).map((film, index) => ({
      rank: (page - 1) * size + index + 1,
      title: film.title,
      year: film.year,
      slug: film.slug,
    })) : [];
    let best = loose.length > parsed.length ? loose : parsed;
    if (best.length < 10 && html) {
      const raw = filmsFromListHtml(html, page, size);
      if (raw.length > best.length) best = raw;
    }
    return best;
  }

  function fetchHtml(url) {
    const timeout = new Promise((resolve) => {
      setTimeout(() => resolve({ html: "", reason: "network" }), 15000);
    });
    const request = fetch(url, { credentials: "include", redirect: "follow", cache: "no-cache" }).then((response) => {
      if (!response.ok) return { html: "", reason: "http" };
      return response.text().then((text) => {
        if (!text) return { html: "", reason: "empty" };
        if (isBlockedListHtml(text)) return { html: "", reason: "blocked" };
        return { html: text, reason: "" };
      });
    }).catch(() => ({ html: "", reason: "network" }));
    return Promise.race([request, timeout]);
  }

  function documentFromFrame(url) {
    return new Promise((resolve) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
      let settled = false;
      const timer = setTimeout(() => finish(null), 12000);
      function finish(doc) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        iframe.remove();
        resolve(doc);
      }
      iframe.addEventListener("load", () => {
        const started = Date.now();
        function tick() {
          let doc = null;
          try { doc = iframe.contentDocument; } catch { finish(null); return; }
          const count = doc ? filmEntriesInDocument(doc).length : 0;
          if (count > 0 || Date.now() - started > 7000) finish(count > 0 ? doc : null);
          else setTimeout(tick, 400);
        }
        tick();
      });
      iframe.src = url;
      document.documentElement.appendChild(iframe);
    });
  }

  function pathnameOf(url) {
    try { return new URL(url, location.origin).pathname; } catch { return ""; }
  }

  function sameListPath(url) {
    const path = pathnameOf(url);
    const current = location.pathname.endsWith("/") ? location.pathname : `${location.pathname}/`;
    const other = path.endsWith("/") ? path : `${path}/`;
    return other === current;
  }

  function withPageNumber(url, page) {
    const parsed = new URL(url, location.origin);
    const base = parsed.pathname.replace(/\/page\/\d+\/?$/, "/");
    parsed.pathname = page <= 1 ? base : base.replace(/\/?$/, `/page/${page}/`);
    parsed.hostname = location.hostname;
    parsed.search = "";
    parsed.hash = "";
    return parsed.href;
  }

  function alternateViewUrl(url) {
    const parsed = new URL(url, location.origin);
    if (parsed.pathname.includes("/detail")) {
      parsed.pathname = parsed.pathname.replace("/detail", "") || "/";
    } else {
      parsed.pathname = parsed.pathname.replace(
        /\/letterboxds-top-500-films\/?/,
        "/letterboxds-top-500-films/detail/"
      );
    }
    parsed.hostname = location.hostname;
    parsed.search = "";
    parsed.hash = "";
    return parsed.href;
  }

  function pagesFrom(url) {
    const pages = [];
    for (let page = 1; page <= 5; page++) pages.push({ page, url: withPageNumber(url, page) });
    return pages;
  }

  function rankedCount(doc, page, html) {
    try { return rankedFromDocument(doc, page, 100, html).length; } catch { return 0; }
  }

  async function documentForPage(page) {
    const url = withPageNumber(page.url, page.page);
    const live = sameListPath(url) ? document : null;
    const fetched = await fetchHtml(url);
    const parsed = fetched.html
      ? revealTemplateFilms(new DOMParser().parseFromString(fetched.html, "text/html"))
      : null;
    const fetchedCount = parsed ? rankedCount(parsed, page.page, fetched.html) : 0;
    const liveCount = live ? rankedCount(live, page.page, "") : 0;
    if (fetchedCount >= liveCount && fetchedCount > 0) return { doc: parsed, html: fetched.html, reason: "" };
    if (liveCount > 0) return { doc: live, html: "", reason: "" };
    if (!sameListPath(url)) {
      const framed = await documentFromFrame(url);
      if (framed && rankedCount(framed, page.page, "") > 0) return { doc: framed, html: "", reason: "" };
    }
    return { doc: null, html: fetched.html, reason: fetched.reason || "unrecognized" };
  }

  function pause(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function linkImdbIds(films) {
    const queue = films.filter((film) => film.slug && !film.tt && !film.ttMiss);
    const total = queue.length;
    if (!total) return films.filter((film) => film.tt).length;
    let finished = 0;
    let linked = films.filter((film) => film.tt).length;
    let foundAny = false;
    let failureStreak = 0;
    const missed = [];

    async function worker() {
      while (failureStreak < 8) {
        const film = queue.shift();
        if (!film) return;
        const fetched = await fetchHtml(`${location.origin}/film/${encodeURIComponent(film.slug)}/`);
        const links = imdbLinksFromFilmHtml(fetched.html);
        finished += 1;
        if (!links) {
          failureStreak += 1;
        } else {
          failureStreak = 0;
          if (links.originalTitle && links.originalTitle !== film.title) film.originalTitle = links.originalTitle;
          if (links.tt) {
            film.tt = links.tt;
            film.ttMiss = false;
            linked += 1;
            foundAny = true;
          } else {
            missed.push(film);
          }
        }
        if (finished % 20 === 0 || finished === total) {
          setRankStatus(`Linking IMDb ids ${finished} of ${total}…`);
          await commitLetterboxdRanks(films, films.length >= 500);
        }
        await pause(80);
      }
    }

    setRankStatus(`Linking IMDb ids 0 of ${total}…`);
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (foundAny) {
      for (const film of missed) film.ttMiss = true;
      await commitLetterboxdRanks(films, films.length >= 500);
    }
    return linked;
  }

  function withStoredIds(films, stored) {
    const prev = new Map((stored?.films || []).filter((film) => film.slug).map((film) => [film.slug, film]));
    for (const film of films) {
      const old = prev.get(film.slug);
      if (!old) continue;
      if (old.tt) film.tt = old.tt;
      if (old.originalTitle) film.originalTitle = old.originalTitle;
      if (old.ttMiss) film.ttMiss = true;
    }
    return films;
  }

  function downloadRankFile(index) {
    const exported = rankExport(index);
    if (!exported.films.length) return false;
    const payload = {
      kind: "letterboxd-ranks",
      updatedAt: exported.updatedAt,
      films: exported.films,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const filename = "letterboxd-ranks.json";
    const release = () => setTimeout(() => URL.revokeObjectURL(url), 30000);
    if (chrome.downloads?.download) {
      chrome.downloads.download({
        url,
        filename,
        conflictAction: "overwrite",
        saveAs: false,
      }, () => {
        if (chrome.runtime.lastError) downloadWithLink(url, filename);
        release();
      });
      return true;
    }
    downloadWithLink(url, filename);
    release();
    return true;
  }

  function downloadWithLink(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.documentElement.append(a);
    a.click();
    a.remove();
  }

  function failureStatus(reason) {
    if (reason === "blocked") return "Letterboxd blocked the list request. Reload this tab.";
    if (reason === "unrecognized") return "Opened the list, but the films aren't in a form this extension can read.";
    return "Couldn't read the Letterboxd list. Reload this tab.";
  }

  async function loadAllRankPages() {
    if (!isDefaultTop500Path(location.pathname)) return;
    if (!chrome.runtime?.id) {
      rankLoadedFor = "";
      setRankStatus("Reload this tab so the Letterboxd ranks can load.");
      return;
    }
    const path = location.pathname;
    rankLoadedFor = path;
    rankFailed = false;
    setRankStatus("Reading the Letterboxd list…");
    if (!isDefaultTop500Path(location.pathname)) return;

    let pending = top500PagesFromDocument(document, location.href);
    const seen = new Set();
    const combined = [];
    let pageSize = null;
    let triedAlt = false;
    let lastReason = "";

    while (pending.length && combined.length < 500) {
      const page = pending.shift();
      setRankStatus(combined.length
        ? `Reading Letterboxd page ${page.page}…`
        : "Reading the Letterboxd list…");
      const loaded = await documentForPage(page);
      const sizeGuess = pageSize || 100;
      const films = loaded.doc ? rankedFromDocument(loaded.doc, page.page, sizeGuess, loaded.html) : [];
      const tooSmall = combined.length === 0 && films.length > 0 && films.length < 20;
      if (!films.length || tooSmall) {
        if (!films.length) lastReason = loaded.reason || "unrecognized";
        if (!combined.length && !triedAlt) {
          triedAlt = true;
          const alt = alternateViewUrl(page.url);
          if (alt !== withPageNumber(page.url, 1)) {
            pending = pagesFrom(alt);
            continue;
          }
        }
        if (!films.length) break;
      }
      if (pageSize == null && films.length >= 20) pageSize = inferRankPageSize(films.length);
      let added = 0;
      for (const film of films) {
        if (!film.slug || seen.has(film.slug)) continue;
        seen.add(film.slug);
        combined.push(film);
        added += 1;
      }
      await commitLetterboxdRanks(combined, combined.length >= 500);
      const size = pageSize || 100;
      if (added === 0 || films.length < size) break;
      if (!pending.length && page.page < 12) {
        pending.push({ page: page.page + 1, url: withPageNumber(page.url, page.page + 1) });
      }
    }

    const stored = await loadLetterboxdRanks();
    let films = combined;
    if (stored.films.length > films.length) films = stored.films.map((film) => ({ ...film }));
    else films = withStoredIds(films, stored);

    if (!films.length) {
      rankLoadedFor = "";
      rankFailed = true;
      setRankStatus(failureStatus(lastReason));
      return;
    }

    const linked = await linkImdbIds(films);
    const saved = await commitLetterboxdRanks(films, films.length >= 500);
    const wroteFile = downloadRankFile(saved);
    rankFailed = false;
    const fileNote = wroteFile ? " Updated letterboxd-ranks.json." : "";
    if (films.length >= 500) {
      setRankStatus((linked
        ? `Letterboxd Top 500 ranks loaded, with ${linked} IMDb links.`
        : "Letterboxd Top 500 ranks loaded.") + fileNote);
      setTimeout(() => setRankStatus(""), 8000);
    } else {
      setRankStatus(`Loaded ${films.length} of 500 Letterboxd ranks${linked ? `, ${linked} linked to IMDb` : ""}.${fileNote}`);
    }
  }

  function scheduleRankLoad() {
    if (!isDefaultTop500Path(location.pathname)) return;
    if (rankLoadedFor === location.pathname || rankLoadPromise) return;
    clearTimeout(rankLoadTimer);
    rankLoadTimer = setTimeout(() => {
      if (rankLoadPromise || rankLoadedFor === location.pathname) return;
      rankLoadPromise = loadAllRankPages().catch(() => {
        rankLoadedFor = "";
        rankFailed = true;
        setRankStatus("Couldn't read the Letterboxd list. Reload this tab.");
      }).finally(() => { rankLoadPromise = null; });
    }, 400);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let changed = false;
    if (changes[SEEN_KEY]) { seenTitles = migrateSeen(changes[SEEN_KEY].newValue); changed = true; }
    if (changes[YEAR_KEY]) { yearFilter = parseYearFilter(changes[YEAR_KEY].newValue); changed = true; }
    if (changes[IGNORE_SEEN_KEY]) { ignoreSeen = changes[IGNORE_SEEN_KEY].newValue === true; changed = true; }
    if (changes[LB_RANKS_KEY]) { setRankFilms(changes[LB_RANKS_KEY].newValue); changed = true; }
    if (changed) applyState();
  });

  if (isDefaultTop500Path(location.pathname)) setRankStatus("Reading the Letterboxd list…");

  load().then(() => {
    try { applyState(); } catch { /* keep going so rank loading still starts */ }
    if (isDefaultTop500Path(location.pathname)) scheduleRankLoad();
    setTimeout(applyState, 500);
    setTimeout(applyState, 1500);
    setTimeout(applyState, 3000);
    const observer = new MutationObserver((mutations) => {
      const ownNote = mutations.every((mutation) => {
        const node = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
        return !!(node?.id === "seen-hider-lb-status" || node?.closest?.("#seen-hider-lb-status"));
      });
      if (!ownNote) scheduleApply();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
})();
