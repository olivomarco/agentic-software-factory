#!/usr/bin/env node
// Registers the factory hub's GitHub App in an organization through the
// manifest flow (one click in the browser), and writes its id, private key and
// install URL to a JSON file (mode 0600). Called by scripts/setup-hub.sh.
//
// Usage: node scripts/create-app.cjs --org ORG --hub OWNER/REPO --out FILE [--name NAME] [--host HOST]
// Needs: gh, a browser logged in as an owner of ORG. Zero dependencies.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

// Repository permissions are what scripts/setup-repo.sh and .github/factory/hub.cjs
// do in a child; organization ones create repositories, check approver team
// membership, link Project boards and enable the Copilot cloud agent per repo.
const PERMISSIONS = {
  administration: "write",
  contents: "write",
  workflows: "write",
  environments: "write",
  secrets: "write",
  actions_variables: "write",
  actions: "write",
  issues: "write",
  pull_requests: "write",
  metadata: "read",
  repository_custom_properties: "write",
  members: "read",
  organization_projects: "write",
  organization_copilot_agent_settings: "write",
};

function manifest({ name, hubUrl, redirect }) {
  return {
    name,
    url: hubUrl,
    description: "Creates and updates repositories from the agentic software factory hub.",
    public: false,
    redirect_url: redirect,
    hook_attributes: { url: hubUrl, active: false },
    default_permissions: PERMISSIONS,
    default_events: [],
  };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function main(argv) {
  const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
  const org = opt("org"), hub = opt("hub"), out = opt("out"), host = opt("host", process.env.GH_HOST || "github.com");
  const name = opt("name", `${org}-factory`);
  if (!org || !hub || !out) { process.stderr.write("usage: create-app.cjs --org ORG --hub OWNER/REPO --out FILE [--name NAME] [--host HOST]\n"); process.exit(2); }
  const state = crypto.randomBytes(16).toString("hex");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const redirect = `http://127.0.0.1:${server.address().port}/callback`;
    if (url.pathname === "/") {
      const m = manifest({ name, hubUrl: `https://${host}/${hub}`, redirect });
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><title>Create the factory app</title><body onload="document.forms[0].submit()">
<form method="post" action="https://${host}/organizations/${encodeURIComponent(org)}/settings/apps/new?state=${state}">
<input type="hidden" name="manifest" value="${esc(JSON.stringify(m))}"><noscript><button>Continue to GitHub</button></noscript></form>`);
    }
    if (url.pathname === "/callback" && url.searchParams.get("state") === state && /^[\w-]+$/.test(url.searchParams.get("code") || "")) {
      const env = { ...process.env };
      if (host !== "github.com") env.GH_HOST = host;
      const r = spawnSync("gh", ["api", "-X", "POST", `app-manifests/${url.searchParams.get("code")}/conversions`], { encoding: "utf8", env });
      if (r.status !== 0) {
        res.writeHead(500, { "content-type": "text/plain" }).end(`Could not finish: ${r.stderr}`);
        process.stderr.write(r.stderr);
        process.exitCode = 1;
        return server.close();
      }
      const app = JSON.parse(r.stdout);
      fs.writeFileSync(out, JSON.stringify({ id: app.id, slug: app.slug, client_id: app.client_id, pem: app.pem, html_url: app.html_url }), { mode: 0o600 });
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><p>Created ${esc(app.name)}. Back to the terminal; you can close this tab.</p>`);
      return server.close();
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1", () => {
    const link = `http://127.0.0.1:${server.address().port}/`;
    process.stderr.write(`Open ${link} in a browser logged in as an owner of ${org}, then click "Create GitHub App".\n`);
    for (const opener of ["xdg-open", "open", "wslview"]) if (spawnSync(opener, [link], { stdio: "ignore" }).status === 0) break;
  });
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { PERMISSIONS, manifest };
