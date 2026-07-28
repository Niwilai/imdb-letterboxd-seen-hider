(() => {
  const SEEN_KEY = "seenTitles";
  const YEAR_KEY = "yearFilter";
  const IGNORE_SEEN_KEY = "ignoreSeen";
  const BTN_CLASS = "imdb-seen-hider-btn";
  const BTN_SEEN_CLASS = "imdb-seen-hider-btn--marked";
  const HIDDEN_CLASS = "imdb-seen-hider-hidden";
  const ROW_ATTR = "data-imdb-seen-hider-id";
  const YEAR_ATTR = "data-imdb-seen-hider-year";
  const TITLE_RE = /\/title\/(tt\d+)\b/;
  const PURE_YEAR_RE = /^(19|20)\d{2}$/;

  /** @type {Record<string, string>} */
  let seenTitles = {};
  /** @type {number|null} */
  let yearFilter = null;
  /** @type {boolean} */
  let ignoreSeen = false;
  /** @type {Record<string, number>} */
  let yearIndex = {};

  function loadState() {
    return chrome.storage.local.get([SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY]).then((data) => {
      seenTitles = data[SEEN_KEY] || {};
      const raw = data[YEAR_KEY];
      yearFilter = typeof raw === "number" ? raw : null;
      ignoreSeen = data[IGNORE_SEEN_KEY] === true;
    });
  }

  function setSeen(next) {
    seenTitles = next;
    return chrome.storage.local.set({ [SEEN_KEY]: next });
  }

  function extractId(href) {
    const match = (href || "").match(TITLE_RE);
    return match ? match[1] : null;
  }

  /** Pull ttId -> year from embedded Next.js / JSON-LD payloads when present. */
  function rebuildYearIndex() {
    /** @type {Record<string, number>} */
    const map = {};

    function consider(id, year) {
      if (!id || !/^tt\d+$/.test(id)) return;
      if (typeof year !== "number" || year < 1880 || year > 2100) return;
      map[id] = year;
    }

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 40) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
        return;
      }

      const id =
        (typeof node.id === "string" && node.id) ||
        (typeof node.titleId === "string" && node.titleId) ||
        (typeof node.const === "string" && node.const) ||
        null;

      let year = null;
      if (typeof node.year === "number") year = node.year;
      else if (typeof node.releaseYear === "number") year = node.releaseYear;
      else if (node.releaseYear && typeof node.releaseYear.year === "number") {
        year = node.releaseYear.year;
      } else if (node.releaseDate && typeof node.releaseDate.year === "number") {
        year = node.releaseDate.year;
      }

      if (id) consider(id, year);

      for (const value of Object.values(node)) walk(value, depth + 1);
    }

    const nextData = document.getElementById("__NEXT_DATA__");
    if (nextData?.textContent) {
      try {
        walk(JSON.parse(nextData.textContent), 0);
      } catch {
        /* ignore */
      }
    }

    document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => {
      try {
        walk(JSON.parse(script.textContent || "null"), 0);
      } catch {
        /* ignore */
      }
    });

    yearIndex = map;
  }

  /** True for the chart row itself, not BEM children like …__c / …__p. */
  function isChartRow(el) {
    if (!(el instanceof Element) || !el.classList) return false;
    for (const name of el.classList) {
      if (name === "ipc-metadata-list-summary-item") return true;
      if (name === "cli-parent") return true;
      // Modifier classes only, never element suffixes (__c, __p, …)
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

    // Fallback: climb from title headings to the real row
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
    const raw = (heading.textContent || "").trim();
    return (
      raw.replace(/^\d+\.\s*/, "").replace(/^#\d+\s*/, "").trim() ||
      extractId(link.getAttribute("href") || link.href) ||
      "Unknown"
    );
  }

  /**
   * Year lives in the metadata line under the title, typically:
   *   .cli-title-metadata > .cli-title-metadata-item  (first item = year)
   * German / newer layouts may use lists or differently named wrappers.
   */
  function yearFromDom(row) {
    const metaRoots = row.querySelectorAll(
      ".cli-title-metadata, [class*='cli-title-metadata'], ul.ipc-inline-list"
    );

    for (const root of metaRoots) {
      // Prefer direct metadata children / items first
      const items = root.querySelectorAll(
        ":scope > .cli-title-metadata-item, :scope > span, :scope > li, .cli-title-metadata-item"
      );
      for (const el of items) {
        const text = (el.textContent || "").trim();
        if (PURE_YEAR_RE.test(text)) return Number(text);
      }
    }

    // Any element in the row whose entire text is a year (avoid long containers)
    for (const el of row.querySelectorAll("span, li, time")) {
      const text = (el.textContent || "").trim();
      if (PURE_YEAR_RE.test(text)) return Number(text);
    }

    // Title like "Name (2025)"
    const heading = row.querySelector("h3");
    const paren = (heading?.textContent || "").match(/\(((?:19|20)\d{2})\)/);
    if (paren) return Number(paren[1]);

    return null;
  }

  function yearFor(id, row) {
    if (yearIndex[id]) return yearIndex[id];
    return yearFromDom(row);
  }

  function collectEntries() {
    rebuildYearIndex();

    /** @type {Map<string, { id: string, row: Element, link: HTMLAnchorElement, title: string, year: number|null }>} */
    const byId = new Map();

    for (const row of findChartRows()) {
      if (row.closest("nav, footer, [data-testid='hero-subnav-bar']")) continue;
      const link = titleLinkFrom(row);
      if (!(link instanceof HTMLAnchorElement)) continue;
      const id = extractId(link.getAttribute("href") || link.href);
      if (!id) continue;

      byId.set(id, {
        id,
        row,
        link,
        title: titleFrom(row, link),
        year: yearFor(id, row),
      });
    }

    // If row selectors missed, fall back to title links
    if (byId.size === 0) {
      document.querySelectorAll('a.ipc-title-link-wrapper[href*="/title/tt"], h3 a[href*="/title/tt"]').forEach((link) => {
        if (!(link instanceof HTMLAnchorElement)) return;
        const id = extractId(link.getAttribute("href") || link.href);
        if (!id || byId.has(id)) return;
        const row =
          closestChartRow(link) ||
          link.closest("li") ||
          link.parentElement;
        if (!row) return;
        byId.set(id, {
          id,
          row,
          link,
          title: titleFrom(row, link),
          year: yearFor(id, row),
        });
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

  function ensureButton(entry) {
    const { id, row, title, year } = entry;
    const marked = Boolean(seenTitles[id]);
    let btn = row.querySelector(`.${BTN_CLASS}`);

    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = BTN_CLASS;
      btn.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          const next = { ...seenTitles };
          if (next[id]) delete next[id];
          else next[id] = title;
          setSeen(next).then(() => applyState());
        },
        true
      );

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

    btn.textContent = marked ? "Seen ✓" : "Seen";
    btn.classList.toggle(BTN_SEEN_CLASS, marked);
    btn.title = marked
      ? year
        ? `Marked seen · ${year} (click to unmark)`
        : "Marked seen (click to unmark)"
      : year
        ? `Hide this film (mark as seen) · ${year}`
        : "Hide this film (mark as seen)";
    btn.setAttribute("aria-label", marked ? `Unmark ${title} as seen` : `Mark ${title} as seen`);
  }

  function applyState() {
    const entries = collectEntries();
    for (const entry of entries) {
      const { id, row, year } = entry;
      row.setAttribute(ROW_ATTR, id);
      if (year != null) row.setAttribute(YEAR_ATTR, String(year));
      else row.removeAttribute(YEAR_ATTR);

      // Seen hiding is skipped while the temporary "show seen" switch is on.
      if (!ignoreSeen && seenTitles[id]) {
        row.classList.add(HIDDEN_CLASS);
        continue;
      }

      // Year filter applies to whatever is currently visible (all films when ignoreSeen).
      if (yearFilter != null && year !== yearFilter) {
        row.classList.add(HIDDEN_CLASS);
        continue;
      }

      row.classList.remove(HIDDEN_CLASS);
      ensureButton(entry);
    }
  }

  let scheduled = false;
  function scheduleApply() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      applyState();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let changed = false;
    if (changes[SEEN_KEY]) {
      seenTitles = changes[SEEN_KEY].newValue || {};
      changed = true;
    }
    if (changes[YEAR_KEY]) {
      const raw = changes[YEAR_KEY].newValue;
      yearFilter = typeof raw === "number" ? raw : null;
      changed = true;
    }
    if (changes[IGNORE_SEEN_KEY]) {
      ignoreSeen = changes[IGNORE_SEEN_KEY].newValue === true;
      changed = true;
    }
    if (changed) applyState();
  });

  loadState().then(() => {
    applyState();
    setTimeout(applyState, 500);
    setTimeout(applyState, 1500);
    setTimeout(applyState, 3000);

    const observer = new MutationObserver(scheduleApply);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
})();
