const SEEN_KEY = "seenTitles";
const YEAR_KEY = "yearFilter";
const IGNORE_SEEN_KEY = "ignoreSeen";
const TOP_TOTAL = 250;
const YEAR_COUNT = 10;
const MIN_YEAR = 1888;
const MAX_YEAR = 2100;

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const clearBtn = document.getElementById("clear");
const yearsEl = document.getElementById("years");
const customYearForm = document.getElementById("custom-year-form");
const customYearInput = document.getElementById("custom-year");
const ignoreSeenBtn = document.getElementById("ignore-seen");
const filterHint = document.getElementById("filter-hint");

function recentYears() {
  const current = new Date().getFullYear();
  return Array.from({ length: YEAR_COUNT }, (_, i) => current - i);
}

function loadState() {
  return chrome.storage.local.get([SEEN_KEY, YEAR_KEY, IGNORE_SEEN_KEY]).then((data) => ({
    seen: data[SEEN_KEY] || {},
    yearFilter: typeof data[YEAR_KEY] === "number" ? data[YEAR_KEY] : null,
    ignoreSeen: data[IGNORE_SEEN_KEY] === true,
  }));
}

function saveSeen(seen) {
  return chrome.storage.local.set({ [SEEN_KEY]: seen });
}

function saveYearFilter(year) {
  return chrome.storage.local.set({ [YEAR_KEY]: year });
}

function saveIgnoreSeen(ignoreSeen) {
  return chrome.storage.local.set({ [IGNORE_SEEN_KEY]: ignoreSeen });
}

function parseYear(value) {
  const year = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(year) || year < MIN_YEAR || year > MAX_YEAR) return null;
  return year;
}

function renderIgnoreSeen(ignoreSeen) {
  ignoreSeenBtn.setAttribute("aria-pressed", String(ignoreSeen));
  ignoreSeenBtn.classList.toggle("is-active", ignoreSeen);
  ignoreSeenBtn.textContent = ignoreSeen
    ? "Showing seen films (temporary)"
    : "Temporarily show seen films";
  filterHint.textContent = ignoreSeen
    ? "Seen marks are kept. Year filter applies to all films."
    : "Hides seen films, then filters what’s left by year.";
}

function renderYears(selected) {
  yearsEl.replaceChildren();

  const presets = recentYears();
  const options = [null, ...presets];

  if (selected != null && !presets.includes(selected)) {
    options.push(selected);
  }

  for (const year of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "year-btn";
    btn.textContent = year == null ? "All" : String(year);
    btn.setAttribute("aria-pressed", String(year === selected));
    if (year === selected) btn.classList.add("is-active");
    btn.addEventListener("click", () => {
      saveYearFilter(year).then(() => renderYears(year));
    });
    yearsEl.appendChild(btn);
  }

  customYearInput.value = selected != null ? String(selected) : "";
}

function renderSeen(seen) {
  const entries = Object.entries(seen).sort((a, b) =>
    a[1].localeCompare(b[1], undefined, { sensitivity: "base" })
  );

  listEl.replaceChildren();
  const count = entries.length;
  countEl.textContent = `${count} / ${TOP_TOTAL} seen`;
  emptyEl.hidden = count > 0;
  clearBtn.disabled = count === 0;

  for (const [id, title] of entries) {
    const li = document.createElement("li");
    li.className = "item";

    const name = document.createElement("span");
    name.className = "title";
    name.textContent = title;
    name.title = `${title} (${id})`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "unhide";
    btn.textContent = "Unhide";
    btn.addEventListener("click", () => {
      loadState().then(({ seen: current }) => {
        const next = { ...current };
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

customYearInput.addEventListener("input", () => {
  customYearInput.setCustomValidity("");
});

clearBtn.addEventListener("click", () => {
  if (!confirm("Permanently clear all seen marks? This cannot be undone.")) return;
  saveSeen({}).then(() => renderSeen({}));
});

loadState().then(({ seen, yearFilter, ignoreSeen }) => {
  renderIgnoreSeen(ignoreSeen);
  renderYears(yearFilter);
  renderSeen(seen);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[SEEN_KEY]) renderSeen(changes[SEEN_KEY].newValue || {});
  if (changes[YEAR_KEY]) {
    const raw = changes[YEAR_KEY].newValue;
    renderYears(typeof raw === "number" ? raw : null);
  }
  if (changes[IGNORE_SEEN_KEY]) {
    renderIgnoreSeen(changes[IGNORE_SEEN_KEY].newValue === true);
  }
});
