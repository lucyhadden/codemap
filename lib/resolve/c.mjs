// C/C++ #include resolution.
import path from "node:path";
import { dirname, posix } from "../util.mjs";

export function create({ files, includeRoots = [] }) {
  const set = new Set(files.filter((f) => f.lang === "c").map((f) => f.rel));
  const roots = ["", "include", "src", ...includeRoots].map((r) => r.replace(/\/$/, ""));
  const join = (...p) => posix(path.posix.normalize(p.filter(Boolean).join("/")));

  function scan(rel, text) {
    const local = new Set();
    const external = new Set();
    for (const m of text.matchAll(/^[ \t]*#\s*include\s*([<"])([^>"\n]+)[>"]/gm)) {
      const [, kind, inc] = m;
      let hit = null;
      if (kind === '"') {
        const c = join(dirname(rel), inc);
        if (set.has(c)) hit = c;
      }
      if (!hit) for (const r of roots) {
        const c = join(r, inc);
        if (set.has(c)) {
          hit = c;
          break;
        }
      }
      if (hit) local.add(hit);
      else external.add(inc);
    }
    local.delete(rel);
    return { local, external };
  }
  return { scan };
}
