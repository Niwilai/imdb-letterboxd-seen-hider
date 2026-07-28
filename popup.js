const SEEN_KEY = "seenTitles";
const YEAR_KEY = "yearFilter";
const TOP_TOTAL = 250;
const YEAR_COUNT = 10;

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const clearBtn = document.getElementById("clear");
const yearsEl = document.getElementById("years");

function recentYears() {
  const current = new Date().getFullYear();
  return Array.from({ length: YEAR_COUNT }, (_, i) => current - i);
}

function loadState() {
  return chrome.storage.local.get([SEEN_KEY, YEAR_KEY]).then((data) => ({
    seen: data[SEEN_KEY] || {},
    yearFilter: typeof data[YEAR_KEY] === "number" ? data[YEAR_KEY] : null,
  }));
}

function saveSeen(seen) {
  return chrome.storage.local.set({ [SEEN_KEY]: seen });
}

function saveYearFilter(year) {
  return chrome.storage.local.set({ [YEAR_KEY]: year });
}

function renderYears(selected) {
  yearsEl.replaceChildren();

  const options = [null, ...recentYears()];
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

clearBtn.addEventListener("click", () => {
  if (!confirm("Show all hidden films again?")) return;
  saveSeen({}).then(() => renderSeen({}));
});

loadState().then(({ seen, yearFilter }) => {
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
});
