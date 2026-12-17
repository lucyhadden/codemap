# Codemap model JSON schema

A complete worked example is in `examples/shelf.json`. Comments and trailing commas are allowed.

## Top level

| Field | Notes |
|---|---|
| `name` | string, required. Page title and localStorage key prefix. |
| `framework` | optional, only `"next"`. Page-root summaries for files under `app/`, and arrows from `fetch("/api/...")` to the matching `app/api/**/route.*` handler. |
| `exclude` | optional globs to skip, on top of the always-skipped list. |
| `includeRoots` | optional, C/C++ only. Extra include roots. |
| `open` | optional node IDs that start open. The root is always open. |
| `theme` | optional: `auto`, `light`, `dark`, `pastel`, `blueprint`, `neon`. |
| `summaryIgnore` | optional regex strings (case-insensitive). Comments that look like file summaries but should be skipped. |
| `publish` | always `false` in a real copy (a reminder, not enforced). |
| `editorUrl` | template for "open in editor": `{path}` (absolute) and `{line}`. Default `vscode://file/{path}:{line}`. `""`/`false` hides the button and key and keeps absolute paths out of the page. Forced off by `--share`. |
| `root` | repo root relative to the model file. Default: the folder above the model's folder. |
| `tree` | required. The root node. |
| `links` | optional manual edges. |
| `labels` | optional edge-label rules. |
| `notes` | optional file-summary overrides. |

## Nodes

- `id` (unique), `name`, `summary`, `children`.
- `kind`: `world` (root canvas), `actor`, `system`, `container`, `group`, `datastore`, `outside`, `external`. Defaults by depth: `world` at the root, `container` at depth 1, `group` below.
- `paths`: globs. **First matching rule wins, in tree order.** `**` crosses folders, `*` doesn't, `{a,b}` works. Matched against repo-relative `/` paths.
- `detect` (only on `external`): `{ packages: [glob], hosts: [regex], text: [regex], label }`. An arrow is drawn from any file whose imports match a package glob, or whose text matches an HTTP(S) host or text regex.
- `quiet: true`: utility hub. Its arrows show only when something connected is selected.
- `tables: true` (datastore): detected DB tables are placed inside it. If files are also claimed by the datastore they move into an auto-created `schema code` subgroup.

## links / labels / notes

- `links`: `{ from, to, label, weight }`. Ends are node IDs or repo paths, and `to` may be a glob. Manual links default to weight 10 (code arrows are 1), so they always show.
- `labels`: `{ from: glob, to: glob, contains?: substring, label }`. First match wins. `contains` also requires the source file text to include the literal substring.
- `notes`: `{ "path/suffix.ts": "ten word summary" }`. Keys match the end of a path exactly or after a `/`.

## Always skipped

Dot-folders, `node_modules`, `dist`, `build`, `target`, `out`, `__pycache__`, `venv`/`.venv`, `site-packages`, `vendor`, `Pods`, `.gradle`, `coverage`, `__snapshots__`, `htmlcov`, `test-results`, `playwright-report`, and files over 1 MB.

## Languages

JS/TS/Svelte, Java/Kotlin, Apex (`.cls`/`.trigger` only under `classes/`/`triggers/`), Python, C/C++, Go, Rust. Also `.sql` and `.prisma` for table detection.
