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

if (typeof module !== "undefined") module.exports = { isOverdue, remainingCount, summaryText };
