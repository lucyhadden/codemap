// DB table detection: Drizzle, JPA, SQL migrations, Prisma. Merged by table name.
// table = { name, columns:[{name,type,pk,fk}], refs:[{to, col}], files:Set<rel>, alias:Set<string> }
import { snake, splitTop, matchBracket, stripComments } from "./util.mjs";

const unquote = (s) => s.replace(/^["'`\[]|["'`\]]$/g, "");

// ---- Drizzle ---------------------------------------------------------------
export function drizzleTables(text, rel) {
  const out = [];
  const re = /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:pg|mysql|sqlite)Table\(\s*(["'`])([\w.-]+)\2\s*,\s*\{/g;
  for (const m of text.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(text, open);
    if (close < 0) continue;
    const t = { name: m[3], columns: [], refs: [], files: new Set([rel]), alias: new Set([m[1]]), fileFor: rel };
    for (const entry of splitTop(text.slice(open + 1, close))) {
      const em = entry.match(/^(\w+)\s*:\s*([\s\S]+)$/);
      if (!em) continue;
      const tm = em[2].match(/^(\w+)\(\s*(?:(["'`])([^"'`]*)\2)?/);
      if (!tm) continue;
      const col = { name: tm[3] || snake(em[1]), type: tm[1], pk: /\.primaryKey\(/.test(em[2]), fk: false };
      const rm = em[2].match(/\.references\(\s*\(\)\s*=>\s*(\w+)\.(\w+)/);
      if (rm) {
        col.fk = true;
        t.refs.push({ to: rm[1], toCol: rm[2], col: col.name });
      }
      t.columns.push(col);
    }
    out.push(t);
  }
  return out;
}

// ---- JPA -------------------------------------------------------------------
export function jpaTables(text, rel) {
  if (!/@Entity\b/.test(text)) return [];
  const cm = text.match(/(?:^|\n)\s*(?:(?:public|open|data|abstract|final)\s+)*class\s+(\w+)[^{]*\{/);
  if (!cm) return [];
  const cls = cm[1];
  const tm = text.match(/@Table\s*\([^)]*?name\s*=\s*"([^"]+)"/);
  const t = { name: tm ? tm[1] : snake(cls), columns: [], refs: [], files: new Set([rel]), alias: new Set([cls]), fileFor: rel };
  const body = text.slice(cm.index + cm[0].length);
  const isKotlin = rel.endsWith(".kt");
  const fieldRe = isKotlin
    ? /((?:@\w+(?:\((?:[^()]|\([^()]*\))*\))?\s*)*)(?:(?:private|protected|public|override|lateinit)\s+)*(?:val|var)\s+(\w+)\s*:\s*([\w.<>?, ]+)/g
    : /((?:@\w+(?:\((?:[^()]|\([^()]*\))*\))?\s*)*)(?:private|protected|public)\s+(?:(?:final|static)\s+)*([\w.<>\[\], ?]+?)\s+(\w+)\s*(?:=[^;]*)?;/g;
  for (const m of body.matchAll(fieldRe)) {
    const ann = m[1] ?? "";
    const [fname, ftype] = isKotlin ? [m[2], m[3]] : [m[3], m[2]];
    if (/@Transient\b|@OneToMany\b|@ManyToMany\b/.test(ann) || /\bstatic\b/.test(m[0])) continue;
    const fk = /@(?:ManyToOne|OneToOne)\b/.test(ann);
    const jc = ann.match(/@(?:JoinColumn|Column)\s*\([^)]*?name\s*=\s*"([^"]+)"/);
    const col = { name: jc ? jc[1] : fk ? snake(fname) + "_id" : snake(fname), type: ftype.trim(), pk: /@Id\b/.test(ann), fk };
    if (fk) t.refs.push({ to: ftype.trim().replace(/\?$/, ""), toCol: "id", col: col.name });
    t.columns.push(col);
  }
  return [t];
}

// ---- SQL migrations --------------------------------------------------------
export function sqlTables(text, rel) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, "");
  const out = [];
  const re = /CREATE\s+(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[`"\[]?\w+[`"\]]?\.)?[`"\[]?\w+[`"\]]?)\s*\(/gi;
  for (const m of src.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    const close = matchBracket(src, open);
    if (close < 0) continue;
    const name = unquote(m[1].split(".").pop());
    const t = { name, columns: [], refs: [], files: new Set([rel]), alias: new Set(), fileFor: rel };
    const pkCols = new Set();
    for (const line of splitTop(src.slice(open + 1, close))) {
      const head = line.replace(/^CONSTRAINT\s+\S+\s+/i, "");
      let cm;
      if ((cm = head.match(/^PRIMARY\s+KEY\s*\(([^)]*)\)/i))) cm[1].split(",").forEach((c) => pkCols.add(unquote(c.trim())));
      else if ((cm = head.match(/^FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+((?:[`"\[]?\w+[`"\]]?\.)?[`"\[]?\w+[`"\]]?)\s*(?:\(([^)]*)\))?/i))) {
        for (const c of cm[1].split(",")) t.refs.push({ to: unquote(cm[2].split(".").pop()), toCol: cm[3] ? unquote(cm[3].split(",")[0].trim()) : "id", col: unquote(c.trim()) });
      } else if (/^(UNIQUE|CHECK|INDEX|KEY|EXCLUDE|FULLTEXT|CONSTRAINT)\b/i.test(head)) continue;
      else if ((cm = line.match(/^([`"\[]?\w+[`"\]]?)\s+([A-Za-z_][\w]*(?:\s*\([^)]*\))?)/))) {
        const col = { name: unquote(cm[1]), type: cm[2].replace(/\s+/g, ""), pk: /PRIMARY\s+KEY/i.test(line), fk: false };
        const rm = line.match(/REFERENCES\s+((?:[`"\[]?\w+[`"\]]?\.)?[`"\[]?\w+[`"\]]?)\s*(?:\(([^)]*)\))?/i);
        if (rm) {
          col.fk = true;
          t.refs.push({ to: unquote(rm[1].split(".").pop()), toCol: rm[2] ? unquote(rm[2].trim()) : "id", col: col.name });
        }
        t.columns.push(col);
      }
    }
    for (const c of t.columns) {
      if (pkCols.has(c.name)) c.pk = true;
      if (t.refs.some((r) => r.col === c.name)) c.fk = true;
    }
    out.push(t);
  }
  return out;
}

// ---- Prisma ----------------------------------------------------------------
export function prismaTables(text, rel) {
  const src = text.replace(/\/\/.*$/gm, "");
  const modelNames = new Set([...src.matchAll(/^\s*model\s+(\w+)\s*\{/gm)].map((m) => m[1]));
  const out = [];
  for (const m of src.matchAll(/^\s*model\s+(\w+)\s*\{/gm)) {
    const close = matchBracket(src, m.index + m[0].length - 1);
    if (close < 0) continue;
    const body = src.slice(m.index + m[0].length, close);
    const tmap = body.match(/@@map\(\s*"([^"]+)"/);
    const t = { name: tmap ? tmap[1] : m[1], columns: [], refs: [], files: new Set([rel]), alias: new Set([m[1]]), fileFor: rel };
    const compositePk = new Set((body.match(/@@id\(\s*\[([^\]]*)\]/)?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
    const fieldCol = new Map();
    const relations = [];
    for (const line of body.split("\n")) {
      const fm = line.trim().match(/^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/);
      if (!fm || line.trim().startsWith("@@")) continue;
      const [, fname, ftype, isList, , attrs] = fm;
      if (modelNames.has(ftype)) {
        const rel = attrs.match(/@relation\([^)]*fields:\s*\[([^\]]*)\][^)]*references:\s*\[([^\]]*)\]/);
        if (rel && !isList) relations.push({ to: ftype, fields: rel[1].split(",").map((s) => s.trim()), refs: rel[2].split(",").map((s) => s.trim()) });
        continue; // relation object field, not a column
      }
      if (isList) continue;
      const mapped = attrs.match(/@map\(\s*"([^"]+)"/);
      const col = { name: mapped ? mapped[1] : fname, type: ftype, pk: /@id\b/.test(attrs) || compositePk.has(fname), fk: false };
      fieldCol.set(fname, col);
      t.columns.push(col);
    }
    for (const r of relations)
      r.fields.forEach((f, i) => {
        const c = fieldCol.get(f);
        if (c) {
          c.fk = true;
          t.refs.push({ to: r.to, toCol: r.refs[i] ?? "id", col: c.name });
        }
      });
    out.push(t);
  }
  return out;
}

// ---- merge + normalise -------------------------------------------------------
export function detectTables(files) {
  const found = [];
  for (const f of files) {
    if (f.lang === "js") found.push(...drizzleTables(f.text, f.rel));
    else if (f.lang === "jvm") found.push(...jpaTables(f.text, f.rel));
    else if (f.lang === "sql") found.push(...sqlTables(f.text, f.rel));
    else if (f.lang === "prisma") found.push(...prismaTables(f.text, f.rel));
  }
  const byName = new Map();
  for (const t of found) {
    const cur = byName.get(t.name);
    if (!cur) {
      byName.set(t.name, t);
      continue;
    }
    for (const c of t.columns) {
      const ex = cur.columns.find((x) => x.name === c.name);
      if (!ex) cur.columns.push(c);
      else {
        ex.pk ||= c.pk;
        ex.fk ||= c.fk;
        if (!ex.type && c.type) ex.type = c.type;
      }
    }
    cur.refs.push(...t.refs);
    t.files.forEach((x) => cur.files.add(x));
    t.alias.forEach((x) => cur.alias.add(x));
  }
  const lookup = new Map();
  for (const t of byName.values()) {
    lookup.set(t.name, t.name);
    lookup.set(t.name.toLowerCase(), t.name);
    t.alias.forEach((a) => lookup.set(a, t.name));
  }
  const tables = [...byName.values()];
  for (const t of tables) {
    const seen = new Set();
    t.refs = t.refs
      .map((r) => ({ ...r, to: lookup.get(r.to) ?? lookup.get(r.to.toLowerCase()) ?? null }))
      .filter((r) => r.to && r.to !== t.name && !seen.has(r.to + ":" + r.col) && seen.add(r.to + ":" + r.col));
    for (const c of t.columns) if (t.refs.some((r) => r.col === c.name)) c.fk = true;
  }
  return tables;
}

/** Code -> table edges: [{file, table}] */
export function codeTableEdges(files, tables) {
  const edges = [];
  const byAlias = new Map();
  const byName = new Map();
  for (const t of tables) {
    byName.set(t.name, t);
    t.alias.forEach((a) => byAlias.set(a, t));
  }
  const add = (file, t) => {
    if (!t || t.files.has(file)) return;
    edges.push({ file, table: t.name });
  };
  for (const f of files) {
    if (f.lang === "js") {
      for (const m of f.text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from/g))
        for (const n of m[1].split(",")) add(f.rel, byAlias.get(n.trim().split(/\s+as\s+/)[0]));
      for (const m of f.text.matchAll(/\.from\(\s*["'`]([\w.-]+)["'`]\s*\)/g)) add(f.rel, byName.get(m[1].split(".").pop()));
    } else if (f.lang === "rust") {
      for (const m of f.text.matchAll(/table_name\s*=\s*"?(\w+)"?/g)) add(f.rel, byName.get(m[1]));
      for (const s of f.text.matchAll(/"((?:[^"\\]|\\.)*)"/g))
        for (const m of s[1].matchAll(/\b(?:FROM|JOIN|INTO)\s+["`]?(\w+)/gi)) add(f.rel, byName.get(m[1]));
    } else if (f.lang === "jvm") {
      if (/@Entity\b/.test(f.text)) for (const t of tables) if (t.files.has(f.rel)) edges.push({ file: f.rel, table: t.name, own: true });
    }
  }
  return edges;
}
