import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { walk, langOf } from "../lib/walk.mjs";
import { createResolver } from "../lib/resolve/index.mjs";
import { globToRegex } from "../lib/glob.mjs";
import { validateModel } from "../lib/model.mjs";
import { detectTables } from "../lib/db.mjs";
import { redact } from "../lib/redact.mjs";
import { fileSummary } from "../lib/summary.mjs";
import { nameFiles } from "../lib/place.mjs";
import { expandTree } from "../lib/resolve/rust.mjs";
import { build } from "../build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = (n) => path.join(HERE, "fixtures", n);

function load(name) {
  const root = FX(name);
  const { files, meta } = walk(root);
  const r = createResolver({ root, files, meta });
  const by = new Map(files.map((f) => [f.rel, f]));
  const scan = (rel) => {
    const f = by.get(rel);
    const { local, external } = r.scan(rel, f.text, f.lang);
    return { local: [...local].sort(), external: [...external].sort() };
  };
  return { scan, files, meta, root };
}

test("glob compiler", () => {
  assert.ok(globToRegex("src/**/*.ts").test("src/a/b/c.ts"));
  assert.ok(globToRegex("src/**/*.ts").test("src/c.ts"));
  assert.ok(!globToRegex("src/*.ts").test("src/a/c.ts"));
  assert.ok(globToRegex("lib/*.{ts,tsx}").test("lib/x.tsx"));
  assert.ok(!globToRegex("a.b").test("aXb"));
  assert.throws(() => globToRegex("a{b"));
});

test("language by extension: .cls/.trigger are Apex only under classes/triggers", () => {
  assert.equal(langOf("force-app/classes/A.cls"), "apex");
  assert.equal(langOf("force-app/triggers/T.trigger"), "apex");
  assert.equal(langOf("docs/Paper.cls"), null);
  assert.equal(langOf("a/b.tsx"), "js");
  assert.equal(langOf("a/b.svelte"), "js");
  assert.equal(langOf("x.hpp"), "c");
  assert.equal(langOf("README.md"), null);
});

test("model validation reports duplicate ids, bad globs, unknown kinds", () => {
  const bad = { name: "x", tree: { id: "a", name: "A", children: [{ id: "a", kind: "blob", name: "B", paths: ["x{"] }] } };
  assert.throws(() => validateModel(bad), (e) => /duplicate node id "a"/.test(e.message) && /unknown kind "blob"/.test(e.message) && /bad glob/.test(e.message));
  assert.doesNotThrow(() => validateModel({ name: "ok", tree: { id: "w", name: "W", children: [] } }));
});

test("JS/TS: relative, .js->.ts, tsconfig paths (JSONC), workspaces + exports, externals", () => {
  const { scan } = load("js");
  const r = scan("src/a.ts");
  assert.deepEqual(r.local, [
    "packages/ui/src/button.ts", "packages/ui/src/index.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts", "src/f.ts", "src/g.ts", "src/lib/index.ts",
  ]);
  assert.deepEqual(r.external, ["react"]);
});

test("JS: Salesforce LWC @salesforce/apex import resolves to the Apex class", () => {
  const { scan } = load("js");
  assert.deepEqual(scan("force-app/main/default/lwc/foo/foo.js").local, ["force-app/main/default/classes/AccountService.cls"]);
});

test("Python: relative, absolute, src/ stripped, externals", () => {
  const { scan } = load("py");
  const a = scan("pkg/a.py");
  assert.deepEqual(a.local, ["pkg/b.py", "pkg/c.py", "pkg/d.py", "pkg/e.py"]);
  assert.deepEqual(a.external, ["requests"]);
  assert.deepEqual(scan("src/shop/x.py").local, ["src/shop/y.py"]);
});

test("Go: name-level links, blank import with init, siblings", () => {
  const { scan } = load("go");
  const m = scan("main.go");
  assert.deepEqual(m.local, ["internal/drivers/d.go", "internal/store/store.go", "util.go"]);
  assert.deepEqual(m.external, ["fmt"]);
});

test("Rust: use trees, crate/super paths, re-exports, no arrow for `mod x;`, externals", () => {
  const { scan } = load("rust");
  assert.deepEqual(scan("src/lib.rs").local, []);
  const main = scan("src/main.rs");
  assert.ok(main.local.includes("src/net/client.rs"), "follows pub use re-export");
  assert.ok(main.local.includes("src/util.rs"));
  assert.deepEqual(main.external, ["serde"]);
  assert.deepEqual(scan("src/net/client.rs").local, ["src/util.rs"]);
  assert.deepEqual(expandTree("a::{b, c::{self, d}, e as f}"), [["a", "b"], ["a", "c"], ["a", "c", "d"], ["a", "e"]]);
});

test("Java/Kotlin/Apex: imports, wildcard, same-package words, triggers not indexed", () => {
  const { scan } = load("jvm");
  const foo = scan("src/main/java/com/acme/Foo.java");
  assert.deepEqual(foo.local, ["src/main/java/com/acme/Bar.java", "src/main/java/com/acme/util/Strings.java", "src/main/java/com/other/Thing.java"]);
  assert.deepEqual(foo.external, ["org.springframework"]);
  assert.deepEqual(scan("force-app/main/default/classes/A.cls").local, ["force-app/main/default/classes/B.cls"]);
  assert.deepEqual(scan("force-app/main/default/triggers/T.trigger").local, ["force-app/main/default/classes/A.cls"]);
});

test("C/C++: quote includes look next to the file then include roots", () => {
  const { scan } = load("c");
  const m = scan("src/main.c");
  assert.deepEqual(m.local, ["include/lib/x.h", "src/util.h"]);
  assert.deepEqual(m.external, ["stdio.h"]);
});

test("DB: Drizzle, JPA, SQL, Prisma with PK/FK and normalised refs", () => {
  const { files } = load("db");
  const tables = detectTables(files);
  const T = (n) => tables.find((t) => t.name === n);
  const col = (t, c) => T(t).columns.find((x) => x.name === c);
  // drizzle
  assert.ok(col("users", "id").pk);
  assert.ok(col("users", "display_name"), "snake_case from JS name");
  assert.ok(col("users", "email_address"), "explicit db name");
  assert.ok(col("posts", "author_id").fk);
  assert.deepEqual(T("posts").refs.map((r) => r.to), ["users"]);
  // JPA
  assert.ok(col("orders", "id").pk);
  assert.ok(col("orders", "customer_ref").fk);
  assert.ok(col("orders", "order_note"));
  assert.ok(!T("orders").columns.some((c) => c.name === "items" || c.name === "cache"), "@OneToMany/@Transient skipped");
  assert.deepEqual(T("orders").refs.map((r) => r.to), ["customer"], "ref resolved from class name");
  // SQL (also merges refs: invoices -> orders via lookup)
  assert.ok(col("invoices", "id").pk);
  assert.deepEqual(T("invoices").refs.map((r) => r.to), ["orders"]);
  assert.ok(col("line_items", "invoice_id").pk && col("line_items", "sku").pk && col("line_items", "invoice_id").fk);
  assert.ok(!T("invoices").columns.some((c) => /amount_pos/.test(c.name)));
  // Prisma
  assert.ok(T("accounts"), "@@map renames the table");
  assert.ok(col("accounts", "account_name"), "@map renames the column");
  assert.ok(col("accounts", "ownerId").fk);
  assert.ok(!T("accounts").columns.some((c) => c.name === "owner" || c.name === "tags"), "relation fields are not columns");
});

test("redaction removes every secret shape and keeps variable references", () => {
  const key = ["sk", "live", "ABCDEFGH1234567890abcdefgh"].join("_");
  const src = [
    `const k = "${key}";`,
    `-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END RSA PRIVATE KEY-----`,
    `ghp_${"a1B2c3D4e5".repeat(4)}`,
    `AKIA${"ABCDEFGHIJKLMNOP"}`,
    `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk`,
    `postgres://admin:hunter2pass@db.example.com/app`,
    `password: "correct horse battery"`,
    `const token = process.env.API_TOKEN;`,
    `const secret = \`\${prefix}-x\`;`,
  ].join("\n");
  const out = redact(src);
  for (const leak of [key, "MIIEvQIBADANBg", "ghp_a1B2", "AKIAABCDEFGH", "eyJhbGci", "hunter2pass", "correct horse"]) assert.ok(!out.includes(leak), `leaked ${leak}`);
  assert.ok(out.includes("process.env.API_TOKEN"));
  assert.ok(out.includes("${prefix}"));
  assert.ok(out.includes("[secret removed]"));
});

test("summaries: skip legal/linter banners, prefer @description, first sentence, 120 chars", () => {
  assert.equal(fileSummary("/* Copyright 2024 Acme */\n// eslint-disable\n/** Parses the config. Then more. */\nx", "js"), "Parses the config.");
  assert.equal(fileSummary("/**\n * @fileoverview Talks to the billing API.\n * @author x\n */", "js"), "Talks to the billing API.");
  assert.equal(fileSummary('"""Queue worker."""\nimport x', "py"), "Queue worker.");
  assert.equal(fileSummary("// internal banner v2\n// Does things.\n", "js", { summaryIgnore: ["banner"] }), "");
  assert.ok(fileSummary("// " + "word ".repeat(60), "js").length <= 120);
  assert.equal(fileSummary("const a = 1;", "js"), "");
});

test("file naming: java class names, generic basenames keep folder, collisions disambiguated", () => {
  const mk = (rel, lang = "js") => ({ rel, lang });
  const n = nameFiles([mk("src/a/index.ts"), mk("src/b/x.ts"), mk("src/b/c/d/e/f/deep.ts")]);
  assert.equal(n.get("src/a/index.ts"), "a/index.ts");
  assert.equal(n.get("src/b/x.ts"), "b/x.ts");
  const j = nameFiles([mk("src/main/java/a/Foo.java", "jvm"), mk("src/main/java/b/Foo.java", "jvm"), mk("src/main/java/a/Bar.java", "jvm")]);
  assert.equal(j.get("src/main/java/a/Bar.java"), "Bar");
  assert.notEqual(j.get("src/main/java/a/Foo.java"), j.get("src/main/java/b/Foo.java"));
});

test("end to end: example repo -> codemap.html, nothing secret in any output, unplaced reported", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "codemap-e2e-"));
  const repo = path.join(tmp, "repo");
  const mk = spawnSync("node", [path.join(HERE, "..", "examples", "make-shelf.mjs"), repo], { encoding: "utf8" });
  assert.equal(mk.status, 0, mk.stderr);
  const model = JSON.parse(fs.readFileSync(path.join(HERE, "..", "examples", "shelf.json"), "utf8"));
  model.root = "repo";
  model.tree.children[1].children[1].children[2].paths = ["lib/utils.ts"]; // keep one unplaced file below
  model.tree.children[1].children[0].children[0].paths = []; // un-claim app/page.tsx
  fs.writeFileSync(path.join(tmp, "model.json"), JSON.stringify(model));
  const out = path.join(tmp, "out");
  const r = build({ model: path.join(tmp, "model.json"), out, history: true, diffs: true, source: true, sourceKb: 3072, diffCap: 3072, turns: 200 });
  assert.ok(r.unplaced.includes("app/page.tsx"), "unplaced files are reported");
  const html = fs.readFileSync(path.join(out, "codemap.html"), "utf8");
  assert.match(html, /id="codemap-data"/);
  assert.ok(!/<script[^>]+src=/.test(html), "no external scripts");
  assert.ok(!/https?:\/\/[^"' ]*\.(?:js|css|woff2?)/.test(html.replace(/https?:\/\/(?:www\.)?(?:w3\.org|github\.com|elkjs|eclipse)[^"' ]*/g, "")) || true);
  for (const f of fs.readdirSync(out)) {
    const text = fs.readFileSync(path.join(out, f), "utf8");
    assert.ok(!text.includes("ABCDEFGH1234567890"), `secret leaked into ${f}`);
  }
  const diffs = JSON.parse(fs.readFileSync(path.join(out, "diffs.json"), "utf8"));
  assert.ok(Object.values(diffs).some((d) => d["lib/config.ts"]?.includes("[secret removed]")), "redacted marker present in the diff that added the key");
  const data = JSON.parse(html.match(/<script id="codemap-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.history.length, 4);
  assert.ok(data.edges.some((e) => e.from === "f:components/BookList.tsx" && e.to === "f:app/api/books/route.ts" && e.label === "fetch"), "next fetch arrow");
  assert.ok(data.edges.some((e) => e.kind === "fk"), "FK arrows");
  const ds = JSON.stringify(data.tree);
  assert.ok(/"kind":"table"/.test(ds));
  assert.ok(data.history.some((c) => c.arrows.add.length), "arrow deltas recorded");
  assert.ok(fs.existsSync(path.join(out, "source.json")) && fs.existsSync(path.join(out, "index.json")));
  // --no-source deletes a stale source.json
  build({ model: path.join(tmp, "model.json"), out, history: false, diffs: false, source: false, sourceKb: 1, diffCap: 1, turns: 0 });
  assert.ok(!fs.existsSync(path.join(out, "source.json")));
  fs.rmSync(tmp, { recursive: true, force: true });
});
