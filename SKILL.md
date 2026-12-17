---
name: codemap
description: Turn a code repository into an interactive, zoomable architecture map (nested boxes, import arrows, database tables with PK/FK, commit timeline) saved as one self-contained HTML file. Use when the user wants to understand, explore, document or present how a codebase fits together, or to see what a commit or PR touched. Trigger on "map this repo", "codemap", "architecture diagram of this codebase", "show me how this repo is structured".
---

# Codemap

Codemap has three parts:

1. **A model JSON** that you write for the repo: a tree of named boxes (system → containers → groups) and glob rules saying which files each group owns.
2. **`build.mjs`**, a scanner that walks the real repo, resolves imports into arrows, detects DB tables, reads git history, and combines everything with the model.
3. **`codemap.html`**, a single offline file (no network, no server) with the map, timeline and diff viewer.

The model is the only part that needs judgment. The scanner provides the facts (arrows, tables, history), and you provide the names and the grouping a person would use.

`<skill>` below means the folder this SKILL.md is in.

## Workflow

1. **Look at the repo first.** List the top-level folders, read the README and package manifests, and find the entry points. Work out the containers a person would name: frontend, server, worker, database, external services. Do not mirror the folder tree one-to-one.
2. **Write the model** at `<repo>/.codemap/model.json`. Read `<skill>/references/model-schema.md` for every field, and copy the shape of `<skill>/examples/shelf.json`. Rules of thumb:
   - Depth: world → system → containers → groups → files (files are added by the scanner).
   - Files are claimed by `paths` globs on leaf groups. **First matching rule wins, in tree order**, so put specific groups before catch-alls.
   - Give every box a one-line plain-English `summary`.
   - Mark utility hubs (shared, utils) with `"quiet": true` so they don't dominate the layout.
   - Add a `datastore` with `"tables": true` if the repo has a database. Tables are detected from Drizzle, JPA, SQL migrations and Prisma.
   - Add `external` nodes with `detect` rules (package globs, hosts, text) for outside services such as Stripe or S3.
   - Use `labels` to name arrows by protocol (`SQL`, `fetch`, `queue`) and `links` for connections the code can't show.
   - `.codemap/` sits next to the code, and `root` defaults to the folder above it.
3. **Build:**
   ```bash
   node <skill>/build.mjs <repo>/.codemap/model.json
   ```
   Output goes next to the model: `codemap.html`, `diffs.js`/`diffs.json`, `source.json`, `index.json`, `build-summary.json`.
4. **Fix what the build reports.** It prints any `UNPLACED` files that no group claims. Add or widen `paths`, or add `exclude` globs, and rebuild until the unplaced list is empty or intentionally ignored. Also check the arrow count looks plausible.
5. **Show the user.** Tell them to open `<repo>/.codemap/codemap.html` (it works from `file://`). Keep `diffs.js` next to it, which the diff viewer needs. If they plan to share the file, rebuild with `--share`, which removes local absolute paths.

Flags: `--since <date>`, `--no-history`, `--no-diffs`, `--diff-cap <kb>`, `--no-source`, `--source-kb <n>`, `--turns <n>`, `--out <dir>`, `--share`.

## Safety

- The scanner only reads files, and runs `git` through argument arrays, never a shell string.
- Secrets are redacted (`[secret removed]`) in every output file, including diffs and source. Still tell the user to review before sharing a map of a private repo.
- It never touches the repo's refs, working tree or stash, and writes to GitHub only when you click "Post to GitHub…" on a PR review and confirm (a COMMENT review, never an approval).
- Set `"editorUrl": false` in the model to keep absolute paths out of the page.

## Using the viewer (tell the user)

Double-click a box to open the next level of detail (it zooms in; keep going down to files; double-click a file for its diff or source; double-click an open box to close it; `[` goes up a level), drag a box to move only that box, and drag empty space to pan. Ctrl/Cmd+wheel zooms, `/` finds, `W` starts a walkthrough of the commits picked on the timeline, and `?` shows all keys. Right-click a box and choose "Copy for Claude Code" to paste its context into a Claude Code session.

## Diagnosis, reach and export (work offline)

- **Diagnose (`D`)**: reads the import arrows and lists dependency cycles, groups that depend on each other, groups whose imports mostly leave them, and hotspots (many dependents x frequent change). Click a finding to light up the files involved; groups show a warning count; "Copy fix tasks" gives Claude Code a ready list.
- **Reach**: on a selected box, Reach down/up/both highlights everything it transitively depends on or that depends on it. `Esc` clears.
- **Export**: PNG (2x) or SVG of the current map, with the active highlight in the title.

These were inspired by [archify](https://github.com/tt-a1i/archify) (Apache-2.0), whose Architecture Diagnosis, reach tracing and share exports are the idea source. No archify code is used; Codemap computes everything from its own scan.

## Optional live server

```bash
node <skill>/serve.mjs <repo>/.codemap/model.json     # http://127.0.0.1:8787/
```

It serves the same page plus everything that needs a live connection: **Ask Claude** about a box (right-click), **narrated walkthrough**, a **Claude review** of the picked changes (copy it as markdown, or post it to the PR with "Post to GitHub…" after a confirm), the **PRs panel** (`P`, needs the `gh` CLI), **Live** view with file-change pulses (`L`, set `{"live":"http://localhost:3000"}` in `preview.json` next to the model), and whole-file context in the diff view. It binds to 127.0.0.1, needs a per-start token, and asks run `claude -p` with Read/Grep/Glob only.

Without the server the page works exactly as before and those buttons stay hidden. Replay and "Test this out in repo" have their routes and UI but their internals were never specified, so they report that honestly.

## Checking the tool itself

```bash
npm test     # resolvers, DB detectors, redaction, end to end, and the server (fake claude, no API calls)
node examples/make-shelf.mjs && node build.mjs examples/shelf.json   # demo map
```
