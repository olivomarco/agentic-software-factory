const listEl = document.getElementById("todo-list");
const summaryEl = document.getElementById("summary");
const form = document.getElementById("add-form");
const dueInput = document.getElementById("new-due");
const input = document.getElementById("new-title");

async function api(path, options) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  return res.status === 204 ? null : res.json();
}

let refreshVersion = 0;

async function refresh(beforeRender) {
  const version = ++refreshVersion;
  const todos = await api("/api/todos");
  if (version !== refreshVersion) return;
  const today = new Date().toLocaleDateString("en-CA");
  const afterRender = beforeRender?.();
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
      const remove = document.createElement("button");
      remove.textContent = "Delete";
      remove.addEventListener("click", async () => {
        const ownedFocus = document.activeElement === remove;
        let focusMoved = false;
        const onFocus = (event) => { if (event.target !== remove) focusMoved = true; };
        document.addEventListener("focusin", onFocus);
        try {
          await api(`/api/todos/${todo.id}`, { method: "DELETE" });
          await refresh(() => {
            if (!ownedFocus || focusMoved || document.activeElement !== remove) return;
            return () => {
              const buttons = listEl.querySelectorAll("button");
              const next = buttons[focusIndexAfterDelete(index, buttons.length + 1)];
              (next || input).focus();
            };
          });
        } finally {
          document.removeEventListener("focusin", onFocus);
        }
      });
      li.append(checkbox, label, due, remove);
      return li;
    }),
  );
  summaryEl.textContent = summaryText(todos);
  afterRender?.();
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
