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

let currentFilter = "all";
const filterButtons = document.querySelectorAll("#filters button");
filterButtons.forEach((btn) =>
  btn.addEventListener("click", () => {
    currentFilter = btn.dataset.filter;
    refresh();
  }),
);

async function api(path, options) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  return res.status === 204 ? null : res.json();
}

let midnightTimer;

async function refresh(focusTarget) {
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(refresh, msUntilNextMidnight(new Date()) + 1000);
  const todos = await api("/api/todos");
  filterButtons.forEach((btn) =>
    btn.setAttribute("aria-pressed", String(btn.dataset.filter === currentFilter)),
  );
  const today = new Date().toLocaleDateString("en-CA");
  const visible = filterTodos(todos, currentFilter);
  listEl.replaceChildren(
    ...visible.map((todo, index) => {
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
      remove.addEventListener("click", async () => {
        await api(`/api/todos/${todo.id}`, { method: "DELETE" });
        refresh(focusTargetAfterDelete(index, visible.length));
      });
      li.append(checkbox, label, due, ...(cueText ? [cue] : []), remove);
      return li;
    }),
  );
  emptyStateEl.textContent = "Add your first todo using the input above.";
  emptyStateEl.hidden = !showEmptyState(todos);
  summaryEl.textContent = summaryText(todos);
  document.title = titleText(todos);
  if (focusTarget) {
    const el = focusTarget.type === "input"
      ? input
      : listEl.children[focusTarget.index].querySelector("button");
    el.focus();
  }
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
