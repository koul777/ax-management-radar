// 첫 화면과 조작 시간을 잰다. 먼저 npm run build. Playwright는 이 저장소의 의존성이 아니므로 따로 준비한다.
//   npm i --no-save playwright && npx playwright install chromium
//   node scripts/bench/first-screen.mjs                 지금 빌드
//   node scripts/bench/first-screen.mjs 9 ../old        다른 폴더의 빌드와 번갈아 9번씩
// 이 컴퓨터에서만 서버를 띄우고 바깥 주소에는 접속하지 않는다.
import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const self = fileURLToPath(import.meta.url), types = { ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
if (process.argv[2] === "--serve") {
  const root = process.argv[3], { default: worker } = await import(pathToFileURL(path.resolve(root, "dist/server/index.js")));
  const server = createServer(async (request, reply) => {
    const url = new URL(request.url, "http://localhost");
    try {
      const page = url.pathname === "/", body = page ? Buffer.from(await (await worker.fetch(new Request(url))).arrayBuffer()) : readFileSync(path.join(root, "dist/client", decodeURIComponent(url.pathname)));
      reply.writeHead(200, { "content-type": page ? "text/html; charset=utf-8" : types[path.extname(url.pathname)] ?? "application/octet-stream", "content-encoding": "gzip" });
      reply.end(gzipSync(body));
    } catch { reply.writeHead(404); reply.end(); }
  });
  server.listen(0, "127.0.0.1", () => process.send(`http://127.0.0.1:${server.address().port}`));
  process.on("disconnect", () => process.exit(0));
} else {
  const { chromium } = await import("playwright").catch(() => { console.error("Playwright가 없습니다. 이 파일 맨 위의 준비 명령을 먼저 실행하세요."); process.exit(1); });
  const runs = Number(process.argv[2]) || 9, roots = process.argv[3] ? { 비교: process.argv[3], 지금: "." } : { 지금: "." };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.QA_CHROME || undefined }), sides = {}, times = {};
  // Two builds in one process disturb each other, so that each gets a process of its own.
  for (const [name, root] of Object.entries(roots)) {
    const child = fork(self, ["--serve", root], { windowsHide: true }), base = await new Promise((ok) => child.once("message", ok));
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), cdp = await page.context().newCDPSession(page);
    await page.route("**/*", (route) => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    sides[name] = { child, base, page, cdp };
  }
  const note = (what, side, ms) => ((times[what] ??= {})[side] ??= []).push(ms);
  const ready = () => Object.keys(document.querySelector("main button, nav button") ?? {}).some((key) => key.startsWith("__reactProps"));
  const act = ([selector, value]) => new Promise((done) => {
    const el = document.querySelector(selector), set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set, at = performance.now();
    set.call(el, value); el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    requestAnimationFrame(() => setTimeout(() => done(performance.now() - at)));
  });
  for (let i = 0; i <= runs; i++) for (const [name, { page, cdp, base }] of i % 2 ? Object.entries(sides) : Object.entries(sides).reverse()) {
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 });
    for (const [what, view, cpu] of [["첫 화면", "/", 1], ["첫 화면, 느린 기기(CPU 1/4)", "/", 4], ["근거·자료 화면", "/?view=research", 1]]) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      const at = performance.now(); await page.goto(base + view); await page.waitForFunction(ready); if (i) note(what, name, performance.now() - at);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.goto(base + "/?view=ax&section=catalog"); await page.waitForFunction(ready); await page.waitForTimeout(150);
    for (const [what, ...step] of [["문항 검색 한 번", ".ax-catalog-search input", "훈련"], ["연도 바꾸기", "#wps-year", "2021"]]) { const ms = await page.evaluate(act, step); if (i) note(what, name, ms); }
  }
  const middle = (list) => `${[...list].sort((a, b) => a - b)[Math.floor(list.length / 2)].toFixed(1)}ms`;
  console.table(Object.fromEntries(Object.entries(times).map(([what, side]) => [what, Object.fromEntries(Object.entries(side).map(([name, list]) => [name, middle(list)]))])));
  await browser.close(); for (const { child } of Object.values(sides)) child.disconnect();
}
