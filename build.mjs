#!/usr/bin/env node
// Codemap scanner. Reads a model JSON + the real repo, writes codemap.html (+ diffs/source/index JSON).
//   node build.mjs [model.json] [--since <date>] [--no-diffs] [--diff-cap <kb>] [--no-source]
//                  [--source-kb <n>] [--no-history] [--turns <n>] [--out <dir>] [--share] [--from-hook]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadModel, validateModel, normalizeModel, resolveRoot } from "./lib/model.mjs";
import { walk, IMPORT_LANGS } from "./lib/walk.mjs";
import { createResolver } from "./lib/resolve/index.mjs";
import { detectTables, codeTableEdges } from "./lib/db.mjs";
import { placeFiles, nameFiles } from "./lib/place.mjs";
import { fileSummary, noteFor, nextSummary } from "./lib/summary.mjs";
import { readHistory, readTurns } from "./lib/git.mjs";
import { redact, deepRedact } from "./lib/redact.mjs";
import { globToRegex } from "./lib/glob.mjs";
import { dirname } from "./lib/util.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const a = { model: null, history: true, diffs: true, source: true, sourceKb: 3072, diffCap: 3072, turns: 200, since: null, out: null, share: false, fromHook: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const val = () => argv[++i];
    if (x === "--since") a.since = val();
    else if (x === "--no-diffs") a.diffs = false;
    else if (x === "--diff-cap") a.diffCap = +val();
    else if (x === "--no-source") a.source = false;
    else if (x === "--source-kb") a.sourceKb = +val();
    else if (x === "--no-history") a.history = false;
    else if (x === "--turns") a.turns = +val();
    else if (x === "--out") a.out = val();
    else if (x === "--share") a.share = true;
    else if (x === "--from-hook") a.fromHook = true;
    else if (x.startsWith("-")) throw new Error(`unknown flag ${x}`);
    else a.model = x;
  }
  return a;
}

const DECL = {
  js: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var|abstract class)\s+\w+/,
  jvm: /^\s*(?:public|private|protected|internal|abstract|final|open|data|sealed|static|fun|class|interface|enum|object)\b.*[({]\s*$/,
  apex: /^\s*(?:public|private|global|protected|static|virtual|abstract|with sharing|without sharing)\b.*[({]\s*$/,
  py: /^(?:async\s+)?(?:def|class)\s+\w+/,
  go: /^(?:func|type|var|const)\s+/,
  rust: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod|const|static|type)\b/,
  c: /^[A-Za-z_][\w\s*&:<>,]*\s+\**\w+\s*\([^;]*$|^\s*(?:struct|class|enum|typedef|#define)\b/,
  sql: /^\s*CREATE\s+/i,
  prisma: /^\s*(?:model|enum)\s+\w+/,
};
const outline = (text, lang) => {
  const re = DECL[lang] ?? DECL.js;
  return text.split("\n").filter((l) => re.test(l)).slice(0, 40).join("\n");
};

export function build(opts) {
  const t0 = Date.now();
  const modelFile = path.resolve(opts.model ?? path.join(HERE, "model.json"));
  const model = loadModel(modelFile);
  validateModel(model, path.basename(modelFile));
  normalizeModel(model);
  const root = resolveRoot(model, modelFile);
  if (!fs.existsSync(root)) throw new Error(`repo root not found: ${root}`);
  const outDir = path.resolve(opts.out ?? path.dirname(modelFile));
  fs.mkdirSync(outDir, { recursive: true });

  // 1. scan the repo
  const { files, meta } = walk(root, { exclude: model.exclude });
  const resolver = createResolver({ root, files, meta, includeRoots: model.includeRoots });
  const byRel = new Map(files.map((f) => [f.rel, f]));

  // 2. placement
  const { placed, unplaced } = placeFiles(model.tree, files);
  const idOf = (rel) => `f:${rel}`;
  const placedIds = new Map([...placed.keys()].map((r) => [r, idOf(r)]));

  // 3. DB tables
  const tables = detectTables(files);
  const dsNode = (() => {
    let hit = null;
    const w = (n) => {
      if (!hit && n.kind === "datastore" && n.tables) hit = n;
      n.children.forEach(w);
    };
    w(model.tree);
    return hit;
  })();
  const warnings = [];
  if (tables.length && !dsNode) warnings.push(`${tables.length} DB table(s) detected but no datastore node has "tables": true`);

  // 4. file nodes
  const ids = new Map();
  const index = (n) => {
    ids.set(n.id, n);
    n.children.forEach(index);
  };
  index(model.tree);
  const fileNodes = new Map();
  const summaryOpts = { summaryIgnore: model.summaryIgnore };
  const walkNodes = (n) => {
    n.children.forEach(walkNodes);
    if (!n._files) return;
    const names = nameFiles(n._files);
    for (const f of n._files) {
      const summary =
        noteFor(f.rel, model.notes) ||
        fileSummary(f.text, f.lang, summaryOpts) ||
        (model.framework === "next" ? nextSummary(f.rel) : "") ||
        "";
      const node = { id: idOf(f.rel), kind: "file", name: names.get(f.rel), summary: redact(summary), path: f.rel, lang: f.lang, children: [] };
      fileNodes.set(f.rel, node);
      n.children.push(node);
    }
  };
  walkNodes(model.tree);

  if (dsNode && tables.length) {
    const own = dsNode.children.filter((c) => c.kind === "file");
    if (own.length) {
      dsNode.children = dsNode.children.filter((c) => c.kind !== "file");
      dsNode.children.push({ id: `${dsNode.id}:schema`, kind: "group", name: "schema code", summary: "Files that define the database schema", children: own });
    }
    for (const t of tables)
      dsNode.children.push({
        id: `t:${t.name}`, kind: "table", name: t.name, summary: "", children: [],
        table: { columns: t.columns.map((c) => ({ name: c.name, type: c.type, pk: !!c.pk, fk: !!c.fk })) },
      });
  }

  // 5. edges
  const edgeMap = new Map();
  const addEdge = (s, t, w = 1, extra = {}) => {
    if (!s || !t || s === t) return;
    const k = `${s}\u0000${t}`;
    const cur = edgeMap.get(k);
    if (!cur) edgeMap.set(k, { s, t, w, ...extra });
    else {
      cur.w = Math.max(cur.w, w);
      Object.assign(cur, extra);
    }
  };
  const externals = [];
  const wn = (n) => {
    if (n.kind === "external" && n.detect) externals.push({ node: n, pk: (n.detect.packages ?? []).map(globToRegex), hosts: (n.detect.hosts ?? []).map((r) => new RegExp(r, "i")), text: (n.detect.text ?? []).map((r) => new RegExp(r, "i")), label: n.detect.label });
    n.children.forEach(wn);
  };
  wn(model.tree);
  const labelRules = (model.labels ?? []).map((l) => ({ ...l, f: l.from ? globToRegex(l.from) : null, t: l.to ? globToRegex(l.to) : null }));
  const labelFor = (fromRel, toRel, text) => labelRules.find((r) => (!r.f || r.f.test(fromRel)) && (!r.t || r.t.test(toRel)) && (!r.contains || text.includes(r.contains)))?.label;

  const importedBy = new Map();
  const apiRoutes = new Map();
  if (model.framework === "next")
    for (const f of files) {
      const m = f.rel.match(/(?:^|\/)app\/api\/(.*)\/route\.[jt]sx?$/);
      if (m) apiRoutes.set("/api/" + m[1], f.rel);
    }
  const routeRegexes = [...apiRoutes].map(([r, rel]) => [new RegExp("^" + r.replace(/\[\.\.\.\w+\]/g, ".+").replace(/\[\w+\]/g, "[^/]+").replace(/[.*+?^${}()|\\]/g, (c) => (c === "[" || c === "]" ? c : "\\" + c)) + "$"), rel]);

  for (const f of files) {
    if (!placed.has(f.rel) || !IMPORT_LANGS.has(f.lang)) continue;
    const { local, external } = resolver.scan(f.rel, f.text, f.lang);
    for (const to of local) {
      if (!placed.has(to)) continue;
      addEdge(idOf(f.rel), idOf(to), 1, { l: labelFor(f.rel, to, f.text), k: "import" });
      importedBy.set(to, (importedBy.get(to) ?? 0) + 1);
    }
    for (const ex of externals) {
      let hit = [...external].some((p) => ex.pk.some((re) => re.test(p)));
      if (!hit && ex.hosts.length) for (const m of f.text.matchAll(/https?:\/\/([\w.-]+)/g)) if (ex.hosts.some((re) => re.test(m[1]))) hit = true;
      if (!hit && ex.text.some((re) => re.test(f.text))) hit = true;
      if (hit) addEdge(idOf(f.rel), ex.node.id, 1, { l: ex.label, k: "external" });
    }
    if (model.framework === "next" && routeRegexes.length)
      for (const m of f.text.matchAll(/fetch\(\s*[`'"](\/api\/[^`'"?]*)/g)) {
        const p = m[1].replace(/\$\{[^}]*\}/g, "x").replace(/\/$/, "");
        const hit = routeRegexes.find(([re]) => re.test(p));
        if (hit && placed.has(hit[1])) addEdge(idOf(f.rel), idOf(hit[1]), 1, { l: "fetch", k: "fetch" });
      }
  }
  if (dsNode) {
    for (const e of codeTableEdges(files, tables)) if (placed.has(e.file)) addEdge(idOf(e.file), `t:${e.table}`, 1, { l: labelFor(e.file, "t:" + e.table, byRel.get(e.file)?.text ?? ""), k: "table" });
    for (const t of tables) for (const r of t.refs) addEdge(`t:${t.name}`, `t:${r.to}`, 1, { l: "FK", k: "fk", col: r.col });
  }
  // manual links
  const resolveEnd = (v) => {
    if (ids.has(v)) return [v];
    if (placed.has(v)) return [idOf(v)];
    if (/[*?{]/.test(v)) {
      const re = globToRegex(v);
      return [...placed.keys()].filter((r) => re.test(r)).map(idOf);
    }
    return [];
  };
  for (const l of model.links ?? []) {
    const from = resolveEnd(l.from);
    const to = resolveEnd(l.to);
    if (!from.length || !to.length) warnings.push(`link ${l.from} -> ${l.to} matched nothing`);
    for (const s of from) for (const t of to) addEdge(s, t, l.weight ?? 10, { l: l.label, k: "manual" });
  }
  const edges = [...edgeMap.values()].map((e) => {
    const o = { from: e.s, to: e.t, w: e.w };
    if (e.l) o.label = e.l;
    if (e.k) o.kind = e.k;
    if (e.col) o.col = e.col;
    return o;
  });

  // 6. history
  let history = { commits: [], repos: [], diffs: {} };
  if (opts.history) {
    history = readHistory({ root, placed: placedIds, resolver, since: opts.since, noDiffs: !opts.diffs, diffCap: opts.diffCap * 1024 });
  }
  const turns = opts.history ? readTurns(root, opts.turns) : [];

  // 7. source for "ask"
  let source = null;
  if (opts.source && model.source !== false) {
    source = {};
    const deg = new Map();
    for (const e of edges) {
      deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
      deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    }
    const order = [...fileNodes.values()].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0));
    let used = 0;
    const budget = opts.sourceKb * 1024;
    for (const n of order) {
      const f = byRel.get(n.path);
      let text = redact(f.text.slice(0, 100 * 1024));
      if (used + text.length <= budget) used += text.length;
      else text = outline(text, f.lang);
      source[n.path] = text;
    }
  }

  // 8. assemble + write
  const editorUrl = opts.share ? false : model.editorUrl === undefined ? "vscode://file/{path}:{line}" : model.editorUrl || false;
  const clean = (n) => {
    const o = { id: n.id, kind: n.kind, name: n.name, summary: n.summary };
    for (const k of ["quiet", "path", "lang", "table"]) if (n[k] !== undefined) o[k] = n[k];
    if (n.tables) o.tables = true;
    o.children = n.children.map(clean);
    return o;
  };
  const counts = { files: fileNodes.size, edges: edges.length, tables: tables.length, commits: history.commits.length, unplaced: unplaced.length, languages: {} };
  for (const f of files) counts.languages[f.lang] = (counts.languages[f.lang] ?? 0) + 1;
  const data = deepRedact({
    name: model.name,
    theme: model.theme ?? "auto",
    editorUrl,
    rootAbs: editorUrl ? root : undefined,
    open: model.open ?? [],
    tree: clean(model.tree),
    edges,
    history: history.commits,
    turns,
    counts,
  });

  const jsonScript = (v) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const template = fs.readFileSync(path.join(HERE, "viewer.html"), "utf8");
  const elk = fs.readFileSync(path.join(HERE, "vendor", "elk.bundle.js"), "utf8").replace(/<\/script/gi, "<\\/script");
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const html = template
    .replace("<!--CODEMAP:TITLE-->", () => esc(`${model.name} · Codemap`))
    .replace("<!--CODEMAP:ELK-->", () => `<script>${elk}</script>`)
    .replace("<!--CODEMAP:DATA-->", () => `<script id="codemap-data" type="application/json">${jsonScript(data)}</script>`);
  const write = (name, s) => fs.writeFileSync(path.join(outDir, name), s);
  write("codemap.html", html);

  const indexJson = [];
  const idx = (n, trail) => {
    indexJson.push({ id: n.id, kind: n.kind, name: n.name, path: n.path ?? null, parent: trail });
    n.children.forEach((c) => idx(c, n.id));
  };
  idx(data.tree, null);
  write("index.json", JSON.stringify(indexJson, null, 1));

  const diffs = deepRedact(history.diffs);
  if (Object.keys(diffs).length) {
    write("diffs.json", JSON.stringify(diffs));
    write("diffs.js", `window.__CODEMAP_DIFFS=${JSON.stringify(diffs).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};`);
  } else for (const f of ["diffs.json", "diffs.js"]) fs.rmSync(path.join(outDir, f), { force: true });
  if (source) {
    const sj = JSON.stringify(deepRedact(source));
    write("source.json", sj);
    write("source.js", `window.__CODEMAP_SOURCE=${sj.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};`); // file:// cannot fetch JSON, so the viewer loads this by script tag
  } else for (const f of ["source.json", "source.js"]) fs.rmSync(path.join(outDir, f), { force: true });

  const outCount = history.commits.reduce((n, c) => n + c.out, 0);
  const summary = { ...counts, unplacedFiles: unplaced, outOfMapChanges: outCount, warnings, root: undefined, seconds: +((Date.now() - t0) / 1000).toFixed(2) };
  if (!opts.fromHook) write("build-summary.json", JSON.stringify(summary, null, 2));
  return { summary, outDir, htmlPath: path.join(outDir, "codemap.html"), unplaced, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = build(parseArgs(process.argv.slice(2)));
    const s = r.summary;
    console.log(`Codemap built: ${r.htmlPath}`);
    console.log(`  ${s.files} files · ${s.edges} arrows · ${s.tables} tables · ${s.commits} commits (${s.outOfMapChanges} out-of-map file changes) · ${s.seconds}s`);
    console.log(`  languages: ${Object.entries(s.languages).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
    if (r.unplaced.length) {
      console.log(`  UNPLACED (${r.unplaced.length}) — no model rule claims these:`);
      r.unplaced.slice(0, 40).forEach((p) => console.log(`    ${p}`));
      if (r.unplaced.length > 40) console.log(`    ... and ${r.unplaced.length - 40} more (see build-summary.json)`);
    }
    r.warnings.forEach((w) => console.log(`  warning: ${w}`));
  } catch (e) {
    console.error(`codemap: ${e.message}`);
    process.exit(1);
  }
}
