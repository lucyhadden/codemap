// JS/TS/Svelte import resolution: relative, tsconfig paths/baseUrl (with extends), workspaces + exports maps,
// Salesforce LWC @salesforce/apex imports.
import fs from "node:fs";
import path from "node:path";
import { parseJsonc, posix, dirname } from "../util.mjs";

const SPEC_RES = [
  /\bimport\s+(?:type\s+)?[\w*${}\s,]+?\s+from\s*['"]([^'"\n]+)['"]/g,
  /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s*)?from\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];
const EXTS = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".cts", ".cjs", ".svelte"];
const JS_TO_TS = { ".js": [".ts", ".tsx"], ".jsx": [".tsx", ".ts"], ".mjs": [".mts"], ".cjs": [".cts"] };

export function extractSpecs(text) {
  const out = new Set();
  for (const re of SPEC_RES) for (const m of text.matchAll(re)) out.add(m[1]);
  return [...out];
}

export function packageNameOf(spec) {
  const p = spec.split("/");
  return spec.startsWith("@") ? p.slice(0, 2).join("/") : p[0];
}

export function create({ root, fileSet, files, meta, sfdxRootOf }) {
  const rd = (rel) => {
    try {
      return fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      return null;
    }
  };
  const toRel = (abs) => {
    const r = posix(path.relative(root, abs));
    return r.startsWith("..") ? null : r;
  };

  // ---- file probing -------------------------------------------------------
  function tryFile(abs) {
    const rel = toRel(abs);
    if (rel == null) return null;
    if (fileSet.has(rel)) return rel;
    const ext = path.extname(rel);
    if (JS_TO_TS[ext]) {
      const base = rel.slice(0, -ext.length);
      for (const e of JS_TO_TS[ext]) if (fileSet.has(base + e)) return base + e;
    }
    for (const e of EXTS) if (fileSet.has(rel + e)) return rel + e;
    for (const e of EXTS) if (fileSet.has(`${rel}/index${e}`)) return `${rel}/index${e}`;
    return null;
  }

  // ---- tsconfig -----------------------------------------------------------
  const tsCache = new Map();
  function loadTs(relFile, seen = new Set()) {
    if (tsCache.has(relFile)) return tsCache.get(relFile);
    if (seen.has(relFile)) return null;
    seen.add(relFile);
    const j = parseJsonc(rd(relFile) ?? "");
    let cfg = { baseUrl: null, paths: null, pathsBase: null };
    if (j) {
      const dir = dirname(relFile);
      const ext = typeof j.extends === "string" ? j.extends : Array.isArray(j.extends) ? j.extends[j.extends.length - 1] : null;
      if (ext && ext.startsWith(".")) {
        let ef = posix(path.join(dir, ext));
        if (!ef.endsWith(".json")) ef += ".json";
        const parent = loadTs(ef, seen);
        if (parent) cfg = { ...parent };
      }
      const co = j.compilerOptions ?? {};
      if (co.baseUrl != null) cfg.baseUrl = posix(path.join(dir, co.baseUrl));
      if (co.paths) {
        cfg.paths = co.paths;
        cfg.pathsBase = cfg.baseUrl ?? dir;
      }
    }
    tsCache.set(relFile, cfg);
    return cfg;
  }
  const tsconfigsByDir = new Map(meta.tsconfig.map((f) => [dirname(f), f]));
  function tsconfigChain(fromDir) {
    const chain = [];
    let d = fromDir;
    for (;;) {
      if (tsconfigsByDir.has(d)) chain.push(loadTs(tsconfigsByDir.get(d)));
      if (d === "") break;
      d = dirname(d);
    }
    return chain.filter(Boolean);
  }
  function viaAliases(spec, cfg) {
    if (cfg.paths) {
      const keys = Object.keys(cfg.paths).sort((a, b) => b.length - a.length); // longest key wins
      for (const key of keys) {
        const star = key.indexOf("*");
        let sub = null;
        if (star < 0) {
          if (spec === key) sub = "";
        } else {
          const pre = key.slice(0, star);
          const suf = key.slice(star + 1);
          if (spec.startsWith(pre) && spec.endsWith(suf) && spec.length >= pre.length + suf.length) sub = spec.slice(pre.length, spec.length - suf.length);
        }
        if (sub == null) continue;
        for (const t of cfg.paths[key]) {
          const hit = tryFile(path.join(root, cfg.pathsBase, t.replace("*", sub)));
          if (hit) return hit;
        }
      }
    }
    if (cfg.baseUrl != null) {
      const hit = tryFile(path.join(root, cfg.baseUrl, spec));
      if (hit) return hit;
    }
    return null;
  }
  function implicitAlias(spec) {
    // default alias at repo root, appended last: "@/x" and "~/x" -> src/x, then x
    const m = spec.match(/^[@~]\/(.*)$/);
    if (!m) return null;
    return tryFile(path.join(root, "src", m[1])) ?? tryFile(path.join(root, m[1]));
  }

  // ---- workspaces ---------------------------------------------------------
  const workspaces = [];
  for (const f of meta.packageJson) {
    const j = parseJsonc(rd(f) ?? "");
    if (j?.name) workspaces.push({ name: j.name, dir: dirname(f), pkg: j });
  }
  workspaces.sort((a, b) => b.name.length - a.name.length);

  function pickCondition(v) {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.map(pickCondition).find(Boolean) ?? null;
    if (v && typeof v === "object") {
      for (const k of ["source", "import", "module", "default", "require", "types", "node", "browser"]) if (k in v) {
        const r = pickCondition(v[k]);
        if (r) return r;
      }
      for (const k of Object.keys(v)) {
        const r = pickCondition(v[k]);
        if (r) return r;
      }
    }
    return null;
  }
  function exportTarget(exportsField, sub) {
    if (typeof exportsField === "string" || Array.isArray(exportsField)) return sub === "." ? pickCondition(exportsField) : null;
    if (!exportsField || typeof exportsField !== "object") return null;
    const keys = Object.keys(exportsField);
    const subpathKeys = keys.filter((k) => k.startsWith("."));
    if (!subpathKeys.length) return sub === "." ? pickCondition(exportsField) : null;
    if (exportsField[sub] !== undefined) return pickCondition(exportsField[sub]);
    let best = null;
    for (const k of subpathKeys) {
      const star = k.indexOf("*");
      if (star < 0) continue;
      const pre = k.slice(0, star);
      const suf = k.slice(star + 1);
      if (sub.startsWith(pre) && sub.endsWith(suf) && sub.length >= pre.length + suf.length && (!best || pre.length > best.pre.length))
        best = { k, pre, match: sub.slice(pre.length, sub.length - suf.length) };
    }
    if (!best) return null;
    const t = pickCondition(exportsField[best.k]);
    return t ? t.replace(/\*/g, best.match) : null;
  }
  function probePkgFile(dir, target) {
    if (!target) return null;
    const rel = posix(path.join(dir, target));
    const cands = [rel];
    const m = rel.match(/^(.*?)\/(dist|build|lib|out)\/(.*)$/);
    if (m) cands.push(`${m[1]}/src/${m[3]}`);
    else {
      const d = dir ? dir + "/" : "";
      const inner = rel.slice(d.length).replace(/^\.?\/?(dist|build|lib|out)\//, "");
      cands.push(`${d}src/${inner}`);
    }
    for (const c of cands) {
      const hit = tryFile(path.join(root, c));
      if (hit) return hit;
      const noExt = c.replace(/\.(d\.ts|[cm]?[jt]sx?)$/, "");
      const hit2 = tryFile(path.join(root, noExt));
      if (hit2) return hit2;
    }
    return null;
  }
  function viaWorkspace(spec) {
    for (const w of workspaces) {
      if (spec !== w.name && !spec.startsWith(w.name + "/")) continue;
      const sub = "." + spec.slice(w.name.length);
      if (w.pkg.exports) {
        const hit = probePkgFile(w.dir, exportTarget(w.pkg.exports, sub));
        if (hit) return hit;
      }
      if (sub === ".") {
        for (const k of ["source", "types", "module", "main"]) {
          const hit = probePkgFile(w.dir, w.pkg[k]);
          if (hit) return hit;
        }
        const hit = tryFile(path.join(root, w.dir, "src/index")) ?? tryFile(path.join(root, w.dir, "index"));
        if (hit) return hit;
      } else {
        const hit = tryFile(path.join(root, w.dir, sub)) ?? tryFile(path.join(root, w.dir, "src", sub));
        if (hit) return hit;
      }
      return null; // named workspace but nothing matched: not external
    }
    return null;
  }

  // ---- Salesforce LWC -> Apex --------------------------------------------
  const apexByName = new Map();
  for (const f of files) {
    if (f.lang !== "apex" || !f.rel.endsWith(".cls")) continue;
    const n = f.rel.slice(f.rel.lastIndexOf("/") + 1, -4).toLowerCase();
    (apexByName.get(n) ?? apexByName.set(n, []).get(n)).push(f.rel);
  }
  function apexImport(spec, fromRel) {
    const parts = spec.slice("@salesforce/apex/".length).split(".");
    const cls = (parts.length >= 3 ? parts[1] : parts[0]).toLowerCase();
    const cands = apexByName.get(cls);
    if (!cands) return null;
    if (cands.length === 1) return cands[0];
    const root0 = sfdxRootOf?.(fromRel);
    return cands.find((c) => sfdxRootOf?.(c) === root0) ?? null;
  }

  // ---- public -------------------------------------------------------------
  function scan(rel, text) {
    const local = new Set();
    const external = new Set();
    const dir = dirname(rel);
    for (const spec of extractSpecs(text)) {
      if (spec.startsWith("@salesforce/apex/")) {
        const hit = apexImport(spec, rel);
        if (hit) local.add(hit);
        continue;
      }
      if (spec.startsWith("@salesforce/") || spec.startsWith("lightning/") || spec.startsWith("node:")) {
        external.add(packageNameOf(spec));
        continue;
      }
      if (spec.startsWith(".") || spec.startsWith("/")) {
        const hit = tryFile(spec.startsWith("/") ? path.join(root, spec) : path.join(root, dir, spec));
        if (hit) local.add(hit);
        continue;
      }
      let hit = null;
      for (const cfg of tsconfigChain(dir)) {
        hit = viaAliases(spec, cfg);
        if (hit) break;
      }
      hit ??= viaWorkspace(spec) ?? implicitAlias(spec);
      if (hit) local.add(hit);
      else if (!workspaces.some((w) => spec === w.name || spec.startsWith(w.name + "/"))) external.add(packageNameOf(spec));
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan, extractSpecs };
}
