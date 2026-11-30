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

async function refresh() {
  const todos = await api("/api/todos");
  const today = new Date().toLocaleDateString("en-CA");
  listEl.replaceChildren(
    ...todos.map((todo) => {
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
        await api(`/api/todos/${todo.id}`, { method: "DELETE" });
        refresh();
      });
      li.append(checkbox, label, due, remove);
      return li;
    }),
  );
  summaryEl.textContent = summaryText(todos);
}

document.addEventListener("keydown", (event) => {
  const target = event.target;
  const tag = target && target.tagName;
  const editable = target && (target.isContentEditable || tag === "TEXTAREA" || tag === "SELECT" ||
    (tag === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "image", "range", "color", "file"].includes(target.type)));
  if (!document.getElementById("shortcut-enabled").checked || !shouldFocusNewTodo(event.key, event, editable)) return;
  event.preventDefault();
  input.focus();
});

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
