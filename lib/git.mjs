// Git history. Only ever runs `git` through spawnSync with an argument array (never a shell string).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { posix, dirname } from "./util.mjs";
import { langOf, IMPORT_LANGS } from "./walk.mjs";

export function git(cwd, args, input) {
  return spawnSync("git", args, { cwd, input, maxBuffer: 1 << 30, encoding: input instanceof Buffer ? "buffer" : undefined });
}
const gitText = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 30 });
  return r.status === 0 ? r.stdout : null;
};

/** Repos at/below root: root itself (if a repo) plus nested repos (e.g. backend/ + frontend/). */
export function findRepos(root) {
  const repos = [];
  const rec = (dir, depth) => {
    if (fs.existsSync(path.join(dir, ".git"))) repos.push({ dir, prefix: posix(path.relative(root, dir)) });
    if (depth >= 3) return;
    let ents = [];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith(".") || ["node_modules", "dist", "build", "target", "vendor"].includes(e.name)) continue;
      rec(path.join(dir, e.name), depth + 1);
    }
  };
  rec(root, 0);
  return repos;
}

// ---- log ---------------------------------------------------------------------
// Field order (see DECISIONS.md): hash, short hash, author, ISO date, subject
const FMT = "%x1e%H%x1f%h%x1f%an%x1f%aI%x1f%s";

function renamedTo(p) {
  const brace = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) return (brace[1] + brace[3] + brace[4]).replace(/\/\//g, "/");
  const arrow = p.match(/^(.*) => (.*)$/);
  return arrow ? arrow[2] : p;
}

export function parseLog(out) {
  const commits = [];
  for (const rec of out.split("\x1e").slice(1)) {
    const nl = rec.indexOf("\n");
    const [hash, short, author, date, ...subj] = (nl < 0 ? rec : rec.slice(0, nl)).split("\x1f");
    const c = { hash, short, author, date, subject: subj.join("\x1f"), files: [] };
    for (const line of (nl < 0 ? "" : rec.slice(nl + 1)).split("\n")) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (m) c.files.push({ path: renamedTo(m[3]), add: m[1] === "-" ? 0 : +m[1], del: m[2] === "-" ? 0 : +m[2], status: "M" });
      else if (/^ create mode/.test(line)) {
        const f = c.files.find((x) => x.path === line.replace(/^ create mode \d+ /, ""));
        if (f) f.status = "A";
      } else if (/^ delete mode/.test(line)) {
        const f = c.files.find((x) => x.path === line.replace(/^ delete mode \d+ /, ""));
        if (f) f.status = "D";
      } else if (/^ rename /.test(line)) {
        const f = c.files.find((x) => x.path === renamedTo(line.replace(/^ rename /, "").replace(/ \(\d+%\)$/, "")));
        if (f) f.status = "R";
      }
    }
    commits.push(c);
  }
  return commits;
}

export function readLog(dir, { limit, since }) {
  const args = ["log", "--first-parent", "--diff-merges=first-parent", "-M", `--format=${FMT}`, "--numstat", "--summary", `-n${limit}`];
  if (since) args.push(`--since=${since}`);
  const out = gitText(dir, args);
  return out ? parseLog(out) : [];
}

// ---- blobs: one cat-file --batch per repo -----------------------------------------
export function batchBlobs(dir, specs) {
  const res = new Map();
  if (!specs.length) return res;
  const r = git(dir, ["cat-file", "--batch"], Buffer.from(specs.join("\n") + "\n"));
  if (r.status !== 0) return res;
  const buf = r.stdout;
  let pos = 0;
  for (const spec of specs) {
    const eol = buf.indexOf(10, pos);
    if (eol < 0) break;
    const header = buf.toString("utf8", pos, eol);
    pos = eol + 1;
    const m = header.match(/^\S+ (\w+) (\d+)$/);
    if (!m) continue; // "<spec> missing"
    const size = +m[2];
    if (m[1] === "blob") res.set(spec, buf.toString("utf8", pos, pos + size));
    pos += size + 1;
  }
  return res;
}

// ---- patches -------------------------------------------------------------------------
export function splitPatch(patch) {
  const out = new Map();
  const parts = patch.split(/^diff --git /m).slice(1);
  for (const p of parts) {
    const head = p.match(/^a\/(.*?) b\/(.*)\n/);
    if (!head) continue;
    const file = head[2];
    const at = p.search(/^@@ /m);
    const idx = p.match(/^index ([0-9a-f]+\.\.[0-9a-f]+)/m);
    const body = at < 0 ? (/^Binary files|GIT binary patch/m.test(p) ? "" : p.slice(head[0].length)) : p.slice(at);
    // keep the blob ids ("index old..new") as a first line: the viewer uses them to fetch whole files
    out.set(file, (idx && body ? `index ${idx[1]}\n` : "") + body.replace(/\n$/, ""));
  }
  return out;
}

const PER_FILE_CAP = 30_000;

/**
 * Build history. `placed` maps repo-root-relative path -> node id.
 * `resolver.scan(rel, text, lang)` is used on before/after blobs to count arrows added/removed.
 */
export function readHistory({ root, placed, resolver, limit = 100, since, noDiffs, diffCap = 3 * 1024 * 1024 }) {
  const repos = findRepos(root);
  const all = [];
  const diffs = {};
  let diffBytes = 0;
  for (const repo of repos) {
    const commits = readLog(repo.dir, { limit, since });
    const pre = (p) => (repo.prefix ? `${repo.prefix}/${p}` : p);
    // arrows: batch every before/after blob in ONE cat-file call for this repo
    const specs = [];
    for (const c of commits)
      for (const f of c.files) {
        const lang = langOf(f.path);
        if (!lang || !IMPORT_LANGS.has(lang) || !placed.has(pre(f.path))) continue;
        specs.push(`${c.hash}:${f.path}`, `${c.hash}^:${f.path}`);
      }
    const blobs = batchBlobs(repo.dir, specs);
    for (const c of commits) {
      const entry = { hash: c.hash, short: c.short, author: c.author, date: c.date, subject: c.subject, repo: repo.prefix, files: [], out: 0, arrows: { add: [], rem: [] } };
      for (const f of c.files) {
        const rel = pre(f.path);
        const id = placed.get(rel);
        if (!id) {
          entry.out++;
          continue;
        }
        entry.files.push({ id, path: rel, add: f.add, del: f.del, status: f.status });
        const lang = langOf(f.path);
        if (!lang || !IMPORT_LANGS.has(lang)) continue;
        const after = blobs.get(`${c.hash}:${f.path}`) ?? "";
        const before = blobs.get(`${c.hash}^:${f.path}`) ?? "";
        const a = resolver.scan(rel, after, lang).local;
        const b = resolver.scan(rel, before, lang).local;
        for (const t of a) if (!b.has(t) && placed.has(t)) entry.arrows.add.push([id, placed.get(t)]);
        for (const t of b) if (!a.has(t) && placed.has(t)) entry.arrows.rem.push([id, placed.get(t)]);
      }
      if (!noDiffs && diffBytes < diffCap) {
        const show = gitText(repo.dir, ["show", "--format=", "-M", "--no-color", "-U3", "--diff-merges=first-parent", c.hash]);
        if (show) {
          const per = {};
          for (const [file, body] of splitPatch(show)) {
            if (!placed.has(pre(file))) continue;
            let t = body;
            if (t.length > PER_FILE_CAP) t = t.slice(0, PER_FILE_CAP) + "\n... (diff truncated)";
            if (diffBytes + t.length > diffCap) continue;
            diffBytes += t.length;
            per[pre(file)] = t;
          }
          if (Object.keys(per).length) diffs[c.hash] = per;
        }
      }
      all.push(entry);
    }
  }
  all.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { commits: all.slice(0, Math.max(limit, 300)), diffs, repos: repos.map((r) => r.prefix || ".") };
}

/** Optional Claude-turns row: .git/codemap-turns.json (written by turnhook.mjs, not part of the core). */
export function readTurns(root, max = 200) {
  const f = path.join(root, ".git", "codemap-turns.json");
  try {
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const list = Array.isArray(j) ? j : j.turns ?? [];
    return list.slice(-max).reverse();
  } catch {
    return [];
  }
}
