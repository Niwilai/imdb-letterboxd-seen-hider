(() => {
  const {
    SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY,
    loadState, saveSeen, migrateSeen, matchesSeen, parseYearFilter, yearMatchesFilter,
  } = SeenHider;

  const BTN_CLASS = "imdb-seen-hider-btn";
  const BTN_SEEN_CLASS = "imdb-seen-hider-btn--marked";
  const HIDDEN_CLASS = "imdb-seen-hider-hidden";
  const ROW_ATTR = "data-seen-hider-slug";
  const YEAR_ATTR = "data-seen-hider-year";
  const FILM_RE = /\/film\/([^/]+)\/?/;

  let seenTitles = {};
  let yearFilter = null;
  let ignoreSeen = false;

  function load() {
    return loadState().then((state) => {
      seenTitles = state.seenTitles;
      yearFilter = state.yearFilter;
      ignoreSeen = state.ignoreSeen;
    });
  }

  function slugFrom(href) {
    const m = (href || "").match(FILM_RE);
    return m ? m[1] : null;
  }

  function parseTitleYear(raw) {
    const text = (raw || "").trim();
    const m = text.match(/^(.+?)\s*\((\d{4})\)\s*$/);
    if (m) return { title: m[1].trim(), year: Number(m[2]) };
    return { title: text, year: null };
  }

  function findListRow(el) {
    if (!el) return null;
    // Detail/list view: wrapper with class "listitem"
    const listitem = el.closest(".listitem, .js-listitem");
    if (listitem) return listitem;
    // Table view
    const tr = el.closest("tr");
    if (tr?.querySelector('a[href*="/film/"]')) return tr;
    // Poster/grid view
    const poster = el.closest("li.poster-container") ||
      el.closest("li.film-poster-container") ||
      el.closest("li[class*='poster']") ||
      el.closest("li");
    if (poster) return poster;
    return el.closest(".poster-container") || el;
  }

  function collectEntries() {
    const bySlug = new Map();

    // New React markup: data-item-slug
    document.querySelectorAll("[data-item-slug], [data-film-slug]").forEach((el) => {
      const slug = el.getAttribute("data-item-slug") || el.getAttribute("data-film-slug") ||
        slugFrom(el.getAttribute("data-item-link") || el.getAttribute("data-target-link") || "");
      if (!slug || bySlug.has(slug)) return;

      const row = findListRow(el);
      if (!row || row.closest("header, footer, nav")) return;

      const nameAttr = el.getAttribute("data-item-name");
      let title, year;
      if (nameAttr) {
        ({ title, year } = parseTitleYear(nameAttr));
      } else {
        const img = el.querySelector("img[alt]") || row.querySelector("img[alt]");
        ({ title, year } = parseTitleYear(img?.getAttribute("alt") || slug));
      }

      bySlug.set(slug, { slug, title: title || slug, year, row, anchor: el });
    });

    // Detail view: table rows or list items with /film/ links
    document.querySelectorAll('a[href*="/film/"]').forEach((link) => {
      if (!(link instanceof HTMLAnchorElement)) return;
      const slug = slugFrom(link.getAttribute("href") || link.href);
      if (!slug || bySlug.has(slug)) return;

      const row = findListRow(link);
      if (!row || row.closest("header, footer, nav")) return;

      // Try heading or link text
      const heading = row.querySelector("h3, .headline-2, .prettify");
      const raw = heading?.textContent?.trim() || link.textContent?.trim() || "";
      const img = row.querySelector("img[alt]");
      const { title, year } = parseTitleYear(raw || img?.getAttribute("alt") || slug);

      bySlug.set(slug, { slug, title: title || slug, year, row, anchor: link });
    });

    const entries = [...bySlug.values()];
    entries.sort((a, b) => {
      const pos = a.row.compareDocumentPosition(b.row);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return entries.slice(0, 500);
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
    }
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
    if (changed) applyState();
  });

  load().then(() => {
    applyState();
    setTimeout(applyState, 500);
    setTimeout(applyState, 1500);
    setTimeout(applyState, 3000);
    const observer = new MutationObserver(scheduleApply);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
})();
