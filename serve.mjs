#!/usr/bin/env node
// Optional local server: everything that needs a live connection (ask, review, PRs, live view, replay).
//   node serve.mjs [model.json] [--port 8787]
// Binds to 127.0.0.1 only. Sensitive routes need the per-start token; POSTs also need a same-origin Origin header.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadModel, normalizeModel, validateModel, resolveRoot } from "./lib/model.mjs";
import { walk } from "./lib/walk.mjs";
import { createResolver } from "./lib/resolve/index.mjs";
import { findRepos } from "./lib/git.mjs";
import { runAsk, MODEL_RE } from "./lib/ask.mjs";
import { buildReviewPrompt, parseReview } from "./lib/review.mjs";
import { listPrs, buildChange, postReview } from "./lib/prs.mjs";
import { runReplay } from "./replay.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".webm": "video/webm", ".mp4": "video/mp4", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };
const WATCH_IGNORE = new Set(["node_modules", ".git", ".codemap", ".spec-kit", "dist", "build", "coverage", "target", "out", ".next", ".turbo", "vendor"]);
const HASH_RE = /^[0-9a-f]{4,64}$/i; // max 64 = a sha-256 object id
const MAX_BLOB = 2 * 1024 * 1024;

export async function startServer({ model: modelArg, port = 8787, quiet = false } = {}) {
  const modelFile = path.resolve(modelArg ?? path.join(HERE, "model.json"));
  const model = loadModel(modelFile);
  validateModel(model, path.basename(modelFile));
  normalizeModel(model);
  const root = resolveRoot(model, modelFile);
  const outDir = path.dirname(modelFile);
  const htmlFile = path.join(outDir, "codemap.html");
  if (!fs.existsSync(htmlFile)) throw new Error(`${htmlFile} not found. Run: node build.mjs ${modelArg ?? "model.json"}`);

  const token = crypto.randomBytes(24).toString("hex");
  const enabledMark = path.join(outDir, "replay", "enabled"); // opt-in flag written by replay setup
  const repos = findRepos(root);
  let actualPort = port;

  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(path.join(outDir, f), "utf8")); } catch { return null; } };
  const previewCfg = () => readJson("preview.json") ?? {};
  const hostOk = (h) => h === `127.0.0.1:${actualPort}` || h === `localhost:${actualPort}`;
  const originOk = (o) => o === `http://127.0.0.1:${actualPort}` || o === `http://localhost:${actualPort}`;
  const tokenOk = (req) => {
    const t = String(req.headers["x-codemap-token"] ?? "");
    const a = Buffer.from(t), b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  // lazy scan context for PR arrows
  let ctx = null;
  const scanCtx = () => {
    if (ctx) return ctx;
    const { files, meta } = walk(root, { exclude: model.exclude });
    const idx = readJson("index.json") ?? [];
    ctx = { resolver: createResolver({ root, files, meta, includeRoots: model.includeRoots }), placedIds: new Map(idx.filter((n) => n.path).map((n) => [n.path, n.id])) };
    return ctx;
  };
  const prCache = new Map(); // key -> {entry, diffs}

  // ---- helpers -------------------------------------------------------------------------
  const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  const readBody = (req, max = 1_000_000) => new Promise((ok, bad) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > max) { bad(new Error("body too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { bad(new Error("bad JSON")); } });
    req.on("error", bad);
  });
  const ndjson = (res) => {
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
    return (o) => { if (!res.writableEnded) res.write(JSON.stringify(o) + "\n"); };
  };

  function pageHtml() {
    let html = fs.readFileSync(htmlFile, "utf8");
    const pc = previewCfg();
    const preview = { repo: model.name, live: pc.live ?? null, commands: pc.commands ?? {}, enabled: fs.existsSync(enabledMark), stack: false };
    let frame = "'none'";
    try { if (pc.live) frame = new URL(pc.live).origin; } catch {}
    const csp = `default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src ${frame}; object-src 'none'; base-uri 'none'`;
    const attr = (s) => String(s).replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;");
    const tags = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n<meta name="codemap-token" content="${token}">\n<meta name="codemap-preview" content='${attr(JSON.stringify(preview))}'>\n`;
    return html.replace("</title>", () => "</title>\n" + tags);
  }

  // ---- shared file watcher ----------------------------------------------------------------
  const listeners = new Set();
  let watcher = null;
  const timers = new Map();
  function startWatch() {
    if (watcher) return;
    try {
      watcher = fs.watch(root, { recursive: true }, (_ev, name) => {
        if (!name) return;
        const rel = String(name).split(path.sep).join("/");
        if (rel.split("/").some((s) => WATCH_IGNORE.has(s))) return;
        clearTimeout(timers.get(rel));
        timers.set(rel, setTimeout(() => {
          timers.delete(rel);
          const ev = { t: "f", path: rel, ts: Date.now() };
          for (const l of listeners) l(ev);
        }, 400));
      });
      watcher.on("error", () => {});
    } catch { watcher = null; }
  }
  function stopWatch() { if (!listeners.size && watcher) { watcher.close(); watcher = null; } }

  // ---- routes ---------------------------------------------------------------------------------
  const server = http.createServer(async (req, res) => {
    try {
      if (!hostOk(req.headers.host ?? "")) return json(res, 403, { error: "bad host" }); // DNS-rebinding guard
      const url = new URL(req.url, `http://${req.headers.host}`);
      const p = url.pathname;
      const post = req.method === "POST";
      if (req.headers.origin && !originOk(req.headers.origin)) return json(res, 403, { error: "bad origin" });
      const needToken = () => (tokenOk(req) ? true : (json(res, 401, { error: "token required" }), false));
      const needPost = () => {
        if (!needToken()) return false;
        if (!req.headers.origin || !originOk(req.headers.origin)) return (json(res, 403, { error: "origin required" }), false);
        return true;
      };

      // --- public, read-only
      if (req.method === "GET" && p === "/blob") {
        const h = url.searchParams.get("h") ?? "";
        if (!HASH_RE.test(h)) return json(res, 400, { error: "bad hash" });
        for (const r of repos) {
          const size = spawnSync("git", ["cat-file", "-s", h], { cwd: r.dir, encoding: "utf8" });
          if (size.status !== 0) continue;
          if (Number(size.stdout) > MAX_BLOB) return json(res, 413, { error: "too large" });
          const b = spawnSync("git", ["cat-file", "blob", h], { cwd: r.dir, maxBuffer: MAX_BLOB + 1024 });
          if (b.status !== 0) continue;
          if (b.stdout.subarray(0, 8000).includes(0)) return json(res, 413, { error: "binary" });
          res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "max-age=3600" });
          return res.end(b.stdout);
        }
        return json(res, 404, { error: "not found" });
      }
      if (req.method === "GET" && p === "/stack/logs") {
        // opened with window.open (a plain navigation) so no custom headers: read-only, id is an unguessable per-start secret
        return json(res, 404, { error: "no such stack" });
      }
      if (req.method === "GET" && (p === "/" || p === "/codemap.html")) {
        res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-store" });
        return res.end(pageHtml());
      }

      // --- token required
      if (req.method === "GET" && p === "/prs") {
        if (!needToken()) return;
        return json(res, 200, listPrs(root));
      }
      if (req.method === "GET" && p === "/events") {
        if (!needToken()) return;
        const send = ndjson(res);
        send({ t: "hello", ts: Date.now() });
        listeners.add(send);
        startWatch();
        const beat = setInterval(() => send({ t: "p", ts: Date.now() }), 15_000);
        req.on("close", () => { clearInterval(beat); listeners.delete(send); stopWatch(); });
        return;
      }

      // --- token + Origin
      if (post && p === "/ask") {
        if (!needPost()) return;
        const b = await readBody(req);
        if (typeof b.prompt !== "string" || !b.prompt.trim() || b.prompt.length > 30_000) return json(res, 400, { error: "prompt required (max 30k chars)" });
        if (b.model != null && !MODEL_RE.test(String(b.model))) return json(res, 400, { error: "bad model" });
        const send = ndjson(res);
        const job = runAsk({ cwd: root, prompt: b.prompt, model: b.model, long: !!b.long, emit: (e) => { send(e); if (e.t === "done" || e.t === "error") res.end(); } });
        req.on("close", () => { if (!res.writableEnded) job.cancel(); });
        return;
      }
      if (post && p === "/review") {
        if (!needPost()) return;
        const b = await readBody(req);
        if (!Array.isArray(b.changes) || !b.changes.length || b.changes.length > 60) return json(res, 400, { error: "changes required" });
        if (b.model != null && !MODEL_RE.test(String(b.model))) return json(res, 400, { error: "bad model" });
        const diffs = readJson("diffs.json") ?? {};
        const files = [];
        const commits = [];
        let title = "", body = "";
        for (const c of b.changes) {
          const key = String(c.key);
          const pr = prCache.get(key);
          const per = pr ? pr.diffs : diffs[key];
          if (!per) continue;
          if (pr?.entry.meta) { title ||= pr.entry.meta.title ?? ""; commits.push(...(pr.entry.meta.commits ?? [])); }
          else commits.push(String(c.subject ?? "").slice(0, 200));
          for (const [fp, patch] of Object.entries(per)) if (patch && (!b.file || fp === b.file)) files.push({ path: fp, change: key, patch });
        }
        if (b.body) body = String(b.body);
        if (!title) title = String(b.title ?? commits[0] ?? "");
        if (!files.length) return json(res, 404, { error: "no diffs available for those changes" });
        files.sort((x, y) => y.patch.length - x.patch.length);
        const max = b.file ? 8 : 15;
        const prompt = buildReviewPrompt({ title, body, commits, files: files.slice(0, b.file ? 4 : 30), maxComments: max, fileOnly: !!b.file });
        const send = ndjson(res);
        const job = runAsk({ cwd: root, prompt, model: b.model, long: true, emit: (e) => {
          if (e.t === "done") {
            try { send({ t: "review", review: parseReview(e.text, { maxComments: max }) }); send({ t: "done" }); }
            catch (err) { send({ t: "error", message: err.message }); }
            res.end();
          } else if (e.t === "error") { send(e); res.end(); } else send(e);
        } });
        req.on("close", () => { if (!res.writableEnded) job.cancel(); });
        return;
      }
      if (post && p === "/prs/change") {
        if (!needPost()) return;
        const { row } = await readBody(req);
        if (!row || typeof row.repo !== "string" || !["pr", "branch"].includes(row.type)) return json(res, 400, { error: "bad row" });
        const { resolver, placedIds } = scanCtx();
        const built = buildChange({ root, row, resolver, placedIds });
        prCache.set(built.entry.key, { ...built, row });
        return json(res, 200, built);
      }
      if (post && p === "/prs/post-review") { // explicit, user-confirmed. Only route that writes to GitHub; COMMENT reviews only.
        if (!needPost()) return;
        const b = await readBody(req);
        const hit = prCache.get(String(b.key));
        if (!hit?.row || hit.row.type !== "pr") return json(res, 400, { error: "Load the pull request on the map first." });
        if (b.confirm !== true) return json(res, 400, { error: "confirm required" });
        const rv = b.review;
        if (!rv || typeof rv.summary !== "string" || !Array.isArray(rv.comments) || rv.comments.length > 40) return json(res, 400, { error: "bad review" });
        const s = (v, n) => (v == null ? "" : String(v).slice(0, n));
        const comments = rv.comments.map((c) => ({
          path: String(c.path), line: Number(c.line), ...(Number.isInteger(c.endLine) && c.endLine > c.line ? { endLine: c.endLine } : {}), side: c.side === "old" ? "old" : "new",
          kind: s(c.kind, 20), severity: s(c.severity, 20), category: s(c.category, 30), confidence: s(c.confidence, 10), title: s(c.title, 200),
          body: s(c.body, 4000), problem: s(c.problem, 4000), impact: s(c.impact, 2000), fix: s(c.fix, 4000), suggestion: s(c.suggestion, 6000), alternatives: s(c.alternatives, 2000),
        }));
        const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
        const review = {
          verdict: String(rv.verdict), verdictReason: s(rv.verdictReason, 400), summary: rv.summary.slice(0, 4000),
          risks: list(rv.risks, 5).map((r) => ({ level: s(r?.level, 10), text: s(r?.text, 600) })).filter((r) => r.text),
          tests: list(rv.tests, 6).map((t) => s(t, 600)), strengths: list(rv.strengths, 3).map((t) => s(t, 400)),
          comments, diffPaths: hit.diffs,
        };
        try { return json(res, 200, postReview({ root, row: hit.row, review })); }
        catch (e) { return json(res, 502, { error: e.message }); }
      }
      if (post && p.startsWith("/stack")) {
        if (!needPost()) return;
        return json(res, 501, { error: "'Test this out in repo' (isolated stack) is not implemented in this build: the stack spec has not been supplied." });
      }
      if (post && p === "/replay") {
        if (!needPost()) return;
        if (!fs.existsSync(enabledMark)) return json(res, 403, { error: "Replay is not enabled (opt-in flag missing)." });
        const b = await readBody(req);
        const send = ndjson(res);
        try {
          const r = await runReplay({ a: b.a, b: b.b, files: b.files, root, progress: send });
          send({ t: "done", ...r });
        } catch (e) { send({ t: "error", message: e.message }); }
        return res.end();
      }

      // --- static (read-only), no traversal, no dotfiles
      if (req.method === "GET") {
        const rel = decodeURIComponent(p).replace(/^\/+/, "");
        const abs = path.resolve(outDir, rel);
        if (rel && !rel.split("/").some((s) => s.startsWith(".")) && abs.startsWith(outDir + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile() && MIME[path.extname(abs)]) {
          res.writeHead(200, { "content-type": MIME[path.extname(abs)], "cache-control": "no-store" });
          return fs.createReadStream(abs).pipe(res);
        }
      }
      json(res, 404, { error: "not found" });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: e.message });
      else res.end();
    }
  });

  await new Promise((ok, bad) => { server.once("error", bad); server.listen(port, "127.0.0.1", ok); });
  actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}/`;
  if (!quiet) console.log(`Codemap server: ${url}\n  (the page gets a fresh token on every start; Ctrl+C to stop)`);
  return { server, url, port: actualPort, token, close: () => new Promise((ok) => { watcher?.close(); server.close(() => ok()); server.closeAllConnections?.(); }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  let model = null, port = 8787;
  for (let i = 0; i < a.length; i++) { if (a[i] === "--port") port = +a[++i]; else model = a[i]; }
  startServer({ model, port }).catch((e) => { console.error(`codemap serve: ${e.message}`); process.exit(1); });
}
