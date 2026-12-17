// Resolver facade: one scan(rel, text, lang) -> {local:Set<rel>, external:Set<name>}.
import * as js from "./js.mjs";
import * as py from "./python.mjs";
import * as go from "./go.mjs";
import * as rust from "./rust.mjs";
import * as jvm from "./jvm.mjs";
import * as c from "./c.mjs";

export function createResolver({ root, files, meta, includeRoots = [] }) {
  const fileSet = new Set(files.map((f) => f.rel));
  const jvmR = jvm.create({ root, files, meta });
  const impl = {
    js: js.create({ root, fileSet, files, meta, sfdxRootOf: jvmR.sfdxRootOf }),
    py: py.create({ files }),
    go: go.create({ root, files, meta }),
    rust: rust.create({ root, files, meta }),
    jvm: jvmR,
    apex: jvmR,
    c: c.create({ files, includeRoots }),
  };
  const empty = { local: new Set(), external: new Set() };
  return {
    scan(rel, text, lang) {
      const r = impl[lang];
      return r ? r.scan(rel, text) : empty;
    },
  };
}
