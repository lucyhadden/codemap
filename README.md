# Codemap

**See how a codebase fits together.** Codemap turns a repo into one interactive map: nested boxes for the areas of the code, arrows from the real imports, database tables with their keys, and a git timeline that lights up what any change touched.

<p align="center"><img src="docs/media/02-history-walkthrough.gif" alt="Picking a commit, then a guided walkthrough with before/after diffs" width="860"></p>
<p align="center"><sub>Pick a commit, press <kbd>W</kbd>, and Codemap walks you through the change. <a href="docs/media/demo.mp4">Watch the full tour, about two minutes (MP4)</a>.</sub></p>

The output is **one self-contained HTML file** that opens straight from disk: no server, no network, no web fonts. It is also a [Claude Code skill](https://docs.claude.com/en/docs/claude-code/skills): Claude writes the model (the names and grouping a person would use), and the scanner supplies the facts.

## Install

You need Node 18+ and `git`. There is nothing to `npm install` (the layout engine is vendored).

**As a Claude Code skill** (recommended)

```bash
git clone https://github.com/lucyhadden/codemap ~/.claude/skills/codemap
```

Then, in any repo, ask Claude Code: *"Map this repo with codemap."* It reads the repo, writes `.codemap/model.json`, builds the map and tells you what to open.

**Or by hand**

```bash
git clone https://github.com/lucyhadden/codemap && cd codemap
node examples/make-shelf.mjs                   # a small demo repo with 6 commits
node build.mjs examples/shelf.json             # writes examples/codemap.html
open examples/codemap.html                     # macOS; use xdg-open / start elsewhere
```

For your own repo, write `.codemap/model.json` (field reference in [`references/model-schema.md`](references/model-schema.md); copy the shape of [`examples/shelf.json`](examples/shelf.json)) and run `node build.mjs .codemap/model.json`. Keep `diffs.js` next to `codemap.html`, because the diff view loads it.

## What it does

The top bar stays small: **Walkthrough**, **Find**, **Map ▾** (diagnose, heat map, motion effects, PNG / SVG export, theme) and, when the [local server](#optional-live-server) is running, **Review ▾** (Claude review, pull requests, live view, replay and which Claude model to use). Every feature also has its key (`?` lists them).

### The map

<p align="center"><img src="docs/media/01-overview.gif" alt="Opening boxes, reading arrows and tables, finding a file" width="860"></p>

- **Nested boxes** you open in place: system → containers → groups → files. **Double-click a box** to open the next level of detail (the view zooms in), and keep going all the way down to individual files. Double-click a file to see its diff, or its source if it has not changed. Double-click an open box to close it (there is no separate open button), press `[` to go up a level, or click the path on the info card.
- **Arrows are real imports**, resolved for JS/TS/Svelte (tsconfig paths, workspaces, `exports` maps), Python, Go, Rust, Java/Kotlin, Apex and Salesforce LWC, and C/C++.
- **Database tables** from Drizzle, JPA, SQL migrations and Prisma, with PK/FK markers.
- **Find** (`/`): type a few letters and jump straight to any box, file or table. Drag a box and it stays where you put it. Six themes (**Map ▾**).
- **Follow the data**: click any box and its connections light up as animated dashed arrows, flowing in the direction of the dependency (always on; it only stops if your system asks for reduced motion).

| The map | Find | Click a box to follow its arrows |
|---|---|---|
| ![The map](docs/media/map.png) | ![Find](docs/media/find.png) | ![Reach](docs/media/reach.png) |

<p align="center"><img src="docs/media/05-drill-down.gif" alt="Double-clicking down from a container to a file's source" width="860"></p>

### History and walkthrough

- A **timeline** of every commit. Click one (shift for a range, ⌘/Ctrl to add): the files it touched light up with +/− counts, and arrows added or removed by the change are drawn green or red.
- **Walkthrough** (`W`): an overview, then each changed area, then individual files, then a [Claude review](#claude-review) step. Step with ◀ ▶ or hit Play.
- **Before / after, file by file**: GitHub-style split or unified diff with line numbers, syntax colour and changed-word highlighting. `J`/`K` jump between hunks.

| Pick a commit | Walkthrough | File by file |
|---|---|---|
| ![history](docs/media/history.png) | ![walkthrough](docs/media/walkthrough.png) | ![diff](docs/media/code-diff.png) |

### Diagnose, reach and export

<p align="center"><img src="docs/media/03-diagnose-reach.gif" alt="Diagnosis findings and reach tracing" width="860"></p>

- **Diagnose** (`D`) reads the import arrows and lists dependency cycles, groups that depend on each other, and hotspots (many dependents, changed often). Click a finding to see the files involved. Groups show a ⚠ count. "Copy fix tasks" gives Claude Code a ready list.
- **Reach**: select a box and trace everything it depends on, or everything that depends on it, however indirectly.
- **Export** the current view as a PNG (2×) or SVG from **Map ▾**.

| Diagnosis | Reach |
|---|---|
| ![diagnosis](docs/media/diagnosis.png) | ![reach](docs/media/reach.png) |

### Heat and motion

<p align="center"><img src="docs/media/04-heat-fx.gif" alt="Heat map and flowing arrows" width="860"></p>

- **Heat map** (`H`, or **Map ▾**) tints boxes by how often they changed, so the busy parts of a codebase glow.
- **Motion effects**: selecting a box sends a ripple out from it and a soft lamp follows the pointer (toggle in **Map ▾**; off for `prefers-reduced-motion`). The flowing dashed arrows on a selected box are always on.

![Heat](docs/media/heat.png)

### Optional live server

```bash
node serve.mjs .codemap/model.json      # then open http://127.0.0.1:8787/
```

The same page, plus the features that need a live connection:

- **Ask Claude** about any box (right-click), and a **narrated walkthrough** where Claude explains each step.
- **PRs panel** (`P`, needs the [`gh` CLI](https://cli.github.com)): every open PR in the repos on the map, and your own branch when it is ahead or has uncommitted changes. "Load & walk through" opens one as the change.
- **Claude review** of any commit, range or PR: see [below](#claude-review).
- **Live view** (`L`): your running dev server in a frame, with files pulsing on the map as they change.

The server binds to 127.0.0.1, needs a per-start token, and runs `claude -p` with read-only tools. It needs the [`claude` CLI](https://docs.claude.com/en/docs/claude-code) for ask, narration and review. PR heads are fetched only into `refs/codemap/pr/*`; your branches, working tree and stash are never touched.

### Claude review

<p align="center"><img src="docs/media/06-review.gif" alt="Running a Claude review: findings ranked by severity, each with the problem, impact, fix and replacement code" width="860"></p>

Pick a change on the timeline (or load a PR), then **Review ▾ → Review selected changes**, or go to the last step of the walkthrough. Claude reads the repo's own guidance (AGENTS.md, CLAUDE.md, CONTRIBUTING), then the callers, callees and tests around each change and similar code elsewhere. It replies with:

- a **verdict** with the reason for it, and a summary that names the biggest risk;
- **findings ranked critical / high / medium / low**, each with the problem (and a concrete case where it fails), why it matters, step-by-step how to fix it, **replacement code** shown as a before / after you can copy, alternatives, a category and a confidence;
- **risks** to the system as a whole, **tests to add** and **strengths**, in sections you can open and close.

Filter the findings by severity, and open any one in the diff, where every finding also sits under the lines it is about. "Review file" in the diff view reviews just that file. **Copy review** gives you markdown. On a PR, "Post to GitHub…" asks you to confirm, then posts a COMMENT review: replacement code goes up as GitHub suggestions you can apply, ranges that GitHub can't anchor fall back to one line, and the text is kept under GitHub's size limit. The demo above replays a real review of the Shelf example's last commit; it caught the circular import that Diagnose also flags.

| Findings by severity | Under the lines in the diff |
|---|---|
| ![review](docs/media/review.png) | ![review in the diff](docs/media/review-inline.png) |

## Keys

`double-click` drill into a box, down to files · `[` up a level · `drag` pan or move one box · `Ctrl/Cmd+wheel` zoom · `/` find · `W` walkthrough · `D` diagnose · `H` heat · `U` split/unified · `J`/`K` hunks · `P` PRs · `L` live · `0` fit · `Esc` clear · `?` help.

Build flags: `--since <date>` `--no-history` `--no-diffs` `--diff-cap <kb>` `--no-source` `--source-kb <n>` `--turns <n>` `--out <dir>` `--share`.

## Safety

Read-only on your repo: git runs through argument arrays only, and never touches refs, worktree or stash. Secrets are redacted from every output file. The only thing that can write to GitHub is the "Post to GitHub…" button, after a confirmation. Review any map of a private repo before you share it, and use `--share` to strip local paths.

## Status

Built and tested (`npm test`, 30 tests): the scanner, resolvers, viewer, and the optional server. **Not built:** `replay.mjs` (before/after video replay), the isolated "test this out in repo" stack, and the Claude-turns hook. They have routes and UI placeholders that say so. [`DECISIONS.md`](DECISIONS.md) records every choice made where the spec was open.

## Repo layout

```
SKILL.md            skill entry point for Claude
build.mjs           scanner / page builder
serve.mjs           optional local server (ask, review, PRs, live)
viewer.html         template for codemap.html
lib/                glob, model, walker, resolvers, db, git, redact, summary, review, prs
vendor/             ELK.js layout engine (EPL-2.0)
examples/           shelf.json + demo repo generator
scripts/media.mjs   regenerates the screenshots and videos in docs/media
references/         model schema
test/               fixtures + tests
```

## Regenerating the media

The screenshots and videos in this README are recorded from the bundled Shelf example (never a real repo) by `scripts/media.mjs`. You need Chrome (or set `CODEMAP_CHROME` to another Chromium) and [ffmpeg](https://ffmpeg.org). The review clip runs the real local server with a stand-in for `claude` that replays [`scripts/media-review.json`](scripts/media-review.json), a real Claude review saved so recording never calls the API.

```bash
npm i --no-save playwright-core
npm run media
```

## Credits

Heat, flow and ripple effects take their ideas from the light, water and cloth scenes of the "HTML-in-Canvas Explained" showcase. Diagnosis, reach tracing and exports take their ideas from [archify](https://github.com/tt-a1i/archify) (Apache-2.0). Only ideas: no code from either is used. Layout by [ELK.js](https://github.com/kieler/elkjs).

## License

MIT, see [`LICENSE`](LICENSE).
