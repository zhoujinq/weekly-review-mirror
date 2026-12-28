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

test("中文习惯的紧贴编号（1、 2. （3））会被去掉，并与无编号写法去重", () => {
  const o = Core.organizeFragments(["1、完成登录模块联调", "2.写完周报模板", "（3）跑通导出脚本", "- 完成登录模块联调"].join("\n"));
  assert.deepEqual([...o.outputs], ["完成登录模块联调", "写完周报模板", "跑通导出脚本"]);
});

test("编号去除不误伤小数、日期和版本号开头的正文", () => {
  const o = Core.organizeFragments(["2.5 天完成接口迁移", "2026.12 完成年度总结", "1.2.0 版本发布"].join("\n"));
  assert.deepEqual([...o.outputs], ["2.5 天完成接口迁移", "2026.12 完成年度总结", "1.2.0 版本发布"]);
});

test("“按计划 / 原计划”描述已发生的事，不归入下周计划", () => {
  const o = Core.organizeFragments(["- 按计划完成了接口联调", "- 原计划周三上线，实际周三上线", "- 计划把周复盘固定到周五"].join("\n"));
  assert.deepEqual([...o.outputs], ["按计划完成了接口联调", "原计划周三上线，实际周三上线"]);
  assert.deepEqual([...o.next], ["计划把周复盘固定到周五"]);
});
