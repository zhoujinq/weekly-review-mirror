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
  assert.ok(match, 'index.html must contain <script id="core-logic">');
  const sandbox = { Date, Math, Number, String, Array, Object, JSON, RegExp };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(match[1], sandbox, { filename: "core-logic.js" });
  assert.ok(sandbox.WeeklyReviewMirror, "WeeklyReviewMirror must be exposed on globalThis");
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

function build(list, now = NOW) {
  let cards = [];
  list.forEach((c, i) => {
    const r = Core.addCard(cards, c, { now: new Date(now.getTime() + i * 1000), id: "id" + i, verified: c.verified });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    cards = r.cards;
  });
  return cards;
}

// 1
test("zero external CDN: no external script/link/img/@import/url() and inline SVG favicon", () => {
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);
  assert.doesNotMatch(html, /<script[^>]+\ssrc=/i);
  assert.doesNotMatch(html, /<link[^>]+href=["']?(https?:)?\/\//i);
  assert.doesNotMatch(html, /<(img|iframe|source|video|audio)[^>]+src=["']?(https?:)?\/\//i);
  assert.doesNotMatch(html, /@import/i);
  assert.doesNotMatch(html, /url\(\s*["']?(https?:)?\/\//i);
  assert.doesNotMatch(html, /fonts\.googleapis|cdn\.|unpkg|jsdelivr/i);
});

// 2
test("warm paper palette #f5f3ef + #2f5d45 is used", () => {
  assert.match(html, /--bg:\s*#f5f3ef/);
  assert.match(html, /--green:\s*#2f5d45/);
});

// 3
test("ISO week keys: year boundaries and validation", () => {
  assert.equal(Core.isoWeekKey(new Date(2026, 11, 22)), "2026-W52");
  assert.equal(Core.isoWeekKey(new Date(2027, 0, 1)), "2026-W53");
  assert.equal(Core.isoWeekKey(new Date(2024, 11, 30)), "2025-W01");
  assert.equal(Core.isWeekKey("2026-W52"), true);
  assert.equal(Core.isWeekKey("2026-W00"), false);
  assert.equal(Core.isWeekKey("2026-W54"), false);
  assert.equal(Core.isWeekKey("W52"), false);
  assert.ok(Core.compareWeeks("2025-W52", "2026-W01") < 0);
});

// 4
test("Module A: four cells are all required; blank/whitespace rejected with field names", () => {
  for (const f of ["blocker", "decision", "foolish", "rule"]) {
    const r = Core.validateCard({ ...GOOD, [f]: "   " });
    assert.equal(r.ok, false, f);
    assert.ok(r.errors.some((e) => e.field === f && e.code === "REQUIRED"), f);
  }
  const all = Core.validateCard({});
  assert.equal(all.errors.filter((e) => e.code === "REQUIRED").length, 4);
  assert.equal(Core.validateCard(GOOD).ok, true);
});

// 5
test("Module A: too-short and vague filler cells rejected; score must be integer 1–5; week format checked", () => {
  assert.ok(Core.validateCard({ ...GOOD, rule: "小心" }).errors.some((e) => e.code === "TOO_SHORT"));
  assert.ok(Core.validateCard({ ...GOOD, foolish: "不知道" }).errors.some((e) => e.code === "VAGUE"));
  for (const s of [0, 6, 2.5, "abc", undefined, null]) {
    assert.ok(Core.validateCard({ ...GOOD, score: s }).errors.some((e) => e.code === "BAD_SCORE"), String(s));
  }
  for (const s of [1, 2, 3, 4, 5, "4"]) assert.equal(Core.validateCard({ ...GOOD, score: s }).ok, true, String(s));
  assert.ok(Core.validateCard({ ...GOOD, week: "2026-13" }).errors.some((e) => e.code === "BAD_WEEK"));
  const slogan = Core.validateCard({ ...GOOD, rule: "下次注意合并前检查" });
  assert.equal(slogan.ok, true);
  assert.equal(slogan.warnings.length, 1);
});

// 6
test("Module A: addCard appends immutably, defaults title and week, failed add leaves list unchanged", () => {
  const base = [];
  const r = Core.addCard(base, { ...GOOD, title: "" }, { now: NOW, id: "x1" });
  assert.equal(r.ok, true);
  assert.equal(base.length, 0);
  assert.equal(r.cards.length, 1);
  assert.equal(r.card.title, GOOD.blocker.slice(0, 24));
  assert.equal(r.card.verified, false);
  const d = Core.addCard([], { ...GOOD, week: "" }, { now: NOW });
  assert.equal(d.card.week, "2026-W52");
  const bad = Core.addCard(r.cards, { ...GOOD, rule: "" });
  assert.equal(bad.ok, false);
  assert.equal(bad.cards.length, 1);
});

// 7
test("verified status toggles on the target card only and unknown id is a no-op", () => {
  const cards = build([GOOD, { ...GOOD, title: "b", rule: "当依赖他人交付时，必须留下书面确认" }]);
  const t1 = Core.toggleVerified(cards, "id0");
  assert.equal(t1.ok, true);
  assert.equal(t1.cards[0].verified, true);
  assert.equal(t1.cards[1].verified, false);
  assert.equal(cards[0].verified, false, "original array not mutated");
  const t2 = Core.toggleVerified(t1.cards, "id0");
  assert.equal(t2.cards[0].verified, false);
  assert.equal(Core.toggleVerified(cards, "nope").ok, false);
  assert.equal(Core.removeCard(cards, "id0").length, 1);
});

// 8
test("rule library dedupes by normalized text and marks verified if any linked card is verified", () => {
  const cards = build([
    { ...GOOD, week: "2026-W50", rule: "当依赖他人交付时，必须在当天留下书面的日期与格式确认" },
    { ...GOOD, week: "2026-W52", rule: "当依赖他人交付时，必须在当天留下书面的日期与格式确认。", verified: true },
    { ...GOOD, week: "2026-W51", rule: "When merging UI changes, run the smoke checklist" }
  ]);
  const lib = Core.buildRuleLibrary(cards);
  assert.equal(lib.length, 2);
  assert.equal(lib[0].count, 2);
  assert.equal(lib[0].firstWeek, "2026-W50");
  assert.equal(lib[0].verified, true);
  assert.equal(lib[1].verified, false);
  const dup = Core.addCard(cards, { ...GOOD, rule: "当依赖他人交付时 必须在当天留下书面的日期与格式确认！" });
  assert.equal(dup.duplicateRule, true);
});

// 9
test("Module B: fragments classified into outputs / pitfalls / next, markdown stripped, duplicates removed", () => {
  const raw = [
    "## 周一",
    "- 完成：导出脚本最小版本",
    "* **踩坑**：没搜现有脚本，重复写了一下午",
    "1. 修复了移动端溢出",
    "",
    "## 下周计划",
    "- 给导出脚本补边界用例",
    "- 给导出脚本补边界用例",
    "",
    "```",
    "- 代码块里的完成不计入",
    "```",
    "- 今天天气不错"
  ].join("\n");
  const o = Core.organizeFragments(raw);
  assert.deepEqual(Array.from(o.outputs), ["完成：导出脚本最小版本", "修复了移动端溢出"]);
  assert.deepEqual(Array.from(o.pitfalls), ["踩坑：没搜现有脚本，重复写了一下午"]);
  // Lines after a section heading inherit that section when no keyword matches.
  assert.deepEqual(Array.from(o.next), ["给导出脚本补边界用例", "今天天气不错"]);
  assert.deepEqual(Array.from(o.notes), []);
  assert.equal(o.top3.length, 3);
  assert.equal(o.derivedFocus.length, 1);
  assert.equal(o.empty, false);
  assert.equal(Core.organizeFragments("").empty, true);
});

// 10
test("Module B: fictional sample organizes sensibly; Top 3 derived from pitfalls when no next items", () => {
  const o = Core.organizeFragments(Core.SAMPLE_FRAGMENTS);
  assert.ok(o.outputs.length >= 4);
  assert.ok(o.pitfalls.length >= 3, JSON.stringify(o.pitfalls));
  assert.equal(o.top3.length, 3);
  assert.ok(o.pitfalls.some((p) => /口头/.test(p)));
  const d = Core.organizeFragments("- 完成 A 模块\n- 踩坑：漏测了边界\n- 上线后又返工一次");
  assert.equal(d.next.length, 0);
  assert.equal(d.top3.length, 2);
  assert.equal(d.derivedFocus.length, 2);
  assert.match(d.top3[0], /防复发硬规则/);
});

// 11
test("Module C: weekly average score, new/cumulative deduped rules, trend direction", () => {
  const cards = build([
    { ...GOOD, week: "2026-W50", score: 2, rule: "规则甲：当 A 时必须做甲" },
    { ...GOOD, week: "2026-W50", score: 3, rule: "规则乙：当 B 时必须做乙" },
    { ...GOOD, week: "2026-W51", score: 3, rule: "规则甲：当 A 时必须做甲。" },
    { ...GOOD, week: "2026-W52", score: 4, rule: "规则丙：当 C 时必须做丙", verified: true },
    { ...GOOD, week: "2026-W52", score: 5, rule: "规则丁：当 D 时必须做丁" }
  ]);
  const t = Core.computeWeeklyTrend(cards);
  assert.deepEqual(Array.from(t.points, (p) => p.week), ["2026-W50", "2026-W51", "2026-W52"]);
  assert.deepEqual(Array.from(t.points, (p) => p.avgScore), [2.5, 3, 4.5]);
  assert.deepEqual(Array.from(t.points, (p) => p.newRules), [2, 0, 2]);
  assert.deepEqual(Array.from(t.points, (p) => p.cumulativeRules), [2, 2, 4]);
  assert.equal(t.points[2].verifiedCount, 1);
  assert.equal(t.trend, "up");
  assert.equal(t.delta, 1.5);
  assert.equal(t.totalRules, 4);
  assert.equal(t.overallAvg, 3.4);
  const down = Core.computeWeeklyTrend(build([{ ...GOOD, week: "2026-W51", score: 5 }, { ...GOOD, week: "2026-W52", score: 2 }]));
  assert.equal(down.trend, "down");
  assert.equal(Core.computeWeeklyTrend(build([GOOD])).trend, "insufficient");
  assert.equal(Core.computeWeeklyTrend([]).points.length, 0);
  assert.match(Core.diagnoseTrend(t), /上升/);
});

// 12
test("Module C: SVG chart is pure inline SVG with both series, empty state, and escaped labels", () => {
  const empty = Core.buildTrendSvg(Core.computeWeeklyTrend([]));
  assert.match(empty, /^<svg /);
  assert.match(empty, /暂无数据/);
  const t = Core.computeWeeklyTrend(build([{ ...GOOD, week: "2026-W51" }, { ...GOOD, week: "2026-W52", rule: "另一条规则：当 X 时必须 Y" }]));
  const svg = Core.buildTrendSvg(t);
  assert.equal((svg.match(/<polyline/g) || []).length, 2);
  assert.match(svg, /2026-W51/);
  assert.match(svg, /2026-W52/);
  assert.doesNotMatch(svg, /NaN/);
  assert.doesNotMatch(svg, /<script/i);
  const evil = Core.buildTrendSvg({ points: [{ week: "<img src=x onerror=alert(1)>", avgScore: 3, cumulativeRules: 1, count: 1 }] });
  assert.doesNotMatch(evil, /<img/);
});

// 13
test("Markdown export: weekly report has three sections, week cards, rule library; card markdown has four cells", () => {
  const cards = build(Core.sampleCards(NOW));
  const md = Core.buildWeeklyReportMarkdown(Core.organizeFragments(Core.SAMPLE_FRAGMENTS), cards, { week: "2026-W52" });
  assert.match(md, /^# 周复盘 · 2026-W52/);
  assert.match(md, /## 一、真实产出/);
  assert.match(md, /## 二、踩坑与周周蠢/);
  assert.match(md, /## 三、下周 Top 3 聚焦/);
  assert.match(md, /### 本周决策回顾卡/);
  assert.match(md, /防复发硬规则库（累计 5 条，已验证 2 条）/);
  assert.match(md, /- \[x\] /);
  const card = Core.cardToMarkdown({ ...cards[0], blocker: "a|b" });
  for (const label of ["① 当时面对的卡点", "② 当时怎么拍板的", "③ 回头看哪里蠢", "④ 防复发硬规则"]) assert.ok(card.includes(label), label);
  assert.match(card, /a\\\|b/);
  const emptyMd = Core.buildWeeklyReportMarkdown(Core.organizeFragments(""), [], { now: NOW });
  assert.match(emptyMd, /（本周未识别到明确产出/);
});

// 14
test("XSS: escapeHtml neutralizes markup; markdown export escapes raw HTML", () => {
  assert.equal(Core.escapeHtml("<img src=x onerror=\"alert('1')\">&"), "&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;");
  assert.equal(Core.escapeHtml("`code`"), "`code`");
  const payload = '<script>alert(1)<\/script><img src=x onerror=alert(2)>';
  const cards = build([{ ...GOOD, blocker: payload, rule: "规则：" + payload }]);
  const md = Core.buildWeeklyReportMarkdown(Core.organizeFragments("- 完成 " + payload), cards, { week: "2026-W52" });
  assert.doesNotMatch(md, /<script|<img/);
  assert.doesNotMatch(Core.cardToMarkdown(cards[0]), /<script|<img/);
});

// 15
test("storage: round-trip, corrupted JSON fallback, invalid records dropped, throwing storage tolerated", () => {
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  assert.equal(Core.loadState(storage).recovered, false);
  const cards = build(Core.sampleCards(NOW));
  assert.equal(Core.saveState(storage, { cards, fragments: "abc", reportWeek: "2026-W52" }), true);
  const back = Core.loadState(storage);
  assert.equal(back.recovered, false);
  assert.equal(back.state.cards.length, cards.length);
  assert.equal(back.state.fragments, "abc");
  assert.equal(back.state.reportWeek, "2026-W52");

  mem.set(Core.STORAGE_KEY, "{not json");
  let r = Core.loadState(storage);
  assert.equal(r.recovered, true);
  assert.equal(r.state.cards.length, 0);

  mem.set(Core.STORAGE_KEY, JSON.stringify([1, 2]));
  assert.equal(Core.loadState(storage).recovered, true);

  const mixed = { schema: 1, cards: [cards[0], null, { ...cards[1], score: 9 }, { ...cards[2], week: "bad" }, { ...cards[3], rule: "" }, cards[0], "str"], fragments: 42 };
  mem.set(Core.STORAGE_KEY, JSON.stringify(mixed));
  r = Core.loadState(storage);
  assert.equal(r.recovered, true);
  assert.equal(r.state.cards.length, 1);
  assert.equal(r.dropped, 6);
  assert.equal(r.state.fragments, "");

  const throwing = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); } };
  assert.equal(Core.loadState(throwing).recovered, true);
  assert.equal(Core.saveState(throwing, { cards }), false);
  assert.equal(Core.loadState(null).state.cards.length, 0);
});

// 16
test("samples are fictional and self-consistent; all sample cards pass validation", () => {
  const s = Core.sampleCards(NOW);
  assert.ok(s.length >= 5);
  assert.equal(new Set(s.map((c) => c.week)).size, 4);
  s.forEach((c) => assert.equal(Core.validateCard(c).ok, true, c.title));
  s.forEach((c) => assert.match(c.title, /^示例：/));
});

// 17
test("privacy scan: repo text files contain no emails, phone numbers, local user paths or secrets", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if ([".git", "node_modules"].includes(name)) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(html|md|json|mjs|js|txt|yml|yaml)$/.test(name)) files.push(p);
    }
  };
  walk(rootDir);
  assert.ok(files.length >= 5, "expected repo files, got " + files.join(","));
  const patterns = [
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, "email"],
    [/(?<!\d)1[3-9]\d{9}(?!\d)/, "cn mobile"],
    [/[A-Z]:\\Users\\/i, "windows user path"],
    [/\/home\/[a-z]/, "linux home path"],
    [/gh[pousr]_[A-Za-z0-9]{20,}/, "github token"],
    [/AKIA[0-9A-Z]{16}/, "aws key"],
    [/BEGIN (RSA |OPENSSH )?PRIVATE KEY/, "private key"]
  ];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const [re, label] of patterns) assert.doesNotMatch(text, re, label + " in " + path.relative(rootDir, f));
  }
});

// 18
test("metadata: package.json version 0.1.3, CHANGELOG and SKILL.md present with required stance", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  assert.equal(pkg.version, "0.1.3");
  const changelog = fs.readFileSync(path.join(rootDir, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /\[0\.1\.0\]/);
  const skill = fs.readFileSync(path.join(rootDir, "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: weekly-review-mirror\n/);
  assert.match(skill, /防复发/);
  assert.match(skill, /鸡汤/);
});
