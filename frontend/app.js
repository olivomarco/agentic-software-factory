const listEl = document.getElementById("todo-list");
const summaryEl = document.getElementById("summary");
const deleteStatus = document.getElementById("delete-status");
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

async function refresh(deletion) {
  const todos = await api("/api/todos");
  const today = new Date().toLocaleDateString("en-CA");
  const active = document.activeElement;
  const focusedRow = deletion && [...listEl.children].find((row) => row.contains(active));
  const focusedIndex = focusedRow && [...focusedRow.children].indexOf(active);
  listEl.replaceChildren(
    ...todos.map((todo, index) => {
      const li = document.createElement("li");
      li.dataset.todoId = String(todo.id);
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
        deleteStatus.textContent = "";
        const result = await api(`/api/todos/${todo.id}`, { method: "DELETE" });
        if (result !== null) return;
        await refresh({ remove, index });
        deleteStatus.textContent = "Todo deleted.";
      });
      li.append(checkbox, label, due, remove);
      return li;
    }),
  );
  summaryEl.textContent = summaryText(todos);
  if (!deletion) return;
  if (focusedRow && active !== deletion.remove) {
    const row = [...listEl.children].find((child) => child.dataset.todoId === focusedRow.dataset.todoId);
    if (row && row.children[focusedIndex]) {
      row.children[focusedIndex].focus();
      return;
    }
  } else if (active !== deletion.remove && active !== document.body) {
    return;
  }
  const buttons = listEl.querySelectorAll("button");
  const next = focusIndexAfterDelete(deletion.index, buttons.length + 1);
  (next < 0 ? input : buttons[next]).focus();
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
