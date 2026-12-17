// Model JSON loader + validator. Collects every problem and throws one readable error.
import fs from "node:fs";
import path from "node:path";
import { globToRegex } from "./glob.mjs";
import { parseJsonc } from "./util.mjs";

export const KINDS = ["world", "actor", "system", "container", "group", "datastore", "outside", "external"];
export const THEMES = ["auto", "light", "dark", "pastel", "blueprint", "neon"];

export function loadModel(file) {
  const text = fs.readFileSync(file, "utf8");
  const model = parseJsonc(text);
  if (!model) throw new Error(`${file}: not valid JSON`);
  return model;
}

export function validateModel(m, where = "model") {
  const errs = [];
  const err = (msg) => errs.push(msg);
  const isArr = (v) => Array.isArray(v);
  const checkGlob = (g, at) => {
    if (typeof g !== "string") return err(`${at}: glob must be a string`);
    try {
      globToRegex(g);
    } catch (e) {
      err(`${at}: bad glob "${g}" (${e.message})`);
    }
  };
  const checkRegex = (r, at) => {
    try {
      new RegExp(r, "i");
    } catch (e) {
      err(`${at}: bad regex "${r}" (${e.message})`);
    }
  };

  if (typeof m.name !== "string" || !m.name.trim()) err(`"name" is required (string)`);
  if (m.framework != null && m.framework !== "next") err(`"framework" must be "next" (got ${JSON.stringify(m.framework)})`);
  if (m.theme != null && !THEMES.includes(m.theme)) err(`"theme" must be one of ${THEMES.join(", ")}`);
  for (const k of ["exclude", "includeRoots", "open", "summaryIgnore"]) if (m[k] != null && !isArr(m[k])) err(`"${k}" must be an array`);
  (m.exclude || []).forEach((g, i) => checkGlob(g, `exclude[${i}]`));
  (m.summaryIgnore || []).forEach((r, i) => checkRegex(r, `summaryIgnore[${i}]`));

  const ids = new Map();
  if (!m.tree || typeof m.tree !== "object") err(`"tree" is required (the root node)`);
  else {
    const walk = (n, depth, trail) => {
      const at = `${trail}${n.id ?? "<no id>"}`;
      if (typeof n.id !== "string" || !n.id) err(`${trail}: node is missing a string "id"`);
      else if (ids.has(n.id)) err(`duplicate node id "${n.id}"`);
      else ids.set(n.id, n);
      if (n.kind != null && !KINDS.includes(n.kind)) err(`${at}: unknown kind "${n.kind}" (use ${KINDS.join(", ")})`);
      if (typeof n.name !== "string") err(`${at}: "name" is required`);
      if (n.paths != null) {
        if (!isArr(n.paths)) err(`${at}: "paths" must be an array`);
        else n.paths.forEach((g, i) => checkGlob(g, `${at}.paths[${i}]`));
      }
      if (n.detect != null) {
        if (n.kind !== "external") err(`${at}: "detect" is only valid on kind "external"`);
        const d = n.detect;
        (d.packages || []).forEach((g, i) => checkGlob(g, `${at}.detect.packages[${i}]`));
        (d.hosts || []).forEach((r, i) => checkRegex(r, `${at}.detect.hosts[${i}]`));
        (d.text || []).forEach((r, i) => checkRegex(r, `${at}.detect.text[${i}]`));
      }
      if (n.children != null && !isArr(n.children)) err(`${at}: "children" must be an array`);
      (n.children || []).forEach((c) => walk(c, depth + 1, `${at} > `));
    };
    walk(m.tree, 0, "");
  }
  (m.open || []).forEach((id) => ids.has(id) || err(`open: unknown node id "${id}"`));
  (m.links || []).forEach((l, i) => {
    if (!l || typeof l.from !== "string" || typeof l.to !== "string") err(`links[${i}]: needs string "from" and "to"`);
    else if (ids.has(l.from) === false && !/[/.*]/.test(l.from)) err(`links[${i}]: "from" ${l.from} is neither a node id nor a path`);
  });
  (m.labels || []).forEach((l, i) => {
    if (!l || !l.label) err(`labels[${i}]: needs "label"`);
    if (l?.from) checkGlob(l.from, `labels[${i}].from`);
    if (l?.to) checkGlob(l.to, `labels[${i}].to`);
  });
  if (m.notes != null && (typeof m.notes !== "object" || isArr(m.notes))) err(`"notes" must be an object`);

  if (errs.length) throw new Error(`${where} is invalid:\n  - ` + errs.join("\n  - "));
  return ids;
}

/** Fill in default kinds by depth. Mutates and returns the model. */
export function normalizeModel(m) {
  const walk = (n, depth) => {
    n.kind ??= depth === 0 ? "world" : depth === 1 ? "container" : "group";
    n.summary ??= "";
    n.children ??= [];
    n.children.forEach((c) => walk(c, depth + 1));
  };
  walk(m.tree, 0);
  m.publish = false;
  return m;
}

export function resolveRoot(model, modelFile) {
  const dir = path.dirname(path.resolve(modelFile));
  return model.root ? path.resolve(dir, model.root) : path.dirname(dir);
}
