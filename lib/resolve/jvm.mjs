// Java / Kotlin / Apex: package.Class index, explicit + wildcard imports, same-package whole-word references.
import fs from "node:fs";
import path from "node:path";
import { stripComments, escapeRe, parseJsonc, dirname, stem } from "../util.mjs";

export function sfdxRoots(root, meta) {
  const roots = [];
  for (const f of meta.sfdx) {
    let j = null;
    try {
      j = parseJsonc(fs.readFileSync(path.join(root, f), "utf8"));
    } catch {}
    for (const d of j?.packageDirectories ?? []) if (d.path) roots.push([dirname(f), d.path].filter(Boolean).join("/").replace(/\/+/g, "/").replace(/\/$/, ""));
  }
  return roots.sort((a, b) => b.length - a.length);
}

export function create({ root, files, meta }) {
  const roots = sfdxRoots(root, meta);
  const sfdxRootOf = (rel) => roots.find((r) => rel === r || rel.startsWith(r + "/")) ?? "";
  const jv = files.filter((f) => f.lang === "jvm" || f.lang === "apex");
  const info = new Map(); // rel -> {pkg, cls, apex}
  const index = new Map(); // "pkg.Class" -> rel
  const byPkg = new Map(); // pkg -> [{rel, cls}]

  for (const f of jv) {
    const apex = f.lang === "apex";
    const cls = stem(f.rel);
    const pkg = apex ? "sfdx:" + sfdxRootOf(f.rel) : (f.text.match(/^\s*package\s+([\w.]+)/m)?.[1] ?? "");
    info.set(f.rel, { pkg, cls, apex });
    if (apex && f.rel.endsWith(".trigger")) continue; // nothing refers to a trigger by name
    const key = apex ? `${pkg}.${cls.toLowerCase()}` : `${pkg}.${cls}`;
    index.set(key, f.rel);
    (byPkg.get(pkg) ?? byPkg.set(pkg, []).get(pkg)).push({ rel: f.rel, cls });
  }

  const wordCache = new Map();
  function scan(rel, text) {
    const local = new Set();
    const external = new Set();
    const me = info.get(rel) ?? { pkg: "", cls: stem(rel), apex: false };
    const body = stripComments(text);
    if (!me.apex) {
      for (const m of body.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+?)(\.\*)?\s*;?\s*$/gm)) {
        const name = m[1];
        if (m[2]) {
          // wildcard: every class of that package
          const list = byPkg.get(name);
          if (list) list.forEach((c) => local.add(c.rel));
          else if (!/^java(x)?\./.test(name)) external.add(name.split(".").slice(0, 2).join("."));
          continue;
        }
        let hit = index.get(name);
        if (!hit) {
          // static member import or nested class: trim trailing segments
          const parts = name.split(".");
          while (!hit && parts.length > 1) {
            parts.pop();
            hit = index.get(parts.join("."));
          }
        }
        if (hit) local.add(hit);
        else if (!/^java(x)?\./.test(name)) external.add(name.split(".").slice(0, 2).join("."));
      }
    }
    // same-package references by whole word
    for (const c of byPkg.get(me.pkg) ?? []) {
      if (c.rel === rel) continue;
      let re = wordCache.get(c.cls);
      if (!re) wordCache.set(c.cls, (re = new RegExp(`\\b${escapeRe(c.cls)}\\b`, me.apex ? "i" : "")));
      if (re.test(body)) local.add(c.rel);
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan, sfdxRootOf };
}
