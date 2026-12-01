const { createApp } = require("./app");
const { createFileStore } = require("./store");

const port = process.env.PORT || 3000;
const file = process.env.TODOS_FILE || "todos.json";
createApp(createFileStore(file)).listen(port, () => {
  console.log(`Todo app listening on http://localhost:${port}`);
});
