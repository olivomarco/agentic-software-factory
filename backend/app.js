const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createStore } = require("./store");

const FRONTEND_DIR = path.join(__dirname, "..", "frontend");
const STATIC_FILES = {
  "/": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/logic.js": ["logic.js", "text/javascript"],
  "/styles.css": ["styles.css", "text/css"],
};

function validDueDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function createApp(store = createStore()) {

  function send(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => (data += chunk));
      req.on("end", () => {
        let body;
        try {
          body = data ? JSON.parse(data) : {};
        } catch {
          const error = new Error("Invalid JSON");
          error.statusCode = 400;
          return reject(error);
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          const error = new Error("Request body must be an object");
          error.statusCode = 400;
          return reject(error);
        }
        resolve(body);
      });
    });
  }

  async function handleApi(req, res, url) {
    const match = url.pathname.match(/^\/api\/todos(?:\/(\d+))?$/);
    if (!match) return send(res, 404, { error: "Not found" });
    const id = match[1] ? Number(match[1]) : null;

    if (!id && req.method === "GET") return send(res, 200, store.list());

    if (!id && req.method === "POST") {
      const body = await readJson(req);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) return send(res, 400, { error: "title is required" });
      const dueDate = typeof body.dueDate === "string" ? body.dueDate.trim() : body.dueDate ?? null;
      if (dueDate !== null && !validDueDate(dueDate)) {
        return send(res, 400, { error: "dueDate must be YYYY-MM-DD" });
      }
      return send(res, 201, store.create({ title, done: false, dueDate }));
    }

    const todo = store.get(id);
    if (id && !todo) return send(res, 404, { error: "Todo not found" });

    if (id && req.method === "PATCH") {
      const body = await readJson(req);
      const dueDate = typeof body.dueDate === "string" ? body.dueDate.trim() : body.dueDate;
      if (dueDate !== undefined && dueDate !== null && !validDueDate(dueDate)) {
        return send(res, 400, { error: "dueDate must be YYYY-MM-DD" });
      }
      const changes = {};
      if (dueDate !== undefined) changes.dueDate = dueDate;
      if (typeof body.done === "boolean") changes.done = body.done;
      const updated = store.update(id, changes);
      if (!updated) return send(res, 404, { error: "Todo not found" });
      return send(res, 200, updated);
    }

    if (id && req.method === "DELETE") {
      store.remove(id);
      res.writeHead(204);
      return res.end();
    }

    return send(res, 405, { error: "Method not allowed" });
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
      const file = STATIC_FILES[url.pathname];
      if (req.method === "GET" && file) {
        res.writeHead(200, { "Content-Type": file[1] });
        return res.end(fs.readFileSync(path.join(FRONTEND_DIR, file[0])));
      }
      return send(res, 404, { error: "Not found" });
    } catch (err) {
      if (err.statusCode === 400) return send(res, 400, { error: err.message });
      console.error(err.cause || err);
      return send(res, 500, { error: "Internal server error" });
    }
  });
}

module.exports = { createApp };
