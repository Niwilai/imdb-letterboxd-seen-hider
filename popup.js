const { SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY, loadState, saveSeen, migrateSeen, parseYearFilter } = SeenHider;
const YEAR_COUNT = 10;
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

function recentYears() {
  const current = new Date().getFullYear();
  return Array.from({ length: YEAR_COUNT }, (_, i) => current - i);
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
  const presets = recentYears();
  const options = [null, ...presets];
  if (typeof selected === "number" && !presets.includes(selected)) options.push(selected);

  for (const year of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "year-btn";
    btn.textContent = year == null ? "All" : String(year);
    const active = !isRange(selected) && year === selected;
    btn.setAttribute("aria-pressed", String(active));
    if (active) btn.classList.add("is-active");
    btn.addEventListener("click", () => saveYearFilter(year).then(() => renderYears(year)));
    yearsEl.appendChild(btn);
  }

  if (isRange(selected)) {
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

function displayTitle(entry) {
  return entry.title || entry.titleEnglish || "Unknown";
}

function renderSeen(seen) {
  const entries = Object.entries(seen).sort((a, b) =>
    displayTitle(a[1]).localeCompare(displayTitle(b[1]), undefined, { sensitivity: "base" })
  );

  listEl.replaceChildren();
  const count = entries.length;
  const imdbCount = entries.filter(([k]) => /^tt\d+$/.test(k)).length;
  const lbCount = count - imdbCount;
  countEl.textContent = `${count} seen${imdbCount && lbCount ? ` (${imdbCount} IMDb, ${lbCount} LB)` : ""}`;
  emptyEl.hidden = count > 0;
  exportBtn.disabled = count === 0;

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
  loadState().then(({ seenTitles }) => {
    const blob = new Blob([JSON.stringify(seenTitles, null, 2)], { type: "application/json" });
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
      const imported = migrateSeen(data);
      if (Object.keys(imported).length === 0) {
        alert("No valid entries found in file.");
        return;
      }
      loadState().then(({ seenTitles }) => {
        const merged = { ...seenTitles, ...imported };
        saveSeen(merged).then(() => renderSeen(merged));
      });
    } catch {
      alert("Invalid JSON file.");
    }
  };
  reader.readAsText(file);
  importFile.value = "";
});

loadState().then(({ seenTitles, yearFilter, ignoreSeen }) => {
  renderIgnoreSeen(ignoreSeen);
  renderYears(yearFilter);
  renderSeen(seenTitles);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SEEN_KEY]) renderSeen(migrateSeen(changes[SEEN_KEY].newValue));
  if (changes[YEAR_KEY]) renderYears(parseYearFilter(changes[YEAR_KEY].newValue));
  if (changes[IGNORE_SEEN_KEY]) renderIgnoreSeen(changes[IGNORE_SEEN_KEY].newValue === true);
});
