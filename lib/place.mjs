// File placement (first matching leaf rule in tree order) and file naming inside a group.
import { globToRegex } from "./glob.mjs";
import { basename, stem } from "./util.mjs";

export function placeFiles(tree, files) {
  const rules = [];
  const walk = (n) => {
    if (n.paths?.length) rules.push({ node: n, res: n.paths.map(globToRegex) });
    n.children.forEach(walk);
  };
  walk(tree);
  const placed = new Map(); // rel -> node
  const unplaced = [];
  for (const f of files) {
    const hit = rules.find((r) => r.res.some((re) => re.test(f.rel)));
    if (hit) {
      (hit.node._files ??= []).push(f);
      placed.set(f.rel, hit.node);
    } else unplaced.push(f.rel);
  }
  return { placed, unplaced };
}

const GENERIC = new Set(["index", "page", "route", "__init__", "layout", "server", "main", "mod", "lib", "loading", "error", "types", "utils", "config", "app"]);
const JVM_LAYOUT = /^(?:.*\/)?src\/(?:main|test)\/(?:java|kotlin|resources|scala)\//;

function commonDirPrefix(rels) {
  if (!rels.length) return "";
  const parts = rels.map((r) => r.split("/").slice(0, -1));
  const first = parts[0];
  let n = first.length;
  for (const p of parts) {
    let i = 0;
    while (i < n && i < p.length && p[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n).join("/");
}

/** Returns Map(rel -> display name) for the files of one group. */
export function nameFiles(files) {
  const rels = files.map((f) => f.rel);
  const prefix = commonDirPrefix(rels);
  const out = new Map();
  const rest = (rel) => (prefix ? rel.slice(prefix.length + 1) : rel);
  for (const f of files) {
    const r = rest(f.rel);
    const budgetPath = r.replace(JVM_LAYOUT, "");
    const segs = budgetPath.split("/");
    const base = stem(f.rel);
    let name;
    if (f.lang === "jvm" || f.lang === "apex") name = base;
    else if (GENERIC.has(base) && segs.length > 1) name = segs.slice(-2).join("/");
    else if (segs.length <= 4 && budgetPath.length <= 32) name = budgetPath;
    else {
      const two = segs.slice(-2).join("/");
      name = two.length <= 32 ? two : segs.at(-1);
    }
    out.set(f.rel, name);
  }
  // disambiguate collisions: Java/Apex gain just enough path segments, others fall back to the full path
  const groups = new Map();
  for (const [rel, n] of out) (groups.get(n) ?? groups.set(n, []).get(n)).push(rel);
  for (const [, dup] of groups) {
    if (dup.length < 2) continue;
    for (let extra = 1; extra < 12; extra++) {
      const cand = dup.map((rel) => {
        const segs = rest(rel).replace(JVM_LAYOUT, "").replace(/\.[^.]+$/, "").split("/");
        const f = files.find((x) => x.rel === rel);
        const keep = f.lang === "jvm" || f.lang === "apex" ? segs.slice(-1 - extra).join("/") : null;
        return keep;
      });
      if (cand[0] !== null && new Set(cand).size === cand.length) {
        dup.forEach((rel, i) => out.set(rel, cand[i]));
        break;
      }
      if (cand[0] === null) break;
    }
    const still = new Map();
    for (const rel of dup) (still.get(out.get(rel)) ?? still.set(out.get(rel), []).get(out.get(rel))).push(rel);
    for (const [, d2] of still) if (d2.length > 1) d2.forEach((rel) => out.set(rel, rest(rel)));
  }
  return out;
}
