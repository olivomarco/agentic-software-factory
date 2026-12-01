function remainingCount(todos) {
  return todos.filter((t) => !t.done).length;
}

function summaryText(todos) {
  const n = remainingCount(todos);
  return n === 1 ? "1 item left" : `${n} items left`;
}

function filterTodos(todos, filter) {
  if (filter === "active") return todos.filter((t) => !t.done);
  if (filter === "completed") return todos.filter((t) => t.done);
  return todos;
}

function showEmptyState(todos) {
  return todos.length === 0;
}

function titleText(todos) {
  return `Todo: ${summaryText(todos)}`;
}

function isOverdue(todo, today) {
  return !todo.done && Boolean(todo.dueDate) && todo.dueDate < today;
}

function reminderCue(todo, today) {
  if (todo.done || !todo.dueDate) return "";
  if (todo.dueDate === today) return "Due today";
  return todo.dueDate < today ? "Overdue" : "";
}

function msUntilNextMidnight(now) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next - now;
}

const THEME_KEY = "theme";

function loadTheme(storage) {
  try {
    return storage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function saveTheme(storage, theme) {
  try {
    storage.setItem(THEME_KEY, theme);
  } catch {}
}

function toggleTheme(theme) {
  return theme === "dark" ? "light" : "dark";
}

function themeButtonText(theme) {
  return theme === "dark" ? "Dark mode: on" : "Dark mode: off";
}

function isFocusShortcut({ key, ctrlKey, metaKey, altKey }, isEditable) {
  return key === "/" && !ctrlKey && !metaKey && !altKey && !isEditable;
}

function focusTargetAfterDelete(index, length) {
  if (length <= 1) return { type: "input" };
  return { type: "todo", index: index < length - 1 ? index : index - 1 };
}

if (typeof module !== "undefined") module.exports = {
  isOverdue,
  reminderCue,
  msUntilNextMidnight,
  remainingCount,
  summaryText,
  filterTodos,
  showEmptyState,
  titleText,
  loadTheme,
  saveTheme,
  toggleTheme,
  themeButtonText,
  isFocusShortcut,
  focusTargetAfterDelete,
};
