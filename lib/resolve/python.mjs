// Python import resolution via a module index built from file paths.
import { dirname } from "../util.mjs";

export function create({ files }) {
  const index = new Map(); // dotted module -> rel
  const reg = (name, rel) => {
    if (name && !index.has(name)) index.set(name, rel);
  };
  for (const f of files) {
    if (f.lang !== "py") continue;
    let mod = f.rel.replace(/\.py$/, "");
    const isInit = mod.endsWith("/__init__") || mod === "__init__";
    if (isInit) mod = mod.slice(0, -"__init__".length).replace(/\/$/, "");
    reg(mod.replace(/\//g, "."), f.rel);
    const stripped = mod.replace(/^(?:src|app)\//, "");
    if (stripped !== mod) reg(stripped.replace(/\//g, "."), f.rel);
  }
  const dotted = (rel) => {
    let d = dirname(rel).replace(/\//g, ".");
    return d;
  };
  const lookupPrefix = (name) => {
    // longest existing prefix: `import a.b.c` where c is an attribute resolves to a.b
    let parts = name.split(".");
    while (parts.length) {
      const hit = index.get(parts.join("."));
      if (hit) return hit;
      parts.pop();
    }
    return null;
  };

  function scan(rel, text) {
    const local = new Set();
    const external = new Set();
    const note = (name, fallbackTop) => {
      const hit = name ? lookupPrefix(name) : null;
      if (hit) local.add(hit);
      else if (fallbackTop) external.add(name.split(".")[0]);
    };
    const clean = text.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, "");
    for (const m of clean.matchAll(/^[ \t]*from\s+(\.*)([\w.]*)\s+import\s+(\([^)]*\)|[^\n#]+)/gm)) {
      const dots = m[1].length;
      const mod = m[2];
      const names = m[3].replace(/[()\\]/g, " ").split(",").map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter((s) => s && s !== "*");
      let base;
      if (dots) {
        let parts = dotted(rel) ? dotted(rel).split(".") : [];
        parts = parts.slice(0, Math.max(0, parts.length - (dots - 1)));
        base = [...parts, ...(mod ? [mod] : [])].join(".");
      } else base = mod;
      let any = false;
      for (const n of names) {
        const sub = index.get(base ? `${base}.${n}` : n);
        if (sub) {
          local.add(sub);
          any = true;
        }
      }
      const baseHit = base ? lookupPrefix(base) : null;
      if (baseHit && !any) local.add(baseHit);
      else if (baseHit) {}
      else if (!dots && !any && mod) external.add(mod.split(".")[0]);
    }
    for (const m of clean.matchAll(/^[ \t]*import\s+([^\n#]+)/gm)) {
      for (const part of m[1].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (/^[\w.]+$/.test(name)) note(name, true);
      }
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan };
}
