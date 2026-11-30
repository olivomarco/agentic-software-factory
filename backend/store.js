const fs = require("node:fs");
const path = require("node:path");

function createStore(file) {
  let todos = [];
  if (file && fs.existsSync(file)) todos = JSON.parse(fs.readFileSync(file, "utf8"));
  let nextId = todos.reduce((max, t) => Math.max(max, t.id), 0) + 1;

  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(todos));
    fs.renameSync(tmp, file);
  }

  return {
    list: () => todos,
    get: (id) => todos.find((t) => t.id === id),
    create(fields) {
      const todo = { id: nextId++, ...fields };
      todos.push(todo);
      save();
      return todo;
    },
    update(id, fields) {
      const todo = todos.find((t) => t.id === id);
      if (todo) Object.assign(todo, fields);
      save();
      return todo;
    },
    remove(id) {
      todos = todos.filter((t) => t.id !== id);
      save();
    },
  };
}

module.exports = { createStore };
