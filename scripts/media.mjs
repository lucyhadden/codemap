// Regenerates the README screenshots and demo video from the bundled Shelf example (never your own repos).
//   node examples/make-shelf.mjs && node build.mjs examples/shelf.json
//   npm i --no-save playwright-core && node scripts/media.mjs      (needs Chrome installed; ffmpeg for the mp4/gif)
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "media");
const page_url = pathToFileURL(path.join(ROOT, "examples", "codemap.html")).href;
fs.mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 720 }, colorScheme: "dark" });
const page = await ctx.newPage();
await page.goto(page_url); await wait(1500);
// video = timed screenshots (so no Playwright ffmpeg download is needed); ffmpeg stitches them with real timings
const FR = path.join(OUT, "_frames"); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR, { recursive: true });
const frames = []; let recording = true;
const rec = (async () => { let i = 0, last = Date.now(); while (recording) { const f = path.join(FR, String(i++).padStart(5, "0") + ".jpg"); await page.screenshot({ path: f, type: "jpeg", quality: 88 }).catch(() => {}); const t = Date.now(); frames.push([f, (t - last) / 1000]); last = t; } })();
const shot = (n) => page.screenshot({ path: path.join(OUT, n + ".png") });
const cm = (fn, ...a) => page.evaluate(fn, ...a);

await cm(() => { localStorage.clear(); });
await page.reload(); await wait(1500);
await cm(async () => { const c = window.__codemap; for (const id of c.N.keys()) { const n = c.N.get(id); if (n.children.length && !c.open.has(id)) c.toggle(n); } });
await wait(1200);
await page.keyboard.press("0"); await wait(900); await shot("map");
await page.keyboard.press("h"); await wait(700); await shot("heat"); await page.keyboard.press("h"); await wait(400);

// pick a commit
const chips = await page.$$("#tlc .c"); await chips[chips.length - 2].click(); await wait(1200); await shot("history");

// walkthrough
await page.keyboard.press("w"); await wait(1500); await shot("walkthrough");
for (let i = 0; i < 2; i++) { await page.keyboard.press("ArrowRight"); await wait(2200); }
await page.keyboard.press("w"); await wait(500);

// whole history, one file's before/after
await page.keyboard.press("Escape");
await chips[0].click(); await chips[chips.length - 1].click({ modifiers: ["Shift"] }); await wait(900);
await cm(() => window.__codemap.openCode("f:app/api/books/route.ts")); await wait(1200); await page.click("#ctabs button:nth-child(2)").catch(() => {}); await wait(1200); await shot("code-diff");
await page.keyboard.press("u"); await wait(1200);
await page.keyboard.press("Escape"); await wait(600);

// diagnosis
await page.keyboard.press("d"); await wait(1200); await shot("diagnosis");
await page.keyboard.press("Escape"); await wait(500);

// reach on a file
await cm(async () => { const c = window.__codemap; const id = [...c.N.keys()].find((k) => k.startsWith("f:") && k.includes("db")) || [...c.N.keys()].find((k) => k.startsWith("f:")); await c.select(id); });
await wait(800);
await page.click("#iR2").catch(() => {}); await wait(1500); await shot("reach");
await page.keyboard.press("Escape"); await wait(800);
await page.keyboard.press("Escape"); await wait(600);

recording = false; await rec; await ctx.close(); await browser.close();
const list = frames.slice(1).map(([f, d], k) => `file '${f}'\nduration ${Math.max(0.03, frames[k + 1][1]).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1)[0]}'\n`;
fs.writeFileSync(path.join(FR, "list.txt"), list);
const ff = (a) => spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" });
ff(["-f", "concat", "-safe", "0", "-i", path.join(FR, "list.txt"), "-vf", "fps=15,format=yuv420p", "-c:v", "libx264", "-crf", "24", "-movflags", "+faststart", path.join(OUT, "demo.mp4")]);
ff(["-i", path.join(OUT, "demo.mp4"), "-vf", "fps=10,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", path.join(OUT, "demo.gif")]);
fs.rmSync(FR, { recursive: true, force: true });
console.log("media written to", OUT);
