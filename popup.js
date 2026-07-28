const STORAGE_KEY = "seenTitles";
const TOP_TOTAL = 250;

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const clearBtn = document.getElementById("clear");

function loadSeen() {
  return chrome.storage.local.get(STORAGE_KEY).then((data) => data[STORAGE_KEY] || {});
}

function saveSeen(seen) {
  return chrome.storage.local.set({ [STORAGE_KEY]: seen });
}

function render(seen) {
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
      loadSeen().then((current) => {
        const next = { ...current };
        delete next[id];
        return saveSeen(next).then(() => render(next));
      });
    });

    li.append(name, btn);
    listEl.appendChild(li);
  }
}

clearBtn.addEventListener("click", () => {
  if (!confirm("Show all hidden films again?")) return;
  saveSeen({}).then(() => render({}));
});

loadSeen().then(render);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[STORAGE_KEY]) return;
  render(changes[STORAGE_KEY].newValue || {});
});
