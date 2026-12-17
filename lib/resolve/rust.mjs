// Rust: crates from Cargo.toml, module tree from `mod x;` (containment only, no arrow), `use` trees -> files.
import fs from "node:fs";
import path from "node:path";
import { dirname, basename, splitTop, matchBracket } from "../util.mjs";

const STD = new Set(["std", "core", "alloc"]);

export function expandTree(s, prefix = []) {
  s = s.trim();
  const b = s.indexOf("{");
  const segsOf = (x) => x.split("::").map((y) => y.trim()).filter(Boolean);
  if (b === -1) {
    const segs = segsOf(s.replace(/\s+as\s+\w+\s*$/, ""));
    if (segs.at(-1) === "self" || segs.at(-1) === "*") segs.pop();
    return [[...prefix, ...segs]];
  }
  const head = segsOf(s.slice(0, b));
  const close = matchBracket(s, b);
  const inner = s.slice(b + 1, close < 0 ? undefined : close);
  return splitTop(inner).flatMap((p) => expandTree(p, [...prefix, ...head]));
}

export function usePaths(text) {
  const t = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
  const out = [];
  for (const m of t.matchAll(/(?:^|[;{}\s])(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/g)) out.push({ paths: expandTree(m[1]), pub: /pub(?:\([^)]*\))?\s+use\s/.test(m[0]) });
  return out;
}

export function create({ root, files, meta }) {
  const fileSet = new Set(files.filter((f) => f.lang === "rust").map((f) => f.rel));
  const text = new Map(files.filter((f) => f.lang === "rust").map((f) => [f.rel, f.text]));
  const crates = new Map(); // key -> {name, mods: Map(modPath -> rel)}
  const crateByName = new Map(); // name -> key (lib owns the name)
  const info = new Map(); // rel -> {key, mod: string[]}

  const addTree = (key, name, rootRel) => {
    if (!fileSet.has(rootRel)) return;
    const c = { name, mods: new Map() };
    crates.set(key, c);
    const q = [{ rel: rootRel, mod: [], modRs: true }];
    while (q.length) {
      const { rel, mod, modRs } = q.shift();
      if (c.mods.has(mod.join("::"))) continue;
      c.mods.set(mod.join("::"), rel);
      info.set(rel, { key, mod });
      const dir = modRs ? dirname(rel) : dirname(rel) + "/" + basename(rel).replace(/\.rs$/, "");
      const src = text.get(rel).replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
      for (const m of src.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) {
        const child = [dir, `${m[1]}.rs`].filter(Boolean).join("/");
        const childMod = [dir, m[1], "mod.rs"].filter(Boolean).join("/");
        if (fileSet.has(child)) q.push({ rel: child, mod: [...mod, m[1]], modRs: false });
        else if (fileSet.has(childMod)) q.push({ rel: childMod, mod: [...mod, m[1]], modRs: true });
      }
    }
  };

  for (const cf of meta.cargo) {
    let txt = "";
    try {
      txt = fs.readFileSync(path.join(root, cf), "utf8");
    } catch {}
    const pkg = txt.match(/\[package\][\s\S]*?^\s*name\s*=\s*"([^"]+)"/m);
    if (!pkg) continue;
    const name = pkg[1].replace(/-/g, "_");
    const dir = dirname(cf);
    const lib = [dir, "src/lib.rs"].filter(Boolean).join("/");
    const main = [dir, "src/main.rs"].filter(Boolean).join("/");
    if (fileSet.has(lib)) {
      addTree(name, name, lib);
      crateByName.set(name, name);
      addTree(name + "#bin", name, main);
    } else {
      addTree(name, name, main);
      crateByName.set(name, name);
    }
  }

  function resolvePath(segs, from, depth = 0) {
    // returns {files:Set, external:string|null}
    const res = new Set();
    if (!segs.length) return { files: res, external: null };
    let key;
    let cur;
    let rest;
    const fi = from;
    const first = segs[0];
    if (first === "crate" && fi) [key, cur, rest] = [fi.key, [], segs.slice(1)];
    else if (first === "self" && fi) [key, cur, rest] = [fi.key, [...fi.mod], segs.slice(1)];
    else if (first === "super" && fi) {
      cur = [...fi.mod];
      let i = 0;
      while (segs[i] === "super") {
        cur.pop();
        i++;
      }
      [key, rest] = [fi.key, segs.slice(i)];
    } else if (crateByName.has(first)) [key, cur, rest] = [crateByName.get(first), [], segs.slice(1)];
    else if (STD.has(first)) return { files: res, external: null };
    else if (fi && crates.get(fi.key).mods.has([...fi.mod, first].join("::"))) [key, cur, rest] = [fi.key, [...fi.mod], segs];
    else return { files: res, external: first };
    const c = crates.get(key);
    let i = 0;
    while (i < rest.length && c.mods.has([...cur, rest[i]].join("::"))) cur.push(rest[i++]);
    const target = c.mods.get(cur.join("::"));
    if (target) {
      res.add(target);
      const item = rest[i];
      if (item && depth < 2) {
        // follow `pub use ... item` re-exports up to 2 levels
        const tinfo = info.get(target);
        for (const u of usePaths(text.get(target))) {
          if (!u.pub) continue;
          for (const p of u.paths) {
            if (p.at(-1) !== item && p.at(-1) !== undefined && !(p.length && rest.length)) continue;
            if (p.at(-1) !== item) continue;
            const r = resolvePath(p, tinfo, depth + 1);
            r.files.forEach((f) => res.add(f));
          }
        }
      }
    }
    return { files: res, external: null };
  }

  function scan(rel, src) {
    const local = new Set();
    const external = new Set();
    const from = info.get(rel) ?? null;
    for (const u of usePaths(src)) {
      for (const p of u.paths) {
        if (!from && ["crate", "self", "super"].includes(p[0])) continue;
        const r = resolvePath(p, from);
        r.files.forEach((f) => local.add(f));
        if (r.external && !["crate", "self", "super"].includes(r.external)) external.add(r.external);
      }
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan };
}
