import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const candidates = [
  "/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.js",
  "playwright-core"
];
let chromium;
for (const c of candidates) {
  try { ({ chromium } = require(c)); break; } catch (e) { /* next */ }
}
if (!chromium) throw new Error("playwright-core not found");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const htmlContent = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
const shotDir = process.env.WRM_SHOTS || "";

const server = http.createServer((req, res) => {
  const url = (req.url || "").split("?")[0];
  if (url === "/" || url === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(htmlContent);
    return;
  }
  if (url === "/favicon.ico") { res.writeHead(204); res.end(); return; }
  res.writeHead(404);
  res.end("Not Found");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = "http://127.0.0.1:" + server.address().port + "/";

const VIEWPORTS = [
  { name: "desktop-1440", viewport: { width: 1440, height: 900 } },
  { name: "mobile-390", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
];

const results = [];
function check(vp, name, fn) {
  fn();
  results.push(vp + ": " + name);
}

async function runViewport(browser, vp) {
  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];
  const externalRequests = [];
  const context = await browser.newContext({ viewport: vp.viewport, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor, acceptDownloads: true });
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  page.on("response", (r) => { if (r.status() >= 400) badResponses.push(r.status() + " " + r.url()); });
  page.on("requestfailed", (r) => badResponses.push("FAILED " + r.url()));
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(baseUrl) && !u.startsWith("data:") && !u.startsWith("blob:")) externalRequests.push(u);
  });
  const txt = async (sel) => (await page.textContent(sel)).trim();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  await page.goto(baseUrl, { waitUntil: "networkidle" });
  check(vp.name, "initial empty state", async () => {});
  assert.match(await txt("#card-list"), /还没有回顾卡/);
  assert.equal(await page.locator("#trend-chart svg").count(), 1);
  assert.ok((await overflow()) <= 0, "no horizontal overflow initially");

  // ---- Module A: validation ----
  await page.click("#btn-save-card");
  assert.match(await txt("#card-alert"), /还不能生成回顾卡/);
  assert.equal(await page.locator("#card-alert li").count() >= 4, true);
  assert.equal(await txt("#card-count"), "0 张");

  // XSS payload in a card must render as text
  await page.fill("#f-blocker", '<img src=x onerror="window.__xss=1">卡点内容测试');
  await page.fill("#f-decision", "<script>window.__xss=1<\/script>当时的拍板内容");
  await page.fill("#f-foolish", "回头看漏算了相邻页面的影响");
  await page.fill("#f-rule", "当合并界面改动时，必须先跑冒烟清单");
  await page.click('input[name="score"][value="2"] + span');
  await page.click("#btn-save-card");
  assert.match(await txt("#card-alert"), /已保存/);
  assert.equal(await txt("#card-count"), "1 张");
  assert.equal(await page.locator("#card-list img, #card-list script").count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.match(await txt("#card-list"), /<img src=x/);
  assert.match(await txt("#card-list"), /决策分 2\/5/);

  // verified toggle
  await page.click('#card-list button[data-act="verify"]');
  assert.match(await txt("#card-list"), /已验证避坑/);
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await txt("#card-count"), "1 张", "persisted after reload");
  assert.match(await txt("#card-list"), /✓ 已验证避坑/);

  // sample set across 4 weeks
  await page.click("#btn-sample-card");
  assert.ok((await page.inputValue("#f-blocker")).length > 4);
  await page.click("#btn-reset-form");
  await page.click("#btn-sample-all");
  const count = Number((await txt("#card-count")).replace(/\D/g, ""));
  assert.ok(count >= 6, "sample cards loaded, got " + count);
  await page.click("#btn-sample-all");
  assert.equal(Number((await txt("#card-count")).replace(/\D/g, "")), count, "no duplicate samples");

  // ---- Module B ----
  await page.click("#btn-sample-fragments");
  assert.ok(Number(await txt("#cnt-outputs")) >= 4);
  assert.ok(Number(await txt("#cnt-pitfalls")) >= 3);
  assert.equal(await page.locator("#col-next li").count(), 3);
  const report = await txt("#report-preview");
  assert.match(report, /## 一、真实产出/);
  assert.match(report, /## 二、踩坑与周周蠢/);
  assert.match(report, /## 三、下周 Top 3 聚焦/);
  assert.match(report, /### 本周决策回顾卡/);
  const downloadPromise = page.waitForEvent("download");
  await page.click("#btn-download-report");
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^weekly-review-\d{4}-W\d{2}\.md$/);
  const dlPath = await download.path();
  assert.match(fs.readFileSync(dlPath, "utf8"), /# 周复盘/);
  await page.click("#btn-copy-report");
  await page.waitForTimeout(150);
  assert.match(await page.getAttribute("#report-alert", "class"), /show/);

  // fragments XSS
  await page.fill("#fragments", "- 完成 <img src=x onerror=window.__xss2=1>");
  await page.click("#btn-organize");
  assert.equal(await page.locator("#col-outputs img").count(), 0);
  assert.equal(await page.evaluate(() => window.__xss2), undefined);

  // ---- Module C ----
  assert.equal(await page.locator("#trend-chart polyline").count(), 2);
  assert.equal(Number(await page.getAttribute("#trend-chart", "data-points")), 4);
  assert.ok(Number(await txt("#stat-weeks")) === 4);
  assert.equal(await page.locator("#trend-table tbody tr").count(), 4);
  assert.ok((await page.locator("#rule-library li").count()) >= 5);
  assert.match(await txt("#rule-library"), /重复出现 2 次/);

  assert.ok((await overflow()) <= 0, vp.name + " horizontal overflow: " + (await overflow()));
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, "wrm-" + vp.name + ".png"), fullPage: true });
  }

  // JSON backup export / import
  const jsonDownloadPromise = page.waitForEvent("download");
  await page.click("#btn-export-json");
  const jsonDownload = await jsonDownloadPromise;
  assert.equal(jsonDownload.suggestedFilename(), "weekly-review-mirror-backup.json");
  const backupText = fs.readFileSync(await jsonDownload.path(), "utf8");
  const backup = JSON.parse(backupText);
  assert.ok(Array.isArray(backup.cards) && backup.cards.length >= 6);

  await page.click("#btn-clear-cards");
  assert.equal(await txt("#card-count"), count + " 张", "first clear click only arms confirmation");
  assert.match(await txt("#btn-clear-cards"), /再点一次确认清空/);
  // mutating cards must disarm two-step clear so the next click cannot wipe immediately
  await page.click('#card-list button[data-act="delete"]');
  assert.equal(await txt("#card-count"), (count - 1) + " 张");
  assert.equal(await txt("#btn-clear-cards"), "清空全部", "clear button disarms after card mutation");
  await page.click("#btn-clear-cards");
  assert.equal(await txt("#card-count"), (count - 1) + " 张", "first click after disarm only re-arms");
  assert.match(await txt("#btn-clear-cards"), /再点一次确认清空/);
  await page.click("#btn-clear-cards");
  assert.equal(await txt("#card-count"), "0 张");

  const backupPath = path.join(shotDir || "/tmp", "wrm-backup-" + vp.name + ".json");
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(backupPath, "\uFEFF" + backupText);
  await page.setInputFiles("#import-json", backupPath);
  await page.waitForFunction((n) => document.getElementById("card-count").textContent.trim() === n + " 张", backup.cards.length);
  assert.match(await txt("#backup-alert"), /已导入/);

  const badPath = path.join(shotDir || "/tmp", "wrm-bad-" + vp.name + ".json");
  fs.writeFileSync(badPath, "{not json");
  const beforeBad = await txt("#card-count");
  await page.setInputFiles("#import-json", badPath);
  await page.waitForFunction(() => /导入失败/.test(document.getElementById("backup-alert").textContent));
  assert.equal(await txt("#card-count"), beforeBad, "corrupt import keeps existing cards");

  // keyboard: score radios show focus on the visible label
  await page.locator("#f-rule").focus();
  await page.keyboard.press("Tab");
  const radioFocus = await page.evaluate(() => {
    const a = document.activeElement;
    const span = a && a.nextElementSibling;
    const cs = span ? getComputedStyle(span) : null;
    return { name: a && a.name, outline: cs ? cs.outlineStyle : "" };
  });
  assert.equal(radioFocus.name, "score");
  assert.notEqual(radioFocus.outline, "none");

  const svgText = await page.locator("#trend-chart svg").evaluate((el) => el.outerHTML);
  assert.doesNotMatch(svgText, /NaN|Infinity/);
  assert.ok((await overflow()) <= 0, vp.name + " overflow after backup flow");

  // corrupted storage fallback
  await page.evaluate(() => localStorage.setItem("weekly-review-mirror:v1", "{broken json"));
  await page.reload({ waitUntil: "networkidle" });
  assert.match(await page.getAttribute("#storage-banner", "class"), /show/);
  assert.equal(await txt("#card-count"), "0 张");
  assert.ok((await overflow()) <= 0);

  const corruptedDownload = page.waitForEvent("download");
  await page.click("#unreadable-downloads button");
  assert.equal(fs.readFileSync(await (await corruptedDownload).path(), "utf8"), "{broken json");
  assert.equal(await page.evaluate(() => localStorage.getItem("weekly-review-mirror:v1")), "{broken json");
  await page.fill("#fragments", "损坏存档恢复后的新碎片");
  assert.equal(await page.evaluate(() => localStorage.getItem("weekly-review-mirror:v1:unreadable:1")), "{broken json");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("weekly-review-mirror:v1")).fragments), "损坏存档恢复后的新碎片");
  await page.reload({ waitUntil: "networkidle" });
  const savedCorruptedDownload = page.waitForEvent("download");
  await page.click("#unreadable-downloads button");
  assert.equal(fs.readFileSync(await (await savedCorruptedDownload).path(), "utf8"), "{broken json");
  assert.equal(await txt("#card-count"), "0 张");
  assert.ok((await overflow()) <= 0);

  await context.close();
  return { vp: vp.name, consoleErrors, pageErrors, badResponses, externalRequests };
}

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
let failed = false;
const summary = [];
try {
  for (const vp of VIEWPORTS) {
    const r = await runViewport(browser, vp);
    summary.push(r);
    const bad = r.consoleErrors.length + r.pageErrors.length + r.badResponses.length + r.externalRequests.length;
    console.log(JSON.stringify(r));
    if (bad) failed = true;
  }
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  server.close();
}
console.log("E2E checks passed:", results.length);
console.log(failed ? "E2E FAILED" : "E2E PASSED");
process.exit(failed ? 1 : 0);
