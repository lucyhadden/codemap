// Regenerates the README screenshots and feature videos from the bundled Shelf example (never your own repos).
//   npm i --no-save playwright-core     (drives your installed Chrome; ffmpeg must be on PATH)
//   npm run media
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs", "media");
const URL_ = pathToFileURL(path.join(ROOT, "examples", "codemap.html")).href;
fs.mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (a) => { const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...a], { stdio: "inherit" }); if (r.status !== 0) throw new Error("ffmpeg failed (is it installed?)"); };

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 720 }, colorScheme: "dark" });
const page = await ctx.newPage();
const cm = (fn, ...a) => page.evaluate(fn, ...a);

async function fresh() {
  await page.goto(URL_); await cm(() => localStorage.clear()); await page.reload(); await wait(1400);
}
// on-screen caption (recording only)
async function cap(text) {
  await cm((t) => {
    let el = document.getElementById("__cap");
    if (!el) { el = document.createElement("div"); el.id = "__cap"; el.style.cssText = "position:fixed;left:316px;top:54px;max-width:456px;z-index:99;padding:8px 16px;border-radius:14px;line-height:1.3;background:rgba(14,16,20,.88);color:#fff;font:600 14px system-ui;border:1px solid rgba(255,255,255,.18);box-shadow:0 6px 24px rgba(0,0,0,.4);transition:opacity .3s;pointer-events:none"; document.body.appendChild(el); }
    el.textContent = t; el.style.opacity = t ? "1" : "0";
  }, text);
}
const shot = (n) => page.screenshot({ path: path.join(OUT, n + ".png") });

// ---- recorder: timed screenshots, stitched with real timings (no Playwright ffmpeg download needed)
async function clip(name, fn, { open = false } = {}) {
  await fresh(); if (open) { await openAll(); await page.keyboard.press("0"); await wait(900); } // set up before recording so navigation never races the recorder
  const FR = path.join(OUT, "_frames"); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR, { recursive: true });
  const frames = []; let on = true;
  const rec = (async () => { let i = 0; while (on) { const f = path.join(FR, String(i++).padStart(5, "0") + ".jpg"); await page.screenshot({ path: f, type: "jpeg", quality: 88 }).catch(() => {}); if (fs.existsSync(f)) frames.push([f, Date.now()]); } })();
  await fn(); await wait(700); on = false; await rec;
  if (frames.length < 2) throw new Error("recorder captured no frames");
  const list = frames.slice(0, -1).map(([f, t], k) => `file '${f}'\nduration ${Math.max(0.03, (frames[k + 1][1] - t) / 1000).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1)[0]}'\n`;
  fs.writeFileSync(path.join(FR, "list.txt"), list);
  ff(["-f", "concat", "-safe", "0", "-i", path.join(FR, "list.txt"), "-vf", "fps=15,format=yuv420p", "-c:v", "libx264", "-crf", "24", "-movflags", "+faststart", path.join(OUT, name + ".mp4")]);
  ff(["-i", path.join(OUT, name + ".mp4"), "-vf", "fps=9,scale=840:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", path.join(OUT, name + ".gif")]);
  fs.rmSync(FR, { recursive: true, force: true });
  console.log("clip", name);
}
const openAll = () => cm(() => { const c = window.__codemap; for (const n of c.N.values()) if (n.children.length && !c.open.has(n.id)) c.toggle(n); });
const chips = async () => page.$$("#tlc .c");
const nodeId = (frag) => cm((f) => [...window.__codemap.N.keys()].find((k) => k.startsWith("f:") && k.includes(f)), frag);

// ================= stills (no captions) =================
await fresh(); await openAll(); await wait(1200);
await page.keyboard.press("0"); await wait(900); await shot("map");
await page.keyboard.press("/"); await wait(300); await page.keyboard.type("mail", { delay: 90 }); await wait(700); await shot("find"); await page.keyboard.press("Escape"); await wait(300);
await page.keyboard.press("h"); await wait(700); await shot("heat"); await page.keyboard.press("h"); await wait(400);
let c = await chips(); await c[c.length - 3].click(); await wait(1000); await shot("history");
await page.keyboard.press("w"); await wait(1500); await shot("walkthrough"); await page.keyboard.press("w");
await page.keyboard.press("Escape"); await c[0].click(); await c[c.length - 1].click({ modifiers: ["Shift"] }); await wait(900);
await cm(() => window.__codemap.openCode("f:app/api/books/route.ts")); await wait(1000);
await page.click("#ctabs button:nth-child(2)").catch(() => {}); await wait(1000); await shot("code-diff");
await page.keyboard.press("Escape"); await wait(500);
await page.keyboard.press("d"); await wait(1000); await page.click(".finding").catch(() => {}); await wait(1500); await shot("diagnosis");
await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait(500);
await cm(async () => { const c = window.__codemap; const id = [...c.N.keys()].find((k) => k.startsWith("f:") && k.includes("db.ts")); await c.select(id); }); await wait(700);
await page.click("#iR2").catch(() => {}); await wait(1500); await shot("reach");

// ================= clips =================
await clip("01-overview", async () => {
  await cap("Codemap turns a repo into an interactive map"); await wait(2200);
  await openAll(); await wait(900); await page.keyboard.press("0"); await cap("Boxes are areas of the code. Arrows are real imports."); await wait(3200);
  await cap("Database tables show their columns, keys and relations"); await wait(2600);
  await page.keyboard.press("/"); await wait(400); await page.keyboard.type("mailer", { delay: 120 }); await wait(500); await cap("Find anything and jump straight to it"); await wait(900); await page.keyboard.press("Enter"); await wait(2600);
  await page.keyboard.press("Escape"); await page.keyboard.press("0"); await cap("One self-contained HTML file. No server, no network."); await wait(3000); await cap("");
});

await clip("02-history-walkthrough", async () => {
  await cap("Every commit is on the timeline"); await wait(1800);
  const cs = await chips(); await cs[cs.length - 3].click(); await cap("Pick one: the files it touched light up, with + and −"); await wait(3000);
  await cap("Press W for a guided walkthrough"); await wait(1400); await page.keyboard.press("w"); await wait(2200);
  await cap("It steps through the change, area by area"); for (let i = 0; i < 2; i++) { await page.keyboard.press("ArrowRight"); await wait(2400); }
  await cap("then file by file, with the real before / after diff"); for (let i = 0; i < 2; i++) { await page.keyboard.press("ArrowRight"); await wait(3000); }
  await page.keyboard.press("u"); await wait(1800); await cap("Split or unified, with changed words highlighted"); await wait(2500); await cap("");
}, { open: true });

await clip("03-diagnose-reach", async () => {
  await cap("Diagnose: cycles, mutual coupling and hotspots, from the real imports"); await page.keyboard.press("d"); await wait(3500);
  await page.click(".finding").catch(() => {}); await cap("Click a finding to see exactly which files are involved"); await wait(3500);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait(800);
  await page.keyboard.press("0"); await cm(async () => { const c = window.__codemap; const id = [...c.N.keys()].find((k) => k.startsWith("f:") && k.includes("db.ts")); await c.select(id); }); await wait(1200);
  await cap("Reach: everything that depends on a file, however indirectly"); await page.click("#iR2").catch(() => {}); await wait(3500);
  await page.keyboard.press("Escape"); await cap("Copy the findings as a ready-made fix list for Claude Code"); await wait(2600); await cap("");
}, { open: true });

await clip("04-heat-fx", async () => {
  await cap("Heat: boxes glow by how often they change"); await page.keyboard.press("h"); await wait(3200);
  await cap("Arrows flow along the dependency. A lamp follows your pointer."); await page.mouse.move(300, 300);
  await cm(async () => { const c = window.__codemap; const id = [...c.N.keys()].find((k) => k.startsWith("f:") && k.includes("route.ts")); await c.select(id); });
  for (let i = 0; i < 24; i++) { await page.mouse.move(250 + i * 28, 260 + Math.sin(i / 3) * 120); await wait(130); }
  await cap("Export the map as a PNG or SVG from the toolbar"); await wait(2200); await cap("");
}, { open: true });

// real mouse double-clicks, down to a file
const dbl = async (id) => {
  const r = await cm((id) => { const g = document.querySelector(`.n[data-id="${id}"]`); if (!g) return null; const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, id);
  if (!r) throw new Error("box not visible: " + id);
  await page.mouse.move(r.x, r.y, { steps: 12 }); await wait(350); await page.mouse.dblclick(r.x, r.y); await wait(1700);
};
await clip("05-drill-down", async () => {
  await cap("Double-click a box to open the next level of detail"); await wait(2000); await dbl("server");
  await cap("Keep going, all the way down to the files"); await wait(1200); await dbl("services");
  await cap("Double-click a file to read its source"); await wait(1200); await dbl("f:lib/mailer.ts"); await wait(2600);
  await page.keyboard.press("Escape"); await wait(500);
  await cap("Press [ to climb back up one level"); await wait(1000); await page.keyboard.press("["); await wait(1700); await page.keyboard.press("["); await wait(1800); await cap("");
});

await ctx.close(); await browser.close();
// one combined reel
const clips = ["01-overview", "02-history-walkthrough", "03-diagnose-reach", "04-heat-fx", "05-drill-down"];
fs.writeFileSync(path.join(OUT, "_reel.txt"), clips.map((n) => `file '${path.join(OUT, n + ".mp4")}'`).join("\n"));
ff(["-f", "concat", "-safe", "0", "-i", path.join(OUT, "_reel.txt"), "-c", "copy", path.join(OUT, "demo.mp4")]);
fs.rmSync(path.join(OUT, "_reel.txt"));
try { fs.rmSync(path.join(OUT, "demo.gif")); } catch {}
console.log("media written to", OUT);
