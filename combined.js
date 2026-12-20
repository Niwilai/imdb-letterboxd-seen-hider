const {
  SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY, LB_RANKS_KEY, IMDB_CHART_KEY, TITLE_LANG_KEY, LB_OUTSIDE_RANK, LB_NOTABLE_LIMIT,
  loadState, loadImdbChart, loadLetterboxdRanks, combinedByMedian, letterboxdNotableMentions, filterCombinedRows, matchesSeen,
  parseYearFilter, yearMatchesFilter,
  chartMissingPosters, fillImdbChartPosters, posterThumb,
  ranksMissingNotablePosters, fillLetterboxdNotablePosters,
  chartMissingGermanTitles, fillImdbChartGermanTitles,
  loadTitleLang, saveTitleLang, loadBundledLetterboxdGermanTitles,
  imdbTitleUrl, letterboxdFilmUrl,
} = SeenHider;
const MIN_YEAR = 1888;
const MAX_YEAR = 2100;

const summaryEl = document.getElementById("summary");
const emptyEl = document.getElementById("empty");
const tabsEl = document.getElementById("tabs");
const tabCombinedEl = document.getElementById("tab-combined");
const tabNotableEl = document.getElementById("tab-notable");
const filtersEl = document.getElementById("filters");
const yearFilterEl = document.getElementById("year-filter");
const yearsEl = document.getElementById("years");
const customYearForm = document.getElementById("custom-year-form");
const customYearInput = document.getElementById("custom-year");
const yearRangeForm = document.getElementById("year-range-form");
const yearFromInput = document.getElementById("year-from");
const yearToInput = document.getElementById("year-to");
const imdbFilterEl = document.getElementById("imdb-filter");
const tableEl = document.getElementById("table");
const headEl = document.querySelector("#table thead tr");
const rowsEl = document.getElementById("rows");
const boundIds = ["imdb-from", "imdb-to", "lb-from", "lb-to"];
const hideSeenEl = document.getElementById("hide-seen");
const titleEnEl = document.getElementById("title-en");
const titleDeEl = document.getElementById("title-de");
const lbFromEl = document.getElementById("lb-from");
const lbToEl = document.getElementById("lb-to");
let latest = null;
let titleLang = "en";
let activeTab = "combined";

function formatWhen(updatedAt) {
  if (!updatedAt) return "";
  return new Date(updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatMedian(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function readBound(id) {
  const raw = document.getElementById(id).value.trim();
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

function currentBounds() {
  return {
    imdbFrom: readBound("imdb-from"),
    imdbTo: readBound("imdb-to"),
    lbFrom: readBound("lb-from"),
    lbTo: readBound("lb-to"),
  };
}

function boundsActive(bounds) {
  const keys = activeTab === "notable" ? ["lbFrom", "lbTo"] : ["imdbFrom", "imdbTo", "lbFrom", "lbTo"];
  return keys.some((key) => bounds[key] != null && Number.isFinite(bounds[key]));
}

function yearFilterActive() {
  return latest?.yearFilter != null;
}

function listFilterActive(bounds) {
  return boundsActive(bounds) || yearFilterActive();
}

function applyYearFilter(rows) {
  const filter = latest?.yearFilter;
  if (filter == null) return rows;
  return rows.filter((row) => yearMatchesFilter(row.year, filter));
}

function saveYearFilter(year) {
  return chrome.storage.local.set({ [YEAR_KEY]: year });
}

function parseYear(value) {
  const year = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  return year;
}

function isRange(filter) {
  return filter != null && typeof filter === "object";
}

function filterLabel(filter) {
  if (filter == null) return "All";
  if (typeof filter === "number") return String(filter);
  const from = filter.from != null ? filter.from : "…";
  const to = filter.to != null ? filter.to : "…";
  return `${from}–${to}`;
}

function renderYears(selected) {
  yearsEl.replaceChildren();
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "year-btn";
  allBtn.textContent = "All";
  const allActive = selected == null;
  allBtn.setAttribute("aria-pressed", String(allActive));
  if (allActive) allBtn.classList.add("is-active");
  allBtn.addEventListener("click", () => saveYearFilter(null));
  yearsEl.appendChild(allBtn);

  if (selected != null) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "year-btn is-active";
    btn.textContent = filterLabel(selected);
    btn.setAttribute("aria-pressed", "true");
    btn.addEventListener("click", () => saveYearFilter(null));
    yearsEl.appendChild(btn);
  }

  customYearInput.value = typeof selected === "number" ? String(selected) : "";
  yearFromInput.value = isRange(selected) && selected.from != null ? String(selected.from) : "";
  yearToInput.value = isRange(selected) && selected.to != null ? String(selected.to) : "";
}

function emptyYearMessage(notable) {
  const bounds = currentBounds();
  if (yearFilterActive() && !boundsActive(bounds)) return "No films in that year.";
  if (yearFilterActive()) {
    return notable
      ? "No films in that Letterboxd and year range."
      : "No films in that IMDb, Letterboxd, and year range.";
  }
  return notable ? "No films in that Letterboxd range." : "No films in that IMDb and Letterboxd range.";
}

function rowIsSeen(row, seenTitles) {
  if (row.tt && seenTitles[row.tt]) return true;
  if (row.slug && seenTitles[row.slug]) return true;
  return matchesSeen(seenTitles, row.title, row.year);
}

function displayTitle(row) {
  if (titleLang === "de" && row.titleDe) return row.titleDe;
  return row.title;
}

function syncTitleLangButtons() {
  titleEnEl.setAttribute("aria-pressed", titleLang === "en" ? "true" : "false");
  titleDeEl.setAttribute("aria-pressed", titleLang === "de" ? "true" : "false");
}

function syncTabs() {
  tabCombinedEl.setAttribute("aria-selected", activeTab === "combined" ? "true" : "false");
  tabNotableEl.setAttribute("aria-selected", activeTab === "notable" ? "true" : "false");
  imdbFilterEl.hidden = activeTab === "notable";
  const lbMax = activeTab === "notable" ? String(LB_NOTABLE_LIMIT) : "501";
  lbFromEl.max = lbMax;
  lbToEl.max = lbMax;
  lbFromEl.placeholder = "1";
  lbToEl.placeholder = lbMax;
}

function setTableHead(notable) {
  const labels = notable
    ? [
        ["num", "Place"],
        ["cover", "Cover", true],
        ["", "Film"],
        ["num", "Letterboxd"],
      ]
    : [
        ["num", "Place"],
        ["cover", "Cover", true],
        ["", "Film"],
        ["num", "IMDb"],
        ["num", "Letterboxd"],
        ["num", "Median"],
      ];
  headEl.replaceChildren();
  for (const [className, label, hiddenLabel] of labels) {
    const th = document.createElement("th");
    if (className) th.className = className;
    if (hiddenLabel) {
      const span = document.createElement("span");
      span.className = "visually-hidden";
      span.textContent = label;
      th.append(span);
    } else {
      th.textContent = label;
    }
    headEl.append(th);
  }
}

function filmHref(row) {
  return imdbTitleUrl(row.tt) || letterboxdFilmUrl(row.slug) || "https://www.imdb.com/chart/top/";
}

function appendRank(tr, text, href, className, title) {
  const cell = document.createElement("td");
  cell.className = className;
  if (href) {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = text;
    if (title) link.title = title;
    cell.append(link);
  } else {
    cell.textContent = text;
    if (title) cell.title = title;
  }
  tr.append(cell);
}

function appendCover(tr, row) {
  const cover = document.createElement("td");
  cover.className = "cover";
  const poster = posterThumb(row.poster);
  if (poster) {
    const img = document.createElement("img");
    img.src = poster;
    img.alt = "";
    img.width = 40;
    img.height = 60;
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => {
      const missing = document.createElement("span");
      missing.className = "missing";
      missing.setAttribute("aria-hidden", "true");
      img.replaceWith(missing);
    });
    cover.append(img);
  } else {
    const missing = document.createElement("span");
    missing.className = "missing";
    missing.setAttribute("aria-hidden", "true");
    cover.append(missing);
  }
  tr.append(cover);
}

function appendFilm(tr, row) {
  const film = document.createElement("td");
  film.className = "film";
  const link = document.createElement("a");
  link.href = filmHref(row);
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = displayTitle(row);
  film.append(link);
  if (row.year != null) {
    const year = document.createElement("span");
    year.className = "year";
    year.textContent = ` ${row.year}`;
    film.append(year);
  }
  tr.append(film);
}

function showEmpty(message) {
  emptyEl.hidden = false;
  emptyEl.textContent = message;
  tableEl.hidden = true;
  rowsEl.replaceChildren();
}

function renderRows(rows, notable) {
  rowsEl.replaceChildren();
  if (!rows.length) {
    showEmpty(hideSeenEl.checked && !listFilterActive(currentBounds())
      ? "Every film in this list is marked seen."
      : emptyYearMessage(notable));
    return;
  }
  emptyEl.hidden = true;
  tableEl.hidden = false;
  for (const row of rows) {
    const tr = document.createElement("tr");
    const place = document.createElement("td");
    place.className = "num place";
    place.textContent = String(row.place);
    tr.append(place);
    appendCover(tr, row);
    appendFilm(tr, row);
    if (!notable) {
      appendRank(tr, String(row.imdbRank), imdbTitleUrl(row.tt), "num", "Open the IMDb page");
    }
    const lbText = row.lbRank == null ? String(LB_OUTSIDE_RANK) : String(row.lbRank);
    const lbClass = row.lbRank == null ? "num outside" : "num lb";
    const lbHref = row.lbRank == null ? "" : (imdbTitleUrl(row.tt) || letterboxdFilmUrl(row.slug));
    const lbTitle = row.lbRank == null
      ? `Not on the Letterboxd Top 500, counted as #${LB_OUTSIDE_RANK}`
      : (imdbTitleUrl(row.tt) ? "Open the IMDb page" : "Open the Letterboxd page");
    appendRank(tr, lbText, lbHref, lbClass, lbTitle);
    if (!notable) {
      const median = document.createElement("td");
      median.className = "num median";
      median.textContent = formatMedian(row.median);
      tr.append(median);
    }
    rowsEl.append(tr);
  }
}

function renderCombined(chart, ranks, seenTitles) {
  setTableHead(false);
  const films = chart.films;
  const allRows = combinedByMedian(films, ranks);
  const unseenRows = hideSeenEl.checked ? allRows.filter((row) => !rowIsSeen(row, seenTitles)) : allRows;
  const hiddenSeen = allRows.length - unseenRows.length;
  const yearRows = applyYearFilter(unseenRows);
  const bounds = currentBounds();
  const rows = filterCombinedRows(yearRows, bounds);
  const missing = allRows.filter((row) => row.lbRank == null).length;
  const imdbWhen = formatWhen(chart.updatedAt);
  const lbWhen = formatWhen(ranks.updatedAt);
  const bits = [
    listFilterActive(bounds) || hiddenSeen ? `Showing ${rows.length} of ${allRows.length}` : `${allRows.length} films`,
    hiddenSeen ? `${hiddenSeen} seen left out` : "",
    yearFilterActive() ? `year ${filterLabel(latest.yearFilter)}` : "",
    missing ? `${missing} counted as Letterboxd #${LB_OUTSIDE_RANK}` : "all of them are on the Letterboxd Top 500",
  ].filter(Boolean);
  if (imdbWhen) bits.push(`IMDb chart ${imdbWhen}`);
  if (ranks.films.length) bits.push(`Letterboxd ${ranks.films.length} ranks${lbWhen ? ` · ${lbWhen}` : ""}`);
  else bits.push("Letterboxd ranks not loaded, so every film is counted as #501 and this list still follows IMDb");
  summaryEl.textContent = `Median of the IMDb place and the Letterboxd place. A film that is not on the Top 500 counts as #${LB_OUTSIDE_RANK}. Leave a box empty for no limit. ${bits.join(" · ")}.`;
  renderRows(rows, false);
}

function renderNotable(chart, ranks, seenTitles) {
  setTableHead(true);
  if (!ranks.films.length) {
    summaryEl.textContent = "Letterboxd Top 250 films that are not on the IMDb Top 250.";
    showEmpty("Letterboxd ranks are not loaded yet. Open the Letterboxd Top 500 once so this list can be built.");
    return;
  }
  const allRows = letterboxdNotableMentions(chart.films, ranks, latest?.letterboxdTitlesDe);
  const unseenRows = hideSeenEl.checked ? allRows.filter((row) => !rowIsSeen(row, seenTitles)) : allRows;
  const hiddenSeen = allRows.length - unseenRows.length;
  const yearRows = applyYearFilter(unseenRows);
  const bounds = currentBounds();
  const rows = filterCombinedRows(yearRows, { lbFrom: bounds.lbFrom, lbTo: bounds.lbTo });
  const lbWhen = formatWhen(ranks.updatedAt);
  const topCount = ranks.films.filter((film) => film.rank <= LB_NOTABLE_LIMIT).length;
  const bits = [
    listFilterActive(bounds) || hiddenSeen ? `Showing ${rows.length} of ${allRows.length}` : `${allRows.length} films`,
    hiddenSeen ? `${hiddenSeen} seen left out` : "",
    yearFilterActive() ? `year ${filterLabel(latest.yearFilter)}` : "",
    `${topCount} Letterboxd Top ${LB_NOTABLE_LIMIT} ranks loaded`,
  ].filter(Boolean);
  if (lbWhen) bits.push(`Letterboxd ${lbWhen}`);
  summaryEl.textContent = `Letterboxd Top ${LB_NOTABLE_LIMIT} films that are not on the IMDb Top 250. ${bits.join(" · ")}.`;
  if (!allRows.length) {
    showEmpty(`Every loaded Letterboxd Top ${LB_NOTABLE_LIMIT} film is also on the IMDb Top 250.`);
    return;
  }
  if (!rows.length) {
    showEmpty(hiddenSeen && !listFilterActive(bounds)
      ? "Every film in this list is marked seen."
      : emptyYearMessage(true));
    return;
  }
  renderRows(rows, true);
}

function render() {
  const chart = latest?.chart;
  const ranks = latest?.ranks || { updatedAt: 0, films: [] };
  const seenTitles = latest?.seenTitles || {};
  const films = chart?.films || [];
  syncTabs();
  if (!films.length) {
    summaryEl.textContent = "The median of each film’s IMDb Top 250 place and its Letterboxd Top 500 place. With two places, that is their average.";
    tabsEl.hidden = true;
    filtersEl.hidden = true;
    yearFilterEl.hidden = true;
    showEmpty("Open the English IMDb Top 250 once so this page can read those places. Letterboxd places come from the Top 500 list.");
    return;
  }

  tabsEl.hidden = false;
  filtersEl.hidden = false;
  yearFilterEl.hidden = false;
  renderYears(latest.yearFilter);
  if (activeTab === "notable") renderNotable(chart, ranks, seenTitles);
  else renderCombined(chart, ranks, seenTitles);
}

function fillMissingChartData(chart) {
  const jobs = [];
  if (chartMissingPosters(chart)) jobs.push(fillImdbChartPosters());
  if (chartMissingGermanTitles(chart)) jobs.push(fillImdbChartGermanTitles());
  if (!jobs.length) return Promise.resolve();
  if (chartMissingPosters(chart)) summaryEl.textContent = `${summaryEl.textContent} Loading covers…`;
  return Promise.all(jobs).then(() => loadImdbChart()).then((filled) => {
    if (!filled?.films?.length || !latest) return;
    latest.chart = filled;
    render();
  }).catch(() => {
    if (latest) render();
  });
}

function fillMissingNotablePosters() {
  if (!latest || !ranksMissingNotablePosters(latest.ranks, latest.letterboxdTitlesDe)) return Promise.resolve();
  summaryEl.textContent = `${summaryEl.textContent} Loading covers…`;
  return fillLetterboxdNotablePosters().then(() => loadLetterboxdRanks()).then((filled) => {
    if (!latest) return;
    latest.ranks = filled;
    render();
  }).catch(() => {
    if (latest) render();
  });
}

function load() {
  return Promise.all([
    loadImdbChart(),
    loadLetterboxdRanks(),
    loadState(),
    loadTitleLang(),
    loadBundledLetterboxdGermanTitles(),
  ]).then(([chart, ranks, state, lang, letterboxdTitlesDe]) => {
    latest = {
      chart,
      ranks,
      seenTitles: state.seenTitles,
      ignoreSeen: state.ignoreSeen,
      yearFilter: state.yearFilter,
      letterboxdTitlesDe,
    };
    hideSeenEl.checked = !state.ignoreSeen;
    titleLang = lang;
    syncTitleLangButtons();
    render();
    return fillMissingChartData(chart).then(() => fillMissingNotablePosters());
  });
}

function setActiveTab(tab) {
  activeTab = tab === "notable" ? "notable" : "combined";
  if (latest) render();
  else syncTabs();
}

filtersEl.addEventListener("input", () => {
  if (latest) render();
});

hideSeenEl.addEventListener("change", () => {
  chrome.storage.local.set({ [IGNORE_SEEN_KEY]: !hideSeenEl.checked });
  if (latest) {
    latest.ignoreSeen = !hideSeenEl.checked;
    render();
  }
});

document.getElementById("clear-filters").addEventListener("click", () => {
  for (const id of boundIds) document.getElementById(id).value = "";
  if (latest) render();
});

tabCombinedEl.addEventListener("click", () => { setActiveTab("combined"); });
tabNotableEl.addEventListener("click", () => { setActiveTab("notable"); });

function setTitleLang(lang) {
  return saveTitleLang(lang).then((saved) => {
    titleLang = saved;
    syncTitleLangButtons();
    if (latest) render();
  });
}

titleEnEl.addEventListener("click", () => { setTitleLang("en"); });
titleDeEl.addEventListener("click", () => { setTitleLang("de"); });

customYearForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const year = parseYear(customYearInput.value);
  if (year == null) {
    customYearInput.setCustomValidity(`Enter a year between ${MIN_YEAR} and ${MAX_YEAR}`);
    customYearInput.reportValidity();
    return;
  }
  customYearInput.setCustomValidity("");
  saveYearFilter(year);
});

customYearInput.addEventListener("input", () => customYearInput.setCustomValidity(""));

yearRangeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const from = parseYear(yearFromInput.value);
  const to = parseYear(yearToInput.value);
  if (from == null && to == null) {
    yearFromInput.setCustomValidity("Enter at least one year");
    yearFromInput.reportValidity();
    return;
  }
  yearFromInput.setCustomValidity("");
  yearToInput.setCustomValidity("");
  const range = {};
  if (from != null) range.from = from;
  if (to != null) range.to = to;
  saveYearFilter(range);
});

load();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const titleOnly = changes[TITLE_LANG_KEY] && !changes[IMDB_CHART_KEY] && !changes[LB_RANKS_KEY] &&
    !changes[SEEN_KEY] && !changes[IGNORE_SEEN_KEY] && !changes[YEAR_KEY];
  if (titleOnly) {
    titleLang = changes[TITLE_LANG_KEY].newValue === "de" ? "de" : "en";
    syncTitleLangButtons();
    if (latest) render();
    return;
  }
  const yearOnly = changes[YEAR_KEY] && !changes[IMDB_CHART_KEY] && !changes[LB_RANKS_KEY] &&
    !changes[SEEN_KEY] && !changes[IGNORE_SEEN_KEY] && !changes[TITLE_LANG_KEY];
  if (yearOnly) {
    if (latest) latest.yearFilter = parseYearFilter(changes[YEAR_KEY].newValue);
    if (latest) render();
    return;
  }
  if (!changes[IMDB_CHART_KEY] && !changes[LB_RANKS_KEY] && !changes[SEEN_KEY] && !changes[IGNORE_SEEN_KEY] && !changes[YEAR_KEY]) return;
  load();
});
