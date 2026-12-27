import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");

function loadCore() {
  const match = html.match(/<script id="core-logic">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const sandbox = { Date, Math, Number, String, Array, Object, JSON, RegExp };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(match[1], sandbox, { filename: "core-logic.js" });
  return sandbox.WeeklyReviewMirror;
}

const Core = loadCore();
const NOW = new Date(2026, 11, 22, 10, 0, 0);
const GOOD = {
  week: "2026-W52",
  title: "跳过回归直接合并",
  blocker: "演示前只剩半天，修复了一个显示问题",
  decision: "觉得改动很小，跳过回归测试直接合并",
  foolish: "小改动影响了相邻页面的布局，演示时被发现",
  better: "跑一遍核心页面冒烟清单再合并",
  rule: "当合并任何界面改动时，必须先跑完核心页面冒烟清单",
  score: 3
};

function build(list) {
  let cards = [];
  list.forEach((c, i) => {
    const r = Core.addCard(cards, c, { now: new Date(NOW.getTime() + i * 1000), id: "id" + i, verified: c.verified });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    cards = r.cards;
  });
  return cards;
}

function assertFiniteSvg(svg, label) {
  assert.equal(typeof svg, "string", label);
  assert.match(svg, /^<svg /);
  assert.match(svg, /<\/svg>$/);
  assert.doesNotMatch(svg, /NaN|Infinity|undefined|null/, label + " leaked a non-finite coordinate");
}

test("SVG: empty, single point, extreme scores and broken points stay finite", () => {
  assertFiniteSvg(Core.buildTrendSvg(Core.computeWeeklyTrend([])), "empty");
  assertFiniteSvg(Core.buildTrendSvg(Core.computeWeeklyTrend([{ week: "2026-W52", score: 3, rule: "当 A 时必须 B", count: 1 }])), "single");
  const extreme = Core.computeWeeklyTrend([
    { week: "2026-W50", score: 1e308, rule: "规则一" },
    { week: "2026-W50", score: 1e308, rule: "规则二" },
    { week: "2026-W51", score: -1e308, rule: "规则三" }
  ]);
  assert.ok(extreme.points.every((p) => Number.isFinite(p.avgScore)));
  assert.ok(Number.isFinite(extreme.overallAvg));
  assertFiniteSvg(Core.buildTrendSvg(extreme), "extreme");
  assertFiniteSvg(Core.buildTrendSvg({
    points: [
      null,
      { week: "2026-W50", avgScore: NaN, cumulativeRules: Infinity, count: 1 },
      { week: "<img src=x>", avgScore: "3", cumulativeRules: -4, count: 1 }
    ]
  }), "broken points");
  assertFiniteSvg(Core.buildTrendSvg(Core.computeWeeklyTrend(build([GOOD])), { width: "abc", height: -5 }), "bad size");
  assertFiniteSvg(Core.buildTrendSvg(null), "null trend");
  const evil = Core.buildTrendSvg({ points: [{ week: "<img src=x onerror=alert(1)>", avgScore: 3, cumulativeRules: 1, count: 1 }] });
  assert.doesNotMatch(evil, /<img/);
  assert.match(evil, /&lt;img/);
});

test("week keys reject ISO weeks that do not exist in that year", () => {
  assert.equal(Core.isWeekKey("2026-W53"), true);
  assert.equal(Core.isWeekKey("2020-W53"), true);
  assert.equal(Core.isWeekKey("2025-W53"), false);
  assert.equal(Core.isWeekKey("2026-W52"), true);
  assert.equal(Core.isWeekKey("0000-W01"), false);
  assert.equal(Core.validateCard({ ...GOOD, week: "2025-W53" }).ok, false);
});

test("storage tolerates UTF-8 BOM and still drops corrupt records", () => {
  const cards = build([GOOD]);
  const raw = "\uFEFF" + Core.serializeState({ cards, fragments: "碎片", reportWeek: "2026-W52" });
  const parsed = Core.parseState(raw);
  assert.equal(parsed.recovered, false);
  assert.equal(parsed.state.cards.length, 1);
  assert.equal(parsed.state.fragments, "碎片");
  const badWeek = Core.parseState(JSON.stringify({ cards: [{ ...cards[0], week: "2025-W53" }] }));
  assert.equal(badWeek.state.cards.length, 0);
  assert.equal(badWeek.dropped, 1);
});

test("JSON import rejects corrupt files and merges by id without overwriting", () => {
  assert.equal(Core.inspectImport("").ok, false);
  assert.equal(Core.inspectImport("{broken").ok, false);
  assert.equal(Core.inspectImport("[]").ok, false);
  assert.equal(Core.inspectImport('{"cards":{}}').ok, false);
  const existing = build([GOOD]);
  const incomingCards = build([
    { ...GOOD, title: "另一张卡", rule: "当准备新写工具脚本时，必须先搜索现有脚本" },
    { ...GOOD, week: "2026-W51", rule: "当依赖他人交付时，必须留下书面确认" }
  ]);
  incomingCards[0] = { ...incomingCards[0], id: existing[0].id, title: "不应覆盖" };
  const backup = "\uFEFF" + JSON.stringify({
    schema: 1,
    cards: incomingCards.concat([{ id: "bad", week: "nope", score: 3 }]),
    fragments: "- 完成：导入的碎片",
    reportWeek: "2026-W51"
  });
  const checked = Core.inspectImport(backup);
  assert.equal(checked.ok, true);
  assert.equal(checked.parsed.dropped, 1);
  const merged = Core.mergeImportedState({ cards: existing, fragments: "", reportWeek: "" }, checked.parsed.state);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);
  assert.equal(merged.state.cards.length, 2);
  assert.equal(merged.state.cards[0].title, existing[0].title);
  assert.equal(merged.state.fragments, "- 完成：导入的碎片");
  assert.equal(merged.state.reportWeek, "2026-W51");
  const kept = Core.mergeImportedState({ cards: existing, fragments: "已有碎片", reportWeek: "2026-W52" }, checked.parsed.state);
  assert.equal(kept.state.fragments, "已有碎片");
  assert.equal(kept.state.reportWeek, "2026-W52");
});

test("markdown export neutralizes javascript/data links and raw HTML", () => {
  const cards = build([{ ...GOOD, blocker: "![x](javascript:alert(1)) 以及 <img src=x onerror=alert(2)>" }]);
  const md = Core.cardToMarkdown(cards[0]);
  assert.doesNotMatch(md, /javascript:/i);
  assert.doesNotMatch(md, /<img/);
  assert.match(md, /blocked:/);
  const report = Core.buildWeeklyReportMarkdown(Core.organizeFragments("- 完成 [点我](data:text/html,hi)"), cards, { week: "2026-W52" });
  assert.doesNotMatch(report, /\]\(data:/i);
  assert.match(report, /blocked:/);
});

test("page exposes JSON backup controls and two-step clear", () => {
  assert.match(html, /id="btn-export-json"/);
  assert.match(html, /id="import-json"/);
  assert.match(html, /再点一次确认清空/);
  assert.match(html, /本地存储不可用或空间不足/);
});

test("public copy avoids banned wording", () => {
  const files = ["README.md", "CHANGELOG.md", "SKILL.md", "index.html"];
  const banned = ["Panny", "箱子", "对齐", "痛点", "盘活", "闭环", "赋能", "抓手"];
  for (const f of files) {
    const text = fs.readFileSync(path.join(rootDir, f), "utf8");
    for (const word of banned) assert.equal(text.includes(word), false, word + " in " + f);
  }
});

test("prototype keys (constructor/toString/__proto__) do not crash rule library or corrupt dedupe/import", () => {
  const cards = build([
    { ...GOOD, rule: "toString()" },
    { ...GOOD, rule: "constructor" }
  ]);
  const lib = Core.buildRuleLibrary(cards);
  assert.equal(lib.length, 2);
  assert.equal(lib[0].count, 1);
  assert.equal(lib[1].count, 1);
  const trend = Core.computeWeeklyTrend(cards);
  assert.equal(trend.totalRules, 2);
  const frag = Core.organizeFragments("- 完成 toString\n- 完成 constructor\n- 完成 valueOf");
  assert.equal(frag.outputs.length, 3);
  const raw = JSON.stringify({
    schema: 1,
    cards: [
      { ...cards[0], id: "toString" },
      { ...cards[1], id: "__proto__" },
      { ...cards[1], id: "__proto__", title: "重复 proto 应被去重" }
    ]
  });
  const parsed = Core.parseState(raw);
  assert.equal(parsed.state.cards.length, 2);
  assert.equal(parsed.dropped, 1);
  const merged = Core.mergeImportedState(
    { cards: [{ ...cards[0], id: "constructor" }], fragments: "", reportWeek: "" },
    { cards: [{ ...cards[1], id: "toString" }, { ...cards[0], id: "constructor" }] }
  );
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);
  assert.equal(merged.state.cards.length, 2);
});

test("mdSafe blocks nested-bracket links, reference links, and obfuscated schemes; table cells strip newlines", () => {
  const nested = Core.mdSafe("[outer [inner]](javascript:alert(1))");
  assert.doesNotMatch(nested, /javascript:/i);
  assert.match(nested, /blocked:/);

  const imgLink = Core.mdSafe("[![alt](a.png)](data:text/html,hi)");
  assert.doesNotMatch(imgLink, /\]\(data:/i);
  assert.match(imgLink, /blocked:/);

  const ref = Core.mdSafe("[1]: javascript:alert(1)\n[2]: vbscript:msgbox(1)");
  assert.doesNotMatch(ref, /javascript:|vbscript:/i);
  assert.match(ref, /blocked:/);

  const obf = Core.mdSafe("[x](java\tscript:alert(1)) [y](javascript&#58;alert(1))");
  assert.doesNotMatch(obf, /java\tscript:|&#58;/i);
  assert.match(obf, /blocked:/);

  const md = Core.cardToMarkdown({ ...GOOD, blocker: "第一行\n第二行" });
  const row = md.split("\n").find((l) => l.startsWith("| ① 当时面对的卡点 |"));
  assert.ok(row && row.includes("第一行 第二行") && row.endsWith(" |"));
});

test("addCard defaults week from opts.now and handles invalid Date safely", () => {
  const past = new Date(2024, 0, 10, 12, 0, 0);
  const res = Core.addCard([], { ...GOOD, week: "" }, { now: past });
  assert.equal(res.ok, true);
  assert.equal(res.card.date, "2024-01-10");
  assert.equal(res.card.week, "2024-W02");

  assert.equal(Core.localDateKey(new Date("invalid")), "");
  const badNow = Core.addCard([], GOOD, { now: new Date("invalid") });
  assert.equal(badNow.ok, true);
  assert.match(badNow.card.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!Number.isNaN(Date.parse(badNow.card.createdAt)));

  const rep = Core.buildWeeklyReportMarkdown(null, [], { now: new Date("invalid") });
  assert.match(rep, /^# 周复盘 · \d{4}-W\d{2}/);
});
