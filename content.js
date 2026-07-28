(() => {
  const STORAGE_KEY = "seenTitles";
  const BTN_CLASS = "imdb-seen-hider-btn";
  const HIDDEN_CLASS = "imdb-seen-hider-hidden";
  const ROW_ATTR = "data-imdb-seen-hider-id";
  const TITLE_RE = /\/title\/(tt\d+)\b/;

  /** @type {Record<string, string>} */
  let seenTitles = {};

  function getSeen() {
    return chrome.storage.local.get(STORAGE_KEY).then((data) => {
      seenTitles = data[STORAGE_KEY] || {};
      return seenTitles;
    });
  }

  function setSeen(next) {
    seenTitles = next;
    return chrome.storage.local.set({ [STORAGE_KEY]: next });
  }

  function extractId(href) {
    const match = (href || "").match(TITLE_RE);
    return match ? match[1] : null;
  }

  /** Climb to the list row that represents one chart entry. */
  function findRow(link) {
    return (
      link.closest("li.ipc-metadata-list-summary-item") ||
      link.closest('[class*="ipc-metadata-list-summary-item"]') ||
      link.closest("li.ipc-metadata-list-item") ||
      link.closest("tr") ||
      link.closest("li") ||
      link.closest('[data-testid="chart-layout-main-column"] li') ||
      link.parentElement
    );
  }

  function titleFrom(row, link) {
    const heading =
      row.querySelector("h3.ipc-title__text, h3") ||
      link.querySelector("h3") ||
      link;
    const raw = (heading.textContent || "").trim();
    return raw.replace(/^\d+\.\s*/, "").replace(/^#\d+\s*/, "").trim() || extractId(link.href) || "Unknown";
  }

  /**
   * Collect unique chart entries keyed by title id.
   * Prefer title links that look like the main chart title (not poster-only).
   */
  function collectEntries() {
    /** @type {Map<string, { id: string, row: Element, link: HTMLAnchorElement, title: string }>} */
    const byId = new Map();

    const links = document.querySelectorAll('a[href*="/title/tt"]');
    for (const link of links) {
      if (!(link instanceof HTMLAnchorElement)) continue;
      const id = extractId(link.getAttribute("href") || link.href);
      if (!id) continue;

      const row = findRow(link);
      if (!row || row === document.body) continue;

      // Skip tiny nav / footer / related widgets when possible
      if (row.closest("nav, footer, [data-testid='hero-subnav-bar']")) continue;

      const title = titleFrom(row, link);
      const existing = byId.get(id);

      // Prefer the link that contains visible title text over poster-only links
      const score =
        (link.textContent || "").trim().length +
        (link.querySelector("h3") ? 1000 : 0) +
        (link.className.includes("ipc-title") ? 500 : 0);

      if (!existing || score > (existing._score || 0)) {
        byId.set(id, { id, row, link, title, _score: score });
      }
    }

    // If the page has hundreds of title links (recommendations), keep the first 250
    // in document order as the chart.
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
    const { id, row, title } = entry;
    if (row.querySelector(`.${BTN_CLASS}`)) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = BTN_CLASS;
    btn.textContent = "Seen";
    btn.title = "Hide this film (mark as seen)";
    btn.setAttribute("aria-label", `Mark ${title} as seen`);
    btn.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        const next = { ...seenTitles, [id]: title };
        setSeen(next).then(() => applyState());
      },
      true
    );

    // Keep the button outside IMDb title <a> wrappers so it stays clickable/visible.
    const titleLink =
      row.querySelector("a.ipc-title-link-wrapper") ||
      row.querySelector("h3.ipc-title__text, h3")?.closest("a") ||
      entry.link;

    const anchorParent = titleLink?.parentElement;
    if (anchorParent) {
      if (getComputedStyle(anchorParent).display === "block") {
        anchorParent.style.display = "flex";
        anchorParent.style.alignItems = "center";
        anchorParent.style.flexWrap = "wrap";
        anchorParent.style.gap = "0.35rem";
      }
      titleLink.insertAdjacentElement("afterend", btn);
      return;
    }

    row.prepend(btn);
  }

  function applyState() {
    const entries = collectEntries();
    for (const entry of entries) {
      const { id, row } = entry;
      row.setAttribute(ROW_ATTR, id);

      if (seenTitles[id]) {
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
    if (area !== "local" || !changes[STORAGE_KEY]) return;
    seenTitles = changes[STORAGE_KEY].newValue || {};
    applyState();
  });

  getSeen().then(() => {
    applyState();
    // Retry a few times while IMDb's React tree hydrates
    setTimeout(applyState, 500);
    setTimeout(applyState, 1500);
    setTimeout(applyState, 3000);

    const observer = new MutationObserver(scheduleApply);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
})();
