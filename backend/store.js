const fs = require("node:fs");

function createMemoryStore(initial = { todos: [], nextId: 1 }, onChange = () => {}) {
  const todos = initial.todos;
  let nextId = initial.nextId;

  return {
    list: () => todos,
    get: (id) => todos.find((t) => t.id === id),
    create(fields) {
      const todo = { id: nextId++, ...fields };
      todos.push(todo);
      onChange({ todos, nextId });
      return todo;
    },
    update(id, patch) {
      const todo = todos.find((t) => t.id === id);
      if (todo) {
        Object.assign(todo, patch);
        onChange({ todos, nextId });
      }
      return todo;
    },
    remove(id) {
      const index = todos.findIndex((t) => t.id === id);
      if (index === -1) return false;
      todos.splice(index, 1);
      onChange({ todos, nextId });
      return true;
    },
  };
}

function load(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(data.todos) && Number.isInteger(data.nextId)) return data;
  } catch (err) {
    if (err.code !== "ENOENT") console.error(`Could not read ${file}: ${err.message}`);
  }
  return { todos: [], nextId: 1 };
}

function createFileStore(file) {
  return createMemoryStore(load(file), (state) => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  });
}

module.exports = { createMemoryStore, createFileStore };
