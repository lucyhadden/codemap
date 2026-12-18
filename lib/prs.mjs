// PR panel support. Read-only against the user's checkout:
//  - PR heads are fetched only into refs/codemap/pr/*  (never branches, stash, worktree or other refs)
//  - `git stash create` makes a commit object without touching the working tree or the stash list
//  - the ONLY thing that writes to GitHub is postReview(), called only from an explicit user click + confirm
//    in the viewer. It always uses event COMMENT (never approve / request changes).
import { spawnSync } from "node:child_process";
import { findRepos, batchBlobs, splitPatch } from "./git.mjs";
import { langOf, IMPORT_LANGS } from "./walk.mjs";
import { commentMarkdown, reviewMarkdown, hunkOf } from "./review.mjs";

const run = (cwd, cmd, args, opts = {}) => spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 30, timeout: 60_000, ...opts });
const git = (cwd, args) => run(cwd, "git", args);
const out = (r) => (r.status === 0 ? r.stdout.trim() : null);

const PER_FILE_CAP = 30_000;
const TOTAL_CAP = 3 * 1024 * 1024;

export function parseNameStatus(z) {
  const t = z.split("\0");
  const res = [];
  for (let i = 0; i < t.length && t[i]; ) {
    const st = t[i++];
    if (st[0] === "R" || st[0] === "C") res.push({ status: "R", old: t[i++], path: t[i++] });
    else res.push({ status: st[0], path: t[i++] });
  }
  return res;
}
export function parseNumstat(z) {
  const t = z.split("\0");
  const res = new Map();
  for (let i = 0; i < t.length && t[i] !== undefined && t[i] !== ""; ) {
    const m = t[i++].match(/^(\d+|-)\t(\d+|-)\t(.*)$/s);
    if (!m) continue;
    let p = m[3];
    if (p === "") {
      i++; // old name
      p = t[i++];
    }
    res.set(p, { add: m[1] === "-" ? 0 : +m[1], del: m[2] === "-" ? 0 : +m[2] });
  }
  return res;
}

/** Generic "change between": name-status + numstat + full patch, correlated by path, with size caps. */
export function changeBetween(dir, base, head) {
  const range = `${base}...${head}`;
  const ns = git(dir, ["diff", "--name-status", "-z", "-M", range]);
  const nu = git(dir, ["diff", "--numstat", "-z", "-M", range]);
  const pa = git(dir, ["diff", "--no-color", "-U3", "-M", range]);
  if (ns.status !== 0) throw new Error((ns.stderr || "git diff failed").trim());
  const stats = parseNumstat(nu.stdout ?? "");
  const patches = splitPatch(pa.stdout ?? "");
  let used = 0;
  return parseNameStatus(ns.stdout).map((f) => {
    let patch = patches.get(f.path) ?? "";
    if (patch.length > PER_FILE_CAP) patch = patch.slice(0, PER_FILE_CAP) + "\n... (diff truncated)";
    if (used + patch.length > TOTAL_CAP) patch = "";
    used += patch.length;
    const s = stats.get(f.path) ?? { add: 0, del: 0 };
    return { ...f, ...s, patch };
  });
}

/** Turn a change into the same entry shape the timeline uses. */
export function toEntry({ key, short, subject, author, date, repoPrefix, base, head, dir, files, resolver, placedIds, meta }) {
  const pre = (p) => (repoPrefix ? `${repoPrefix}/${p}` : p);
  // outside: changed files the map has no box for (docs, Markdown, dot-folders). The walkthrough still shows their diffs.
  const entry = { hash: key, key, short, author, date, subject, repo: repoPrefix, files: [], out: 0, outside: [], arrows: { add: [], rem: [] }, meta };
  const diffs = {};
  const specs = [];
  for (const f of files) {
    const lang = langOf(f.path);
    if (lang && IMPORT_LANGS.has(lang) && placedIds.has(pre(f.path))) specs.push(`${head}:${f.path}`, `${base}:${f.old ?? f.path}`);
  }
  const blobs = resolver ? batchBlobs(dir, specs) : new Map();
  for (const f of files) {
    const rel = pre(f.path);
    const id = placedIds.get(rel);
    if (!id) {
      entry.out++;
      if (entry.outside.length < 40) { entry.outside.push({ path: rel, add: f.add, del: f.del, status: f.status }); diffs[rel] = f.patch; }
      continue;
    }
    entry.files.push({ id, path: rel, add: f.add, del: f.del, status: f.status });
    diffs[rel] = f.patch;
    const lang = langOf(f.path);
    if (resolver && lang && IMPORT_LANGS.has(lang)) {
      const a = resolver.scan(rel, blobs.get(`${head}:${f.path}`) ?? "", lang).local;
      const b = resolver.scan(rel, blobs.get(`${base}:${f.old ?? f.path}`) ?? "", lang).local;
      for (const t of a) if (!b.has(t) && placedIds.has(t)) entry.arrows.add.push([id, placedIds.get(t)]);
      for (const t of b) if (!a.has(t) && placedIds.has(t)) entry.arrows.rem.push([id, placedIds.get(t)]);
    }
  }
  return { entry, diffs };
}

// ---- listing -------------------------------------------------------------------------
function defaultBase(dir) {
  for (const b of ["dev", "main", "master"]) {
    for (const ref of [`origin/${b}`, b]) if (git(dir, ["rev-parse", "--verify", "-q", ref]).status === 0) return ref;
  }
  return null;
}

export function listPrs(root) {
  const repos = findRepos(root);
  const rows = [];
  const problems = [];
  for (const repo of repos) {
    const label = repo.prefix || ".";
    let prs = [];
    const gh = run(repo.dir, "gh", ["pr", "list", "--state", "open", "--limit", "30", "--json", "number,title,headRefName,baseRefName,author,url,isDraft,updatedAt"]);
    if (gh.status === 0) {
      try {
        prs = JSON.parse(gh.stdout || "[]");
      } catch {}
    } else problems.push(`${label}: ${gh.error ? "gh CLI not found" : (gh.stderr || "gh pr list failed").trim().split("\n")[0]}`);
    for (const p of prs)
      rows.push({ type: "pr", repo: label, number: p.number, title: p.title, branch: p.headRefName, base: p.baseRefName, author: p.author?.login ?? "", url: p.url, draft: !!p.isDraft, updatedAt: p.updatedAt });

    const branch = out(git(repo.dir, ["rev-parse", "--abbrev-ref", "HEAD"]));
    if (branch && branch !== "HEAD") {
      const own = prs.find((p) => p.headRefName === branch);
      const base = own ? `origin/${own.baseRefName}` : defaultBase(repo.dir);
      const baseOk = base && git(repo.dir, ["rev-parse", "--verify", "-q", base]).status === 0 ? base : defaultBase(repo.dir);
      const ahead = baseOk ? Number(out(git(repo.dir, ["rev-list", "--count", `${baseOk}..HEAD`])) || 0) : 0;
      const dirty = (out(git(repo.dir, ["status", "--porcelain", "--untracked-files=no"])) || "").length > 0;
      if (ahead > 0 || dirty) rows.push({ type: "branch", repo: label, branch, base: baseOk, ahead, dirty, title: `Your branch: ${branch}` });
    }
  }
  return { rows, problems };
}

// ---- change for one row ------------------------------------------------------------------
export function buildChange({ root, row, resolver, placedIds }) {
  const repo = findRepos(root).find((r) => (r.prefix || ".") === row.repo);
  if (!repo) throw new Error("Unknown repo");
  const dir = repo.dir;
  const prefix = repo.prefix;
  if (row.type === "pr") {
    if (!Number.isInteger(row.number) || row.number < 1) throw new Error("Bad PR number");
    const ref = `refs/codemap/pr/${row.number}`;
    const f = git(dir, ["fetch", "--quiet", "origin", `+pull/${row.number}/head:${ref}`]);
    if (f.status !== 0) throw new Error(`Could not fetch PR #${row.number}: ${(f.stderr || "").trim().split("\n")[0]}`);
    const baseRef = `origin/${String(row.base || "main").replace(/[^\w./-]/g, "")}`;
    const files = changeBetween(dir, baseRef, ref);
    const subjects = (out(git(dir, ["log", "--format=%s", `${baseRef}..${ref}`, "-n", "40"])) || "").split("\n").filter(Boolean);
    const sha = out(git(dir, ["rev-parse", "--short", ref])) ?? "";
    return toEntry({ key: `pr:${prefix || "."}:${row.number}`, short: `#${row.number}`, subject: row.title, author: row.author, date: row.updatedAt ?? "", repoPrefix: prefix, base: baseRef, head: ref, dir, files, resolver, placedIds, meta: { title: row.title, url: row.url, commits: subjects, sha } });
  }
  // own branch: committed work plus uncommitted tracked changes, via a stash *commit object* (no stash entry, no worktree change)
  const base = row.base;
  if (!base) throw new Error("No base branch found (looked for dev, main, master).");
  let head = "HEAD";
  if (row.dirty) {
    const s = out(git(dir, ["stash", "create"]));
    if (s) head = s;
  }
  const files = changeBetween(dir, base, head);
  const subjects = (out(git(dir, ["log", "--format=%s", `${base}..HEAD`, "-n", "40"])) || "").split("\n").filter(Boolean);
  return toEntry({ key: `branch:${prefix || "."}:${row.branch}`, short: row.dirty ? "wip" : "branch", subject: row.title, author: "you", date: new Date().toISOString(), repoPrefix: prefix, base, head, dir, files, resolver, placedIds, meta: { title: row.title, commits: subjects } });
}

// ---- post a review to GitHub (explicit, user-confirmed; COMMENT only) ----------------------------
export const BODY_MAX = 60_000; // GitHub rejects a review body over 65,536 characters
/** Review text plus folded comments, cut to fit GitHub's limit with a note saying so. */
export function fitBody(head, extra) {
  const full = head + (extra ? `\n\n${extra}` : "");
  if (full.length <= BODY_MAX) return full;
  const note = "\n\n_…cut to fit GitHub's size limit. Copy the full review from Codemap._";
  return full.slice(0, BODY_MAX - note.length).replace(/\n[^\n]*$/, "") + note;
}
export function postReview({ root, row, review, gh = process.env.CODEMAP_GH_BIN || "gh" }) {
  if (!row || row.type !== "pr" || !Number.isInteger(row.number)) throw new Error("Only pull requests can be posted to GitHub.");
  const repo = findRepos(root).find((r) => (r.prefix || ".") === row.repo);
  if (!repo) throw new Error("Unknown repo");
  const sha = out(git(repo.dir, ["rev-parse", `refs/codemap/pr/${row.number}`]));
  if (!sha) throw new Error("Load the PR on the map first.");
  const patches = review.diffPaths ?? {};
  const files = new Set(Object.keys(patches));
  const inline = [], loose = [];
  const where = (c, end) => `\`${c.path}:${c.line}${end ? "-" + end : ""}\``;
  for (const c of review.comments ?? []) {
    const ok = typeof c.path === "string" && Number.isInteger(c.line) && c.line > 0 && (!files.size || files.has(c.path));
    const patch = patches[c.path];
    const side = c.side === "old" ? "old" : "new";
    const h = ok && patch != null ? hunkOf(patch, side, c.line) : ok ? 0 : -1; // without the patch, trust the line
    if (h < 0) { loose.push(`- ${where(c, c.endLine)}: ${commentMarkdown(c, { suggestionBlock: false })}`); continue; } // outside the diff: only this comment goes in the review text
    const gs = side === "old" ? "LEFT" : "RIGHT";
    const range = Number.isInteger(c.endLine) && c.endLine > c.line && (patch == null || hunkOf(patch, side, c.endLine) === h); // GitHub needs both ends in one hunk
    if (range) inline.push({ path: c.path, start_line: c.line, start_side: gs, line: c.endLine, side: gs, body: commentMarkdown(c), where: where(c, c.endLine), plain: commentMarkdown(c, { suggestionBlock: false }) });
    else { // a range GitHub can't anchor falls back to its first line; its replacement code no longer fits one line, so it isn't offered as a suggestion
      const one = c.endLine ? { ...c, endLine: undefined } : c;
      const body = commentMarkdown(one, { suggestionBlock: !c.endLine });
      inline.push({ path: c.path, line: c.line, side: gs, body, where: where(c, c.endLine), plain: commentMarkdown(c, { suggestionBlock: false }) });
    }
  }
  const head = `${reviewMarkdown(review, { heading: false })}\n\n_Suggested verdict: ${String(review.verdict || "comment").replace("_", " ")}. Drafted by Claude via Codemap and posted by the reviewer._`;
  const send = (comments, extra) => run(repo.dir, gh, ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${row.number}/reviews`, "--input", "-"], {
    input: JSON.stringify({ commit_id: sha, event: "COMMENT", body: fitBody(head, extra), comments: comments.map(({ where, plain, ...c }) => c) }),
  });
  let r = send(inline, loose.join("\n\n"));
  let folded = false;
  if (r.status !== 0 && inline.length) { // GitHub still refused an inline comment: retry with everything in the review text
    folded = true;
    r = send([], [...loose, ...inline.map((c) => `- ${c.where}: ${c.plain}`)].join("\n\n"));
  }
  if (r.status !== 0) throw new Error((r.error ? "gh CLI not found" : (r.stderr || "gh api failed").trim().split("\n")[0]));
  let url = row.url || "";
  try { url = JSON.parse(r.stdout).html_url || url; } catch {}
  return { url, inline: folded ? 0 : inline.length, folded: folded ? inline.length + loose.length : loose.length };
}
