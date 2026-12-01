const fs = require("node:fs");

function createMemoryStore(initial = { todos: [], nextId: 1 }, onChange = () => {}) {
  let todos = initial.todos;
  let nextId = initial.nextId;

  function commit(state) {
    onChange(state);
    todos = state.todos;
    nextId = state.nextId;
  }

  return {
    list: () => todos,
    get: (id) => todos.find((t) => t.id === id),
    create(fields) {
      if (nextId >= Number.MAX_SAFE_INTEGER) throw new Error("Todo IDs exhausted");
      const todo = { id: nextId, ...fields };
      commit({ todos: [...todos, todo], nextId: nextId + 1 });
      return todo;
    },
    update(id, patch) {
      const index = todos.findIndex((t) => t.id === id);
      if (index === -1) return undefined;
      const todo = { ...todos[index], ...patch };
      const updated = [...todos];
      updated[index] = todo;
      commit({ todos: updated, nextId });
      return todo;
    },
    remove(id) {
      const index = todos.findIndex((t) => t.id === id);
      if (index === -1) return false;
      commit({ todos: todos.filter((t) => t.id !== id), nextId });
      return true;
    },
  };
}

function load(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const ids = new Set();
    if (!data || !Array.isArray(data.todos) || !Number.isSafeInteger(data.nextId) || data.nextId < 1) {
      throw new Error("Invalid snapshot");
    }
    for (const todo of data.todos) {
      if (!todo || !Number.isSafeInteger(todo.id) || todo.id < 1 || todo.id >= data.nextId ||
          ids.has(todo.id) || typeof todo.title !== "string" || !todo.title.trim() ||
          typeof todo.done !== "boolean" || !validDueDate(todo.dueDate)) {
        throw new Error("Invalid snapshot");
      }
      ids.add(todo.id);
    }
    return data;
  } catch (err) {
    if (err.code === "ENOENT") return { todos: [], nextId: 1 };
    throw new Error(`Could not read ${file}: ${err.message}`, { cause: err });
  }
}

function validDueDate(value) {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function createFileStore(file) {
  return createMemoryStore(load(file), (state) => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  });
}

module.exports = { createMemoryStore, createFileStore };
