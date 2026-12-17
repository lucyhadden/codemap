// Small shared helpers: paths, case conversion, comment stripping, bracket-aware splitting.
import path from "node:path";

export const posix = (p) => p.split(path.sep).join("/");
export const dirname = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
export const basename = (rel) => rel.slice(rel.lastIndexOf("/") + 1);
export const stem = (rel) => basename(rel).replace(/\.[^.]+$/, "");

export const snake = (s) =>
  String(s)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();

/** Remove /* *\/ and // comments (approximate; good enough for reference scanning). */
export function stripComments(t) {
  return t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\"'])\/\/.*$/gm, "$1");
}

/** Index of the bracket closing the one at `open`, string/comment aware. -1 if none. */
export function matchBracket(s, open) {
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const o = s[open];
  const c = pairs[o];
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    const n = s[i + 1];
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i++;
      while (i < s.length && s[i] !== q) {
        if (s[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (ch === "/" && n === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && n === "*") {
      i = s.indexOf("*/", i + 2);
      if (i < 0) return -1;
      i++;
      continue;
    }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return -1;
}

/** Split on `sep` at bracket depth 0, aware of strings and comments. */
export function splitTop(s, sep = ",") {
  const out = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const n = s[i + 1];
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      cur += ch;
      i++;
      while (i < s.length && s[i] !== q) {
        if (s[i] === "\\") {
          cur += s[i++];
        }
        cur += s[i++] ?? "";
      }
      cur += q;
      continue;
    }
    if (ch === "/" && n === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && n === "*") {
      const e = s.indexOf("*/", i + 2);
      i = e < 0 ? s.length : e + 1;
      continue;
    }
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Parse JSON with comments and trailing commas. Returns null on failure. */
export function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = text[i + 1];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (ch === "/" && n === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && n === "*") {
      const e = text.indexOf("*/", i + 2);
      i = e < 0 ? text.length : e + 1;
    } else out += ch;
  }
  out = out.replace(/^﻿/, "").replace(/,(\s*[}\]])/g, "$1");
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
