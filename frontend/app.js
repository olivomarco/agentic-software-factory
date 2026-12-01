const listEl = document.getElementById("todo-list");
const emptyStateEl = document.getElementById("empty-state");
const summaryEl = document.getElementById("summary");
const form = document.getElementById("add-form");
const dueInput = document.getElementById("new-due");
const input = document.getElementById("new-title");
const shortcutEnabled = document.getElementById("shortcut-enabled");

shortcutEnabled.checked = true;
try {
  shortcutEnabled.checked = themeStorage.getItem("shortcut-enabled") !== "false";
} catch {}
shortcutEnabled.addEventListener("change", () => {
  try {
    themeStorage.setItem("shortcut-enabled", String(shortcutEnabled.checked));
  } catch {}
});

async function api(path, options) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  return res.status === 204 ? null : res.json();
}

let refreshVersion = 0;
let renderedVersion = 0;
let pendingDeletes = 0;
let focusTarget;
let renderedRows = [];
let midnightTimer;

async function refresh() {
  const version = ++refreshVersion;
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(refresh, msUntilNextMidnight(new Date()) + 1000);
  const todos = await api("/api/todos");
  if (version !== refreshVersion) return;
  const today = new Date().toLocaleDateString("en-CA");
  const focusedRow = renderedRows.find((row) =>
    row.checkbox === document.activeElement || row.button === document.activeElement);
  const focusedControl = focusedRow?.checkbox === document.activeElement ? "checkbox" : "button";
  const restoreFocus = focusTarget &&
    (document.activeElement === focusTarget.button || document.activeElement === document.body || focusedRow);
  const buttons = [];
  const rows = [];
  listEl.replaceChildren(
    ...todos.map((todo, index) => {
      const li = document.createElement("li");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = todo.done;
      checkbox.addEventListener("change", async () => {
        await api(`/api/todos/${todo.id}`, {
          method: "PATCH",
          body: JSON.stringify({ done: checkbox.checked }),
        });
        refresh();
      });
      const label = document.createElement("span");
      label.textContent = todo.title;
      if (todo.done) label.className = "done";
      const due = document.createElement("span");
      due.className = "due";
      due.textContent = todo.dueDate ? `Due ${todo.dueDate}` : "";
      if (isOverdue(todo, today)) li.className = "overdue";
      const cueText = reminderCue(todo, today);
      const cue = document.createElement("span");
      cue.className = "cue";
      cue.textContent = cueText;
      const remove = document.createElement("button");
      remove.textContent = "Delete";
      buttons.push(remove);
      rows.push({ id: todo.id, checkbox, button: remove });
      remove.addEventListener("click", async () => {
        focusTarget = {
          id: todo.id,
          button: remove,
          alternatives: [...todos.slice(index + 1), ...todos.slice(0, index).reverse()].map((item) => item.id),
        };
        pendingDeletes += 1;
        try {
          await api(`/api/todos/${todo.id}`, { method: "DELETE" });
          await refresh();
        } finally {
          pendingDeletes -= 1;
          if (!pendingDeletes && renderedVersion === refreshVersion) focusTarget = null;
        }
      });
      li.append(checkbox, label, due, ...(cueText ? [cue] : []), remove);
      return li;
    }),
  );
  renderedRows = rows;
  emptyStateEl.textContent = "Add your first todo using the input above.";
  emptyStateEl.hidden = !showEmptyState(todos);
  summaryEl.textContent = summaryText(todos);
  document.title = titleText(todos);
  if (focusTarget) {
    const ids = todos.map((todo) => todo.id);
    const id = [focusTarget.id, ...focusTarget.alternatives].find((candidate) => ids.includes(candidate));
    focusTarget.id = id;
    focusTarget.button = buttons[ids.indexOf(id)] || input;
    const focusedReplacement = rows.find((row) => row.id === focusedRow?.id)?.[focusedControl];
    if (restoreFocus) (focusedReplacement || focusTarget.button).focus();
  }
  renderedVersion = version;
  if (!pendingDeletes) focusTarget = null;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const title = input.value.trim();
  if (!title) return;
  await api("/api/todos", { method: "POST", body: JSON.stringify({ title, dueDate: dueInput.value || null }),
  });
  input.value = "";
  dueInput.value = "";
  refresh();
});

document.addEventListener("keydown", (event) => {
  if (!shortcutEnabled.checked) return;
  const target = event.target;
  const isEditable = target && (target.isContentEditable ||
    ["TEXTAREA", "SELECT"].includes(target.tagName) ||
    (target.tagName === "INPUT" &&
      !["checkbox", "radio", "button", "submit", "reset", "image", "range", "color", "file", "hidden"].includes(target.type)));
  if (!isFocusShortcut(event, isEditable)) return;
  event.preventDefault();
  input.focus();
});

const themeButton = document.getElementById("theme-toggle");
let theme = document.documentElement.dataset.theme;

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  themeButton.textContent = themeButtonText(theme);
  themeButton.setAttribute("aria-pressed", String(theme === "dark"));
}

themeButton.addEventListener("click", () => {
  theme = toggleTheme(theme);
  saveTheme(themeStorage, theme);
  applyTheme();
});

applyTheme();
refresh();
