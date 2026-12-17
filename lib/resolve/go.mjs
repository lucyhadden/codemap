// Go import resolution: go.mod module paths -> folders, then name-level linking between files.
import fs from "node:fs";
import path from "node:path";
import { dirname, stripComments, escapeRe } from "../util.mjs";

const isTest = (rel) => rel.endsWith("_test.go");

function declNames(text) {
  const t = stripComments(text);
  const names = new Set();
  for (const m of t.matchAll(/^func\s+([A-Za-z_]\w*)\s*[(\[]/gm)) names.add(m[1]);
  for (const m of t.matchAll(/^type\s+([A-Za-z_]\w*)/gm)) names.add(m[1]);
  for (const m of t.matchAll(/^(?:var|const)\s+([A-Za-z_]\w*)/gm)) names.add(m[1]);
  for (const m of t.matchAll(/^(?:var|const|type)\s*\(([\s\S]*?)^\)/gm))
    for (const l of m[1].matchAll(/^\s*([A-Za-z_]\w*)/gm)) names.add(l[1]);
  return names;
}

export function create({ root, files, meta }) {
  const goFiles = files.filter((f) => f.lang === "go" && !isTest(f.rel));
  const byDir = new Map();
  for (const f of goFiles) (byDir.get(dirname(f.rel)) ?? byDir.set(dirname(f.rel), []).get(dirname(f.rel))).push(f);

  const modules = []; // {path, dir}
  for (const gm of meta.goMod) {
    let txt = "";
    try {
      txt = fs.readFileSync(path.join(root, gm), "utf8");
    } catch {}
    const m = txt.match(/^module\s+("?)([^\s"]+)\1/m);
    if (m) modules.push({ path: m[2], dir: dirname(gm) });
  }
  modules.sort((a, b) => b.path.length - a.path.length); // longest-prefix match

  const decls = new Map(); // rel -> Set(names)
  const pkgName = new Map(); // dir -> package name
  for (const f of goFiles) {
    decls.set(f.rel, declNames(f.text));
    if (!pkgName.has(dirname(f.rel))) pkgName.set(dirname(f.rel), f.text.match(/^package\s+(\w+)/m)?.[1]);
  }
  const hasInit = (f) => /^func\s+init\s*\(/m.test(f.text);

  function dirOfImport(imp) {
    for (const m of modules) {
      if (imp === m.path || imp.startsWith(m.path + "/")) {
        const sub = imp.slice(m.path.length + 1);
        const d = [m.dir, sub].filter(Boolean).join("/");
        return byDir.has(d) ? d : null;
      }
    }
    return null;
  }

  function parseImports(text) {
    const out = [];
    const t = stripComments(text);
    const one = (s) => {
      const m = s.trim().match(/^(?:([\w.]+)\s+)?"([^"]+)"/);
      if (m) out.push({ alias: m[1] ?? null, path: m[2] });
    };
    for (const m of t.matchAll(/^import\s*\(([\s\S]*?)\)/gm)) m[1].split("\n").forEach(one);
    for (const m of t.matchAll(/^import\s+((?:[\w.]+\s+)?"[^"]+")/gm)) one(m[1]);
    return out;
  }

  function scan(rel, text) {
    const local = new Set();
    const external = new Set();
    const body = stripComments(text);
    for (const imp of parseImports(text)) {
      const dir = dirOfImport(imp.path);
      if (!dir) {
        if (!imp.path.startsWith("C")) external.add(imp.path.split("/").slice(0, imp.path.includes(".") ? 3 : 1).join("/"));
        continue;
      }
      const targets = byDir.get(dir).filter((f) => f.rel !== rel);
      const alias = imp.alias ?? pkgName.get(dir) ?? imp.path.split("/").pop();
      let hit = [];
      if (alias === "_") hit = targets.filter(hasInit);
      else if (alias === ".") {
        const words = new Set(body.match(/\b[A-Za-z_]\w*\b/g) ?? []);
        hit = targets.filter((f) => [...decls.get(f.rel)].some((n) => words.has(n)));
      } else {
        const used = new Set([...body.matchAll(new RegExp(`\\b${escapeRe(alias)}\\.([A-Za-z_]\\w*)`, "g"))].map((m) => m[1]));
        hit = targets.filter((f) => [...used].some((n) => decls.get(f.rel).has(n)));
      }
      if (!hit.length) hit = targets; // real import, no name matched: link the whole package
      hit.forEach((f) => local.add(f.rel));
    }
    // siblings in the same package that declare top-level names this file references
    const words = new Set(body.match(/\b[A-Za-z_]\w*\b/g) ?? []);
    for (const f of byDir.get(dirname(rel)) ?? []) {
      if (f.rel === rel) continue;
      const mine = decls.get(rel);
      if ([...decls.get(f.rel)].some((n) => words.has(n) && !mine?.has(n))) local.add(f.rel);
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan };
}
