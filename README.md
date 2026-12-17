# Codemap

<p align="center"><img src="docs/media/demo.gif" alt="Codemap demo: map, history, walkthrough, diff, diagnosis" width="860"></p>

<p align="center"><a href="docs/media/demo.mp4">Watch the demo as MP4</a></p>

| The map | Pick a commit | Walkthrough |
|---|---|---|
| ![map](docs/media/map.png) | ![history](docs/media/history.png) | ![walkthrough](docs/media/walkthrough.png) |

| Before / after, file by file | Diagnosis | Reach |
|---|---|---|
| ![diff](docs/media/code-diff.png) | ![diagnosis](docs/media/diagnosis.png) | ![reach](docs/media/reach.png) |

| Heat (what changes most) |
|---|
| ![heat](docs/media/heat.png) |

<sub>Screens are from the bundled Shelf example. Regenerate with `npm run media` (needs Chrome and ffmpeg).</sub>


Turn a repo into an interactive map: system → containers a person would name → groups → files, drawn as nested boxes you open in place. Arrows come from real imports, database boxes show real tables with PK/FK markers, and a commit timeline lights up what each change touched.

The output is **one self-contained HTML file** that opens straight from disk. No server, no network, no web fonts.

This repo is a [Claude Code skill](https://docs.claude.com/en/docs/claude-code/skills): Claude writes the model (the names and grouping), and the scanner supplies the facts.

## Install as a skill

```bash
git clone <this-repo> ~/.claude/skills/codemap      # personal skill
# or: git clone <this-repo> <your-project>/.claude/skills/codemap
```

Then ask Claude Code: *"Map this repo with codemap."*

Requirements: Node 18+ and `git`. No `npm install`; ELK.js is vendored.

## Use it by hand

```bash
node examples/make-shelf.mjs                 # builds a demo repo with 4 commits
node build.mjs examples/shelf.json           # -> examples/codemap.html
```

Open `examples/codemap.html`. For your own repo, write `.codemap/model.json` (see `references/model-schema.md`) and run `node build.mjs .codemap/model.json`.

Flags: `--since <date>` `--no-history` `--no-diffs` `--diff-cap <kb>` `--no-source` `--source-kb <n>` `--turns <n>` `--out <dir>` `--share`.

## Viewer keys

`double-click` open/close (or open a changed file's diff) · `drag` pan / move one box · `Ctrl/Cmd+wheel` zoom · `/` find · `W` walkthrough · `U` split/unified · `J`/`K` hunks · `0` fit · `?` help.

## What it understands

Imports for JS/TS/Svelte (tsconfig paths, workspaces, `exports` maps), Python, Go, Rust, Java/Kotlin, Apex (+ Salesforce LWC), C/C++. Tables from Drizzle, JPA, SQL migrations and Prisma. Optional Next.js mode links `fetch("/api/…")` to route handlers.

## Safety

Read-only on your repo (git runs through argument arrays only, never touches refs, worktree or stash). Secrets are redacted from every output file. Nothing is ever posted anywhere. Review any map of a private repo before you share it, and use `--share` to strip local paths.

## Status

Core and the optional server are built and tested (`npm test`, 27 tests). Replay internals (`replay.mjs`) and the isolated "test this out in repo" stack are interface-only: the spec for them has not been supplied. The Claude-turns hook (`turnhook.mjs`) is also not built. See `DECISIONS.md` for every choice made where the spec was open.

## Heat and motion

- **Heat (`H`)**: tints boxes by how often they changed in the git history, so the busy parts of a codebase glow. Groups take their hottest file.
- **FX**: arrows you select flow in the direction of the dependency, selecting or a live file change sends a ripple out from the box, and a soft lamp follows the pointer. Off automatically for `prefers-reduced-motion`; toggle with the FX button.

The light, ripple and cloth scenes of the "HTML-in-Canvas Explained" showcase were the inspiration (concepts only; none of its code is used).

## Diagnosis, reach and export (work offline)

- **Diagnose (`D`)**: reads the import arrows and lists dependency cycles, groups that depend on each other, groups whose imports mostly leave them, and hotspots (many dependents x frequent change). Click a finding to light up the files involved; groups show a warning count; "Copy fix tasks" gives Claude Code a ready list.
- **Reach**: on a selected box, Reach down/up/both highlights everything it transitively depends on or that depends on it. `Esc` clears.
- **Export**: PNG (2x) or SVG of the current map, with the active highlight in the title.

These were inspired by [archify](https://github.com/tt-a1i/archify) (Apache-2.0), whose Architecture Diagnosis, reach tracing and share exports are the idea source. No archify code is used; Codemap computes everything from its own scan.

## Optional server

```bash
node serve.mjs .codemap/model.json      # then open http://127.0.0.1:8787/
```

Ask Claude about a box, narrated walkthrough, Claude review (copy as markdown, or "Post to GitHub…" which asks for confirmation and posts a COMMENT review only), PRs panel (`P`, needs `gh`; PR heads are fetched only into `refs/codemap/pr/*`), live view (`L`) and whole-file diff context. Security: 127.0.0.1 only, Host check, random 24-byte token per start, POSTs also require a same-origin `Origin`, `/ask` runs `claude -p --tools Read,Grep,Glob --strict-mcp-config`, max 3 at once.

## Layout

```
SKILL.md            skill entry point for Claude
build.mjs           scanner / page builder
serve.mjs           optional local server (ask, review, PRs, live)
replay.mjs          replay interface (internals not specified yet)
viewer.html         template for codemap.html
lib/                glob, model, walker, resolvers, db, git, redact, summary
vendor/             ELK.js (EPL-2.0)
examples/           shelf.json + demo repo generator
references/         model schema
test/               fixtures + tests
```
