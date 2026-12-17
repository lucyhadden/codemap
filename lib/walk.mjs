// Repo walker + language detection.
import fs from "node:fs";
import path from "node:path";
import { globMatcher } from "./glob.mjs";
import { posix } from "./util.mjs";

export const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", "target", "out", "__pycache__", ".venv", "venv", "site-packages",
  "vendor", "Pods", ".gradle",
  // "test litter" (spec was ambiguous, see DECISIONS.md): generated test output/caches
  "coverage", "__snapshots__", "htmlcov", "test-results", "playwright-report",
]);

const EXT = {
  js: ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "svelte"],
  jvm: ["java", "kt"],
  py: ["py"],
  c: ["c", "cc", "cpp", "cxx", "h", "hpp", "hxx", "hh", "ipp", "inl", "tpp"],
  go: ["go"],
  rust: ["rs"],
  sql: ["sql"],
  prisma: ["prisma"],
};
const LANG_BY_EXT = Object.fromEntries(Object.entries(EXT).flatMap(([l, es]) => es.map((e) => [e, l])));

/** Language for a repo-relative path, or null. .cls/.trigger are Apex only under classes/ or triggers/. */
export function langOf(rel) {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  const i = base.lastIndexOf(".");
  if (i < 0) return null;
  const ext = base.slice(i + 1).toLowerCase();
  if (ext === "cls" || ext === "trigger") {
    const segs = rel.split("/").slice(0, -1);
    return segs.includes(ext === "cls" ? "classes" : "triggers") ? "apex" : null;
  }
  if (/\.min\.js$/.test(base)) return null;
  return LANG_BY_EXT[ext] ?? null;
}

export const IMPORT_LANGS = new Set(["js", "jvm", "apex", "py", "c", "go", "rust"]);
const META_NAMES = new Set(["package.json", "tsconfig.json", "jsconfig.json", "go.mod", "Cargo.toml", "sfdx-project.json"]);
const MAX_BYTES = 1_000_000;

export function walk(root, { exclude = [] } = {}) {
  const isExcluded = globMatcher(exclude);
  const files = [];
  const meta = { packageJson: [], tsconfig: [], goMod: [], cargo: [], sfdx: [] };
  const rec = (dirAbs, dirRel) => {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
      const abs = path.join(dirAbs, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || isExcluded(rel) || isExcluded(rel + "/")) continue;
        rec(abs, rel);
        continue;
      }
      if (!e.isFile() || isExcluded(rel)) continue;
      if (META_NAMES.has(e.name)) {
        const key = { "package.json": "packageJson", "tsconfig.json": "tsconfig", "jsconfig.json": "tsconfig", "go.mod": "goMod", "Cargo.toml": "cargo", "sfdx-project.json": "sfdx" }[e.name];
        meta[key].push(rel);
        continue;
      }
      const lang = langOf(rel);
      if (!lang) continue;
      let st;
      try {
        st = fs.statSync(abs);
      } catch {
        continue;
      }
      if (st.size > MAX_BYTES) continue;
      files.push({ rel: posix(rel), abs, lang, text: fs.readFileSync(abs, "utf8") });
    }
  };
  rec(root, "");
  return { files, meta };
}
