import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(path.resolve(__dirname, ".."), "index.html"), "utf8");
function loadCore() {
  const match = html.match(/<script id="core-logic">([\s\S]*?)<\/script>/);
  const sandbox = { Date, Math, Number, String, Array, Object, JSON, RegExp };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(match[1], sandbox, { filename: "core-logic.js" });
  return sandbox.WeeklyReviewMirror;
}
const Core = loadCore();

function category(text, heading = "") {
  const input = (heading ? heading + String.fromCharCode(10) : "") + "- " + text;
  const o = Core.organizeFragments(input);
  return ["outputs", "pitfalls", "next", "notes"].filter(k => o[k].length).join(",");
}

test("明确已经完成的工作归入真实产出", () => {
  for (const text of [
    "完成了下周排期表",
    "已完成下周排期表",
    "今天做完了下周排期表",
    "修复了导出报错",
    "已修复导出报错",
    "解决了接口报错",
    "导出报错已修复",
    "完成了下周排期表，并修复了导出报错",
    "按计划完成了下周排期表"
  ]) {
    assert.equal(category(text), "outputs", text);
  }
});

test("未来计划、否定和混合进展不被算作已完成产出", () => {
  for (const text of ["下周完成报告", "下周完成了排期后再开始评审", "计划修复导出报错"]) {
    assert.equal(category(text), "next", text);
  }
  for (const text of ["没有修复导出报错", "没修复导出报错", "尚未修复导出报错", "修复了导出报错吗？", "修复了导出报错，但导入仍然失败"]) {
    assert.equal(category(text), "pitfalls", text);
  }
  assert.equal(category("修复了导出报错，下周整理文档"), "next");
  assert.notEqual(category("没有完成报告"), "outputs");
});

test("用户明确写出的栏目标题保持优先", () => {
  assert.equal(category("修复了导出报错", "## 踩坑与周周蠢"), "pitfalls");
  assert.equal(category("完成了下周排期表", "## 踩坑与周周蠢"), "pitfalls");
  assert.equal(category("完成了下周排期表", "## 下周计划"), "next");
  assert.equal(category("修复了导出报错", "**下周计划**"), "next");
  assert.equal(category("修复了导出报错", "## 真实产出"), "outputs");
  assert.equal(category("整理会议材料", "## 下周计划"), "next");
  assert.equal(category("没有修复导出报错", "## 真实产出"), "outputs");
  assert.equal(category("没有修复导出报错", "## 踩坑与周周蠢"), "pitfalls");
});

test("无标点的转折和后续计划不会被当成全部完成", () => {
  assert.equal(category("修复了导出报错但导入还是失败"), "pitfalls");
  assert.equal(category("完成了下周排期表并计划明天发送"), "next");
  assert.equal(category("如果导出报错已修复"), "pitfalls");
  assert.equal(category("完成了上周未完成的报告"), "outputs");
  assert.equal(category("[ ] 修复了导出报错"), "next");
  const o = Core.organizeFragments("- [ ] 完成了下周排期表\n- [ ] 修复了导出报错");
  assert.deepEqual([...o.outputs], []);
  assert.equal(o.next.length, 2);
});
