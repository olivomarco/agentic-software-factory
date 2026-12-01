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

function isFocusShortcut(event) {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target;
  if (!target) return true;
  return !(target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

if (typeof module !== "undefined") module.exports = {
    isOverdue,
    remainingCount,
    summaryText,
    loadTheme,
    saveTheme,
    toggleTheme,
    themeButtonText,
    isFocusShortcut,
  };
