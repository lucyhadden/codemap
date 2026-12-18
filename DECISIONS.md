# Decisions

Choices made where the spec was OPEN, garbled by dictation, or silent. Change any of these freely.

| Topic | Decision |
|---|---|
| Name | **Codemap** everywhere. The spec said "Codamap" (and "Codemap" for the same tool); renamed to Codemap on request. |
| Skill layout | The repo root *is* the skill: `SKILL.md`, `build.mjs`, `viewer.html`, `lib/`, `vendor/`, `examples/`, `references/`, `test/`. |
| Model location | `<repo>/.codemap/model.json`. `root` defaults to the folder above it ("the folder above Codemap"). Output is written next to the model (override with `--out`). The `.codemap` folder is skipped by the walker (dot-dirs). |
| Token meta tag name | `codemap-token` (`<meta name="codemap-token" content="...">`). The preview tag is `codemap-preview`. Not used until `serve.mjs` exists; the viewer only checks for its presence. |
| Node-ID file | `index.json`: flat list of `{id, kind, name, path, parent}`. |
| "Test litter" skip list | Read as generated test output and caches: `coverage`, `__snapshots__`, `htmlcov`, `test-results`, `playwright-report`. Test *source* files are not skipped. |
| C/C++ extensions | `.c .cc .cpp .cxx .h .hpp .hxx .hh .ipp .inl .tpp`. |
| Git log field order | `%H %h %an %aI %s` (hash, short hash, author, ISO date, subject), separated by `\x1f`, records by `\x1e`. |
| History cap | Default 100 commits per repo (`-n`), merged list capped at 300. |
| `diffs.json` on `file://` | Browsers block `fetch` of sibling files from `file://`. The build writes `diffs.json` **and** `diffs.js` (`window.__CODEMAP_DIFFS = {...}`); the viewer loads `diffs.js` lazily with a `<script>` tag, so it works offline from `file://`. Keep it next to `codemap.html`. `--diff-cap` is in KB (default 3072). |
| Arrow deltas | Computed by scanning before/after blobs with the **current** file index, so arrows to files that no longer exist are not counted. |
| Renamed or deleted files | The timeline maps a commit's files by their *current* path; files not on the map count towards the `out` counter. |
| `/blob` hash length, model regex, `/events` shapes | Belong to `serve.mjs` (next round). Suggested: `^[0-9a-f]{4,64}$`, `^[A-Za-z0-9._-]{1,80}$`, `{t:"p"}` / `{t:"f", path, ts}`. |
| Implicit tsconfig alias | `@/` and `~/` resolve to `<root>/src/` then `<root>/` when no tsconfig alias matched. |
| Claude-turns row | Reads `.git/codemap-turns.json` if present, tolerant of shape (`[{title|prompt, time, files:[path or {path,add,del}]}]`). The turn hook that writes it is not built. |
| Walkthrough order | Overview, then for each changed group (biggest first, max 8) the group step followed by up to 3 of its biggest changed files (18 file steps total, lock files and snapshots skipped), then "other changes", then review. |
| Trunk branches | Merged trunk arrows between collapsed boxes are implemented. The thin per-file "branch" lines under an open shared ancestor are **not** yet drawn. |
| Rust re-exports | `pub use` re-exports are followed up to 2 levels from the module a path resolves to. |
| `/events` shapes | `{t:"hello"}` on connect, `{t:"p"}` heartbeat every 15 s, `{t:"f", path, ts}` per changed file (debounced 400 ms per path). |
| `/blob` | Hash must match `^[0-9a-f]{4,64}$`; tries every repo; 404 if git fails, 413 over 2 MB or binary. |
| Model allow-list | `^[A-Za-z0-9._-]{1,80}$`. The viewer's picker offers default, opus, sonnet, haiku. |
| Extra hardening | Host header must be `127.0.0.1:<port>`/`localhost:<port>` (DNS rebinding); GETs that carry an `Origin` must match too; a CSP is injected only when served, with `frame-src` limited to the `preview.json` live origin. |
| Server config | `preview.json` next to the model: `{"live": "http://localhost:3000", "commands": {}}`. Replay is enabled by the file `replay/enabled` next to the model (the "opt-in flag"). |
| Patch format | Stored patches start with an `index old..new` line (blob ids) so the viewer can request whole files via `/blob`. |
| PR/branch changes | Appear as an extra timeline row (`pr:<repo>:<n>`, `branch:<repo>:<name>`); diffs are returned by `/prs/change`, held in memory, not written to disk. Review of a PR reads those. |
| Review | Prompt marks PR text, commits and diffs as data inside `<data>` tags; reply is JSON only; parsed and clamped (15 comments, 8 for one file; kind, severity, category and confidence validated; sorted most severe first). Each comment carries problem, impact, fix, optional replacement code for a line range (`line`..`endLine`) and alternatives; the review adds a verdict reason, risks, tests to add and strengths. Older replies with only `body` still parse. Posting to GitHub is opt-in: "Post to GitHub…" in the review step (PRs only) shows a confirm dialog, then `POST /prs/post-review` runs `gh api .../pulls/N/reviews` with event `COMMENT` only (never approve or request changes). Comments GitHub cannot anchor fall back into the review text. This relaxes the original "never posts" rule at the user's request; it is the only write to GitHub. |
| Not specified, so interface-only | `replay.mjs` (returns an error), `/stack/*` (501), `turnhook.mjs` (not built). The viewer has the Replay panel and the "Test this out in repo" button wired to those routes. |
| Toolbar | Condensed to Walkthrough, Find, **Review ▾** (server only: review now, PRs, live, replay, model) and **Map ▾** (diagnose, heat, motion, export, theme), plus `?`. The code view tucks "Whole file" and "Copy review" under **More ▾**. Keyboard shortcuts are unchanged. |
| Licence | MIT (see `LICENSE`); swap it if you prefer another. |
