const {
  SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY, LB_RANKS_KEY,
  loadState, saveSeen, migrateSeen, parseYearFilter, normalizeRankIndex, syncLetterboxdRanks,
  rankExport, chartExport, parseImportedJson, replaceLetterboxdRanks, loadImdbChart, saveImdbChart,
  updateMovieLists,
} = SeenHider;
const MIN_YEAR = 1888;
const MAX_YEAR = 2100;

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const exportBtn = document.getElementById("export");
const yearsEl = document.getElementById("years");
const customYearForm = document.getElementById("custom-year-form");
const customYearInput = document.getElementById("custom-year");
const yearRangeForm = document.getElementById("year-range-form");
const yearFromInput = document.getElementById("year-from");
const yearToInput = document.getElementById("year-to");
const ignoreSeenBtn = document.getElementById("ignore-seen");
const filterHint = document.getElementById("filter-hint");
const lbStatus = document.getElementById("lb-status");
const listStatus = document.getElementById("list-status");
const listUpdate = document.getElementById("list-update");
const lbRefresh = document.getElementById("lb-refresh");
let seenCount = 0;
let rankCount = 0;
let chartCount = 0;

function syncExport() {
  exportBtn.disabled = seenCount === 0 && rankCount === 0 && chartCount === 0;
}

function saveYearFilter(year) {
  return chrome.storage.local.set({ [YEAR_KEY]: year });
}

function saveIgnoreSeen(val) {
  return chrome.storage.local.set({ [IGNORE_SEEN_KEY]: val });
}

function parseYear(value) {
  const year = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  return year;
}

function renderIgnoreSeen(val) {
  ignoreSeenBtn.setAttribute("aria-pressed", String(val));
  ignoreSeenBtn.classList.toggle("is-active", val);
  ignoreSeenBtn.textContent = val
    ? "Showing seen films (temporary)"
    : "Temporarily show seen films";
  filterHint.textContent = val
    ? "Seen marks are kept. Year filter applies to all films."
    : "Hides seen films, then filters what's left by year.";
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
  allBtn.addEventListener("click", () => saveYearFilter(null).then(() => renderYears(null)));
  yearsEl.appendChild(allBtn);

  if (selected != null) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "year-btn is-active";
    btn.textContent = filterLabel(selected);
    btn.setAttribute("aria-pressed", "true");
    btn.addEventListener("click", () => saveYearFilter(null).then(() => renderYears(null)));
    yearsEl.appendChild(btn);
  }

  customYearInput.value = typeof selected === "number" ? String(selected) : "";
  yearFromInput.value = isRange(selected) && selected.from != null ? String(selected.from) : "";
  yearToInput.value = isRange(selected) && selected.to != null ? String(selected.to) : "";
}

function lbStatusText(index) {
  if (!index?.films?.length) {
    return "Letterboxd ranks not loaded. Refresh, or open the Top 500 list.";
  }
  const when = new Date(index.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (index.complete) return `Letterboxd Top 500 loaded · ${when}`;
  return `Letterboxd ranks: ${index.films.length} of 500 · ${when}. The list is split across pages; reopen it to load the rest.`;
}

function renderLbStatus(index) {
  rankCount = index?.films?.length || 0;
  lbStatus.textContent = lbStatusText(index);
  syncExport();
}

function displayTitle(entry) {
  return entry.title || entry.titleEnglish || "Unknown";
}

function renderSeen(seen) {
  const entries = Object.entries(seen).sort((a, b) =>
    displayTitle(a[1]).localeCompare(displayTitle(b[1]), undefined, { sensitivity: "base" })
  );

  listEl.replaceChildren();
  seenCount = entries.length;
  const imdbCount = entries.filter(([k]) => /^tt\d+$/.test(k)).length;
  const lbCount = seenCount - imdbCount;
  countEl.textContent = `${seenCount} seen${imdbCount && lbCount ? ` (${imdbCount} IMDb, ${lbCount} LB)` : ""}`;
  emptyEl.hidden = seenCount > 0;
  syncExport();

  for (const [id, entry] of entries) {
    const li = document.createElement("li");
    li.className = "item";

    const name = document.createElement("span");
    name.className = "title";
    const yearSuffix = entry.year != null ? ` (${entry.year})` : "";
    const src = entry.source === "letterboxd" ? " \xb7 LB" : " \xb7 IMDb";
    name.textContent = `${displayTitle(entry)}${yearSuffix}${src}`;
    name.title = `${entry.titleEnglish || entry.title || id}${yearSuffix} — ${id}`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "unhide";
    btn.textContent = "Unhide";
    btn.addEventListener("click", () => {
      loadState().then(({ seenTitles }) => {
        const next = { ...seenTitles };
        delete next[id];
        return saveSeen(next).then(() => renderSeen(next));
      });
    });

    li.append(name, btn);
    listEl.appendChild(li);
  }
}

ignoreSeenBtn.addEventListener("click", () => {
  const next = ignoreSeenBtn.getAttribute("aria-pressed") !== "true";
  saveIgnoreSeen(next).then(() => renderIgnoreSeen(next));
});

customYearForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const year = parseYear(customYearInput.value);
  if (year == null) {
    customYearInput.setCustomValidity(`Enter a year between ${MIN_YEAR} and ${MAX_YEAR}`);
    customYearInput.reportValidity();
    return;
  }
  customYearInput.setCustomValidity("");
  saveYearFilter(year).then(() => renderYears(year));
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
  saveYearFilter(range).then(() => renderYears(range));
});

const importBtn = document.getElementById("import");
const importFile = document.getElementById("import-file");

exportBtn.addEventListener("click", () => {
  Promise.all([loadState(), loadImdbChart()]).then(([{ seenTitles, letterboxdRanks }, imdbChart]) => {
    const payload = {
      seen: seenTitles,
      letterboxdRanks: rankExport(letterboxdRanks),
      imdbChart: chartExport(imdbChart),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "seen-films.json";
    a.click();
    URL.revokeObjectURL(url);
  });
});

importBtn.addEventListener("click", () => importFile.click());

importFile.addEventListener("change", () => {
  const file = importFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const imported = parseImportedJson(data);
      if (!imported.seen && !imported.ranks && !imported.chart) {
        alert("No valid entries found in file.");
        return;
      }
      if (imported.seen) {
        loadState().then(({ seenTitles }) => {
          const merged = { ...seenTitles, ...imported.seen };
          return saveSeen(merged).then(() => renderSeen(merged));
        });
      }
      if (imported.ranks) replaceLetterboxdRanks(imported.ranks).then((index) => {
        if (index) renderLbStatus(index);
      });
      if (imported.chart) saveImdbChart(imported.chart.films);
    } catch {
      alert("Invalid JSON file.");
    }
  };
  reader.readAsText(file);
  importFile.value = "";
});

document.getElementById("combined").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("combined.html") });
});


function listUpdateText(result) {
  const imdbCount = result?.imdbChart?.films?.length || 0;
  const lbCount = result?.letterboxdRanks?.films?.length || 0;
  const bits = [];
  if (result?.imdbOk) bits.push(`IMDb Top 250 updated (${imdbCount})`);
  else bits.push(imdbCount ? `IMDb chart could not be read, kept ${imdbCount} saved films` : "IMDb chart could not be read");
  if (result?.letterboxdOk && result.letterboxdRanks?.complete) bits.push(`Letterboxd Top 500 updated (${lbCount})`);
  else if (result?.letterboxdOk) bits.push(`Letterboxd ranks updated (${lbCount} of 500)`);
  else bits.push(lbCount ? `Letterboxd could not be read, kept ${lbCount} saved ranks` : "Letterboxd could not be read");
  if (!result?.letterboxdOk) bits.push("Open the Letterboxd Top 500 and try again if those ranks stayed old");
  return `${bits.join(". ")}.`;
}

listUpdate.addEventListener("click", () => {
  listUpdate.disabled = true;
  lbRefresh.disabled = true;
  listStatus.hidden = false;
  listStatus.textContent = "Updating IMDb and Letterboxd lists… Leave this popup open until it finishes.";
  updateMovieLists().then((result) => {
    chartCount = result?.imdbChart?.films?.length || 0;
    syncExport();
    renderLbStatus(result?.letterboxdRanks);
    listStatus.textContent = listUpdateText(result);
  }).catch(() => {
    listStatus.textContent = "Could not update the movie lists. Leave the popup open and try again.";
  }).finally(() => {
    listUpdate.disabled = false;
    lbRefresh.disabled = false;
  });
});

lbRefresh.addEventListener("click", () => {
  lbRefresh.disabled = true;
  lbStatus.textContent = "Loading Letterboxd Top 500…";
  syncLetterboxdRanks({ force: true }).then((result) => {
    if (result?.error === "unreachable" && !result.index?.films?.length) {
      lbStatus.textContent = "Couldn't reach Letterboxd. Open the Top 500 list, then try again.";
      return;
    }
    if (result?.error === "unreachable") {
      lbStatus.textContent = `${lbStatusText(result.index)} Couldn't refresh just now.`;
      return;
    }
    renderLbStatus(result?.index);
  }).catch(() => {
    lbStatus.textContent = "Couldn't reach Letterboxd. Open the Top 500 list, then try again.";
  }).finally(() => {
    lbRefresh.disabled = false;
  });
});

Promise.all([loadState(), loadImdbChart()]).then(([{ seenTitles, yearFilter, ignoreSeen, letterboxdRanks }, imdbChart]) => {
  renderIgnoreSeen(ignoreSeen);
  renderYears(yearFilter);
  renderSeen(seenTitles);
  renderLbStatus(letterboxdRanks);
  chartCount = imdbChart.films.length;
  syncExport();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SEEN_KEY]) renderSeen(migrateSeen(changes[SEEN_KEY].newValue));
  if (changes[YEAR_KEY]) renderYears(parseYearFilter(changes[YEAR_KEY].newValue));
  if (changes[IGNORE_SEEN_KEY]) renderIgnoreSeen(changes[IGNORE_SEEN_KEY].newValue === true);
  if (changes[LB_RANKS_KEY]) renderLbStatus(normalizeRankIndex(changes[LB_RANKS_KEY].newValue));
});
