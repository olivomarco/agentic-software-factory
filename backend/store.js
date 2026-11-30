const fs = require("node:fs");
const path = require("node:path");

function createStore(file) {
  let todos = [];
  let nextId = 1;
  if (file && fs.existsSync(file)) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (cause) {
      throw new Error(`Invalid todo data file: ${file}`, { cause });
    }

    const legacyFormat = Array.isArray(data);
    if (legacyFormat) {
      todos = data;
    } else if (data && typeof data === "object" && Array.isArray(data.todos)) {
      todos = data.todos;
      nextId = data.nextId;
    } else {
      throw new Error(`Invalid todo data file: ${file}`);
    }

    if (
      !todos.every((todo) =>
        todo &&
        typeof todo === "object" &&
        !Array.isArray(todo) &&
        Number.isSafeInteger(todo.id) &&
        todo.id > 0 &&
        typeof todo.title === "string" &&
        todo.title.trim() !== "" &&
        typeof todo.done === "boolean"
      ) ||
      new Set(todos.map((todo) => todo.id)).size !== todos.length
    ) {
      throw new Error(`Invalid todo data file: ${file}`);
    }

    const maxId = todos.reduce((max, todo) => Math.max(max, todo.id), 0);
    if (legacyFormat) nextId = maxId + 1;
    if (!Number.isSafeInteger(nextId) || nextId <= maxId) {
      throw new Error(`Invalid todo data file: ${file}`);
    }
  }

  function save(nextTodos, nextIdToSave) {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ nextId: nextIdToSave, todos: nextTodos }));
      fs.renameSync(tmp, file);
    } catch (cause) {
      throw new Error("Todo persistence failed", { cause });
    }
  }

  return {
    list: () => todos,
    get: (id) => todos.find((t) => t.id === id),
    create(fields) {
      const todo = { id: nextId, ...fields };
      const updatedTodos = [...todos, todo];
      const updatedNextId = nextId + 1;
      save(updatedTodos, updatedNextId);
      todos = updatedTodos;
      nextId = updatedNextId;
      return todo;
    },
    update(id, fields) {
      const index = todos.findIndex((t) => t.id === id);
      if (index === -1) return undefined;
      const updatedTodos = [...todos];
      const todo = { ...updatedTodos[index], ...fields };
      updatedTodos[index] = todo;
      save(updatedTodos, nextId);
      todos = updatedTodos;
      return todo;
    },
    remove(id) {
      const updatedTodos = todos.filter((t) => t.id !== id);
      if (updatedTodos.length === todos.length) return;
      save(updatedTodos, nextId);
      todos = updatedTodos;
    },
  };
}

module.exports = { createStore };
