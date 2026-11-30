const { createApp } = require("./app");
const { createStore } = require("./store");

const port = process.env.PORT || 3000;
const dataFile = process.env.DATA_FILE || "data/todos.json";
createApp(createStore(dataFile)).listen(port, () => {
  console.log(`Todo app listening on http://localhost:${port}`);
});
