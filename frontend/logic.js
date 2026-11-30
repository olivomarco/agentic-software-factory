function remainingCount(todos) {
  return todos.filter((t) => !t.done).length;
}

function summaryText(todos) {
  const n = remainingCount(todos);
  return n === 1 ? "1 item left" : `${n} items left`;
}

function isOverdue(todo, today) {
  return !todo.done && Boolean(todo.dueDate) && todo.dueDate < today;
}

// Index of the row to focus after deleting row `deleted` from `count` rows:
// the row that takes its place, else the new last row, else -1 (list empty).
function focusIndexAfterDelete(deleted, count) {
  return Math.min(deleted, count - 2);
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

if (typeof module !== "undefined") module.exports = {
    isOverdue,
    focusIndexAfterDelete,
    remainingCount,
    summaryText,
    loadTheme,
    saveTheme,
    toggleTheme,
    themeButtonText,
  };
