import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(path.resolve(__dirname, ".."), "index.html"), "utf8");
const sandbox = { Date, Math, Number, String, Array, Object, JSON, RegExp };
sandbox.globalThis = sandbox;
vm.runInNewContext(html.match(/<script id="core-logic">([\s\S]*?)<\/script>/)[1], sandbox, { filename: "core-logic.js" });
const Core = sandbox.WeeklyReviewMirror;
const BUCKETS = ["outputs", "pitfalls", "next", "notes"];

// 固定期望：先确定这些分类，再调整分类规则。!outputs 表示仅要求不计为产出。
const SEMANTIC_CASES = [
  ["未来会完成报告", "next"],
  ["周日完成了下周排期表", "outputs"],
  ["修复了导出报错", "outputs"],
  ["没有修复导出报错", "!outputs"],
  ["按计划完成了接口联调", "outputs"],

  ["周三提交了下周会议议程", "outputs"],
  ["遇到报错已修复", "outputs"],
  ["发现了接口故障，已解决", "outputs"],
  ["将在下个月发布新版页面", "next"],
  ["打算修复登录报错", "next"],
  ["下周完成接口迁移", "next"],
  ["部署时漏改了配置，导致服务中断", "pitfalls"],
  ["测试环境卡住了，联调延期", "pitfalls"],
  ["报错还没修复", "pitfalls"],
  ["文档尚未提交", "pitfalls"],
  ["未能交付设计稿", "pitfalls"],
  ["是否已经完成了数据迁移？", "notes"],
  ["提交了测试报告吗", "notes"],
  ["如果下周有空就完成", "next"],
  ["假如测试通过，就发布新版本", "next"],
  ["完成了数据迁移后再通知同事", "next"],
  ["修复了登录报错，但支付仍然失败", "pitfalls"],
  ["完成了上周未提交的文档", "outputs"],

  ["未来会完成报告", "pitfalls", "## 踩坑与周周蠢"],
  ["下周整理文档", "outputs", "## 真实产出"],
  ["登录页面出现报错", "next", "**下周计划**"],
  ["是否完成了部署？", "pitfalls", "## 踩坑与周周蠢"],
  ["没有修复导出报错", "pitfalls", "## 真实产出"]
];

function placements(input) {
  const o = Core.organizeFragments(input);
  return BUCKETS.flatMap(bucket => Array.from(o[bucket], text => ({ bucket, text })));
}

for (const [text, expected, heading] of SEMANTIC_CASES) {
  const label = (heading ? heading + " / " : "") + text;
  test("语义对照：" + label, () => {
    const input = (heading ? heading + "\n" : "") + "- " + text;
    const actual = placements(input);
    assert.equal(actual.length, 1, label + " 应只落入一个分类：" + JSON.stringify(actual));
    assert.equal(actual[0].text, text);
    if (expected === "!outputs") assert.notEqual(actual[0].bucket, "outputs", label);
    else assert.equal(actual[0].bucket, expected, label);
  });
}

test("语义对照：混合输入中每条最多落入一个分类", () => {
  const lines = SEMANTIC_CASES.filter(c => !c[2]).map(c => c[0]);
  const actual = placements(lines.map(t => "- " + t).join("\n") + "\n- " + lines[0]);
  assert.deepEqual(actual.map(a => a.text).sort(), lines.slice().sort());
  for (const [text, expected] of SEMANTIC_CASES.filter(c => !c[2])) {
    const matches = actual.filter(a => a.text === text);
    assert.equal(matches.length, 1, text);
    if (expected === "!outputs") assert.notEqual(matches[0].bucket, "outputs", text);
    else assert.equal(matches[0].bucket, expected, text);
  }
});

const REGRESSION_CASES = [
  [1,"开完会完成了需求评审","outputs"],
  [1,"协调会通过了需求评审","outputs"],
  [1,"讨论会提交了新方案","outputs"],
  [1,"评审会通过了设计方案","outputs"],
  [1,"周会完成了同步","outputs"],
  [1,"开完会修复了登录报错","pitfalls"],
  [2,"超出预期完成了目标","outputs"],
  [2,"按预期完成了迁移","outputs"],
  [2,"如预期完成了迁移","outputs"],
  [2,"提前于预期完成了任务","outputs"],
  [2,"超出预计完成了指标","outputs"],
  [2,"预计明天发布","next"],
  [3,"修复了用户无法提交订单的缺陷","outputs","## 真实产出"],
  [3,"修复了用户未完成付款导致的订单异常","outputs","## 真实产出"],
  [3,"已修复没有发布权限导致的故障","outputs","## 真实产出"],
  [3,"没有修复导出报错","pitfalls","## 真实产出"],
  [4,"在完成了测试后发现了报错","pitfalls"],
  [4,"在提交了报告后发现了错误","pitfalls"],
  [4,"在修复了登录问题后发现了新报错","pitfalls"],
  [4,"完成了测试后发现了报错","pitfalls"],
  [4,"提交了报告后发现了错误","pitfalls"],
  [4,"修复了登录问题后发现了新报错","pitfalls"],
];
const REGRESSION_GROUPS = { 1: "会议名词", 2: "参照预期", 3: "宾语中的否定", 4: "时间从句后的故障" };

for (const [group, text, expected, heading] of REGRESSION_CASES) {
  const label = (heading ? heading + " / " : "") + text;
  test("语义回归：" + REGRESSION_GROUPS[group] + " / " + label, () => {
    const input = (heading ? heading + "\n" : "") + "- " + text;
    assert.deepEqual(placements(input), [{ bucket: expected, text }], label);
  });
}

test("内置示例碎片的分类保持不变", () => {
  const o = Core.organizeFragments(Core.SAMPLE_FRAGMENTS);
  assert.deepEqual(Array.from(o.outputs), [
    "完成：导出脚本的最小版本，能把表格转成 Markdown",
    "修复了移动端表格横向溢出",
    "Agent 跑通了 12 条单元测试",
    "写完 README 的使用说明"
  ]);
  assert.deepEqual(Array.from(o.pitfalls), [
    "踩坑：没搜现有脚本，重复写了一下午",
    "和协作方口头约了数据交付时间",
    "合并了一个界面小改动，没跑冒烟清单"
  ]);
  assert.deepEqual(Array.from(o.next), [
    "下周：给导出脚本补 3 个边界用例",
    "计划把周复盘流程固定到每周五下午",
    "待办：整理防复发规则库"
  ]);
  assert.deepEqual(Array.from(o.notes), []);
});

function card(id, week, createdAt = "", rule = "规则内容" + id) {
  return { id, week, createdAt, rule };
}

test("周次比较：非法周次排在有效周次之后且比较结果为有限数", () => {
  const invalid = ["unknown", "", null, undefined, "2025-W53", "2026-W00", "2026-W99", "2026-W01extra", 202652, ["2026-W01"]];
  for (const bad of invalid) {
    const show = JSON.stringify(bad);
    assert.equal(Core.compareWeeks("2026-W01", bad), -1, show);
    assert.equal(Core.compareWeeks(bad, "2026-W01"), 1, show);
    assert.equal(Core.compareWeeks(bad, bad), 0, show);
    assert.equal(Core.compareWeeks(bad, "other"), 0, show);
  }
});

test("规则库：非法周次统一放在最后，非法项保持原有顺序", () => {
  const cards = [
    card("bad1", "unknown", "2026-12-03", "重复规则"),
    card("late", "2027-W01"),
    card("bad2", "2025-W53", "2026-12-01"),
    card("early2", "2026-W01", "2026-01-02"),
    card("tie1", "2026-W02", "2026-01-03"),
    card("missing", undefined),
    card("early1", "2026-W01", "2026-01-01", "重复规则"),
    card("tie2", "2026-W02", "2026-01-03"),
    card("bad3", null)
  ];
  const before = JSON.stringify(cards);
  const lib = Core.buildRuleLibrary(cards);
  assert.deepEqual(Array.from(lib, r => r.cardIds[0]), ["early1", "early2", "tie1", "tie2", "late", "bad2", "missing", "bad3"]);
  assert.deepEqual(Array.from(lib[0].cardIds), ["early1", "bad1"]);
  assert.equal(lib[0].firstWeek, "2026-W01");
  assert.equal(JSON.stringify(cards), before);
});
