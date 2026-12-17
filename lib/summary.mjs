// File summaries from the leading comment block.
const LEGAL = /copyright|licen[sc]e|all rights reserved|SPDX-License|permission is hereby granted|\(c\)\s*\d{4}|©/i;
const LINTER =
  /eslint-(?:disable|enable)|@ts-(?:check|nocheck|ignore|expect-error)|prettier|istanbul|jshint|tslint|noqa|pylint|type:\s*ignore|^use (?:strict|client|server)|coding[:=]|flake8|clang-format|NOLINT|@flow|\bisort\b|rubocop|#!\//i;
const BANNER = /^[\s\-=*_#~/+.]{3,}$/;

function leadingBlocks(text, lang) {
  const t = text.replace(/^﻿/, "").replace(/^#!.*\n/, "");
  const blocks = [];
  let rest = t;
  for (let n = 0; n < 4; n++) {
    rest = rest.replace(/^(?:\s*(?:["']use [a-z ]+["'];?))*\s*/, "");
    let m;
    if ((m = rest.match(/^\/\*[\s\S]*?\*\//))) {
      blocks.push(m[0].slice(2, -2).split("\n").map((l) => l.replace(/^\s*\*+ ?/, "")));
    } else if ((m = rest.match(/^(?:[ \t]*\/\/[^\n]*(?:\n|$))+/))) {
      blocks.push(m[0].split("\n").map((l) => l.replace(/^\s*\/\/[/!]? ?/, "")));
    } else if ((lang === "py" || lang === "go" || lang === "rust") && (m = rest.match(/^(?:[ \t]*#[^\n]*(?:\n|$))+/))) {
      blocks.push(m[0].split("\n").map((l) => l.replace(/^\s*#+ ?/, "")));
    } else if (lang === "py" && (m = rest.match(/^[rbu]?("""|''')([\s\S]*?)\1/i))) {
      blocks.push(m[2].split("\n"));
    } else if ((m = rest.match(/^(?:[ \t]*#[^\n]*(?:\n|$))+/)) && lang !== "js" && lang !== "c") {
      blocks.push(m[0].split("\n").map((l) => l.replace(/^\s*#+ ?/, "")));
    } else break;
    rest = rest.slice(m[0].length);
  }
  return blocks;
}

function clean(lines, ignore) {
  const joined = lines.join("\n");
  const tag = joined.match(/@(?:description|file|fileoverview|overview)\b[: ]*([^@]*)/i);
  let body;
  if (tag && tag[1].trim()) body = tag[1];
  else {
    if (LEGAL.test(joined) || LINTER.test(joined)) return null;
    if (ignore.some((r) => r.test(joined))) return null;
    body = lines.filter((l) => l.trim() && !BANNER.test(l) && !/^\s*@\w+/.test(l)).join(" ");
  }
  body = body.replace(/\s+/g, " ").trim();
  if (!body || BANNER.test(body)) return null;
  const sentence = body.match(/^.*?[.!?](?=\s|$)/);
  let s = sentence ? sentence[0] : body;
  if (s.length > 120) s = s.slice(0, 117).trimEnd() + "...";
  return s;
}

export function fileSummary(text, lang, { summaryIgnore = [] } = {}) {
  const ignore = summaryIgnore.map((r) => new RegExp(r, "i"));
  for (const b of leadingBlocks(text, lang)) {
    const s = clean(b, ignore);
    if (s) return s;
  }
  return "";
}

/** `notes` keys match the end of a path exactly or after a "/". */
export function noteFor(rel, notes) {
  if (!notes) return null;
  for (const k of Object.keys(notes)) if (rel === k || rel.endsWith("/" + k)) return notes[k];
  return null;
}

/** Next.js page-root summaries for app/ files that have no comment. */
export function nextSummary(rel) {
  const m = rel.match(/(?:^|\/)app\/(.*?)\/?(page|layout|route|loading|error)\.[jt]sx?$/);
  if (!m) return "";
  const r = "/" + m[1].replace(/\([^)]*\)\/?/g, "").replace(/\/$/, "");
  const route = r === "/" ? "/" : r;
  return { page: `Page at ${route}`, layout: `Layout for ${route}`, route: `API route ${route}`, loading: `Loading state for ${route}`, error: `Error boundary for ${route}` }[m[2]];
}
