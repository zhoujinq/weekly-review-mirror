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

const hostile = {
  toString() { throw new Error("cannot convert"); },
  valueOf() { throw new Error("cannot convert"); }
};

const invalid = [
  ["null", null],
  ["undefined", undefined],
  ["empty string", ""],
  ["unknown string", "unknown"],
  ["malformed week", "2026-W1"],
  ["trailing text", "2026-W01extra"],
  ["year zero", "0000-W01"],
  ["week zero", "2026-W00"],
  ["nonexistent ISO week", "2025-W53"],
  ["week 99", "2026-W99"],
  ["array", ["2026-W01"]],
  ["empty array", []],
  ["Symbol", Symbol("2026-W01")],
  ["BigInt", 202601n],
  ["number", 202601],
  ["NaN", NaN],
  ["boolean", true],
  ["object", {}],
  ["null-prototype object", Object.create(null)],
  ["hostile object", hostile]
];

function card(id, week, createdAt = "", rule = "规则内容" + id) {
  return { id, week, createdAt, rule };
}

function renderDescending(cards) {
  const start = html.indexOf("      function renderCards() {");
  const end = html.indexOf("      function findCard(", start);
  assert.ok(start >= 0 && end > start, "renderCards must exist");
  const elements = {};
  let comparator;
  class ObservedArray extends Array {
    slice() {
      const copy = Array.prototype.slice.call(this);
      const sort = copy.sort;
      copy.sort = function (cmp) {
        comparator = cmp;
        return sort.call(this, cmp);
      };
      return copy;
    }
  }
  const context = {
    Core,
    state: { cards: ObservedArray.from(cards) },
    $: (id) => (elements[id] ||= { innerHTML: "", textContent: "" }),
    // 本测试只检查渲染顺序；无法转成文本的值仅在此处用占位文本显示。
    esc: (v) => {
      if (v == null || typeof v === "string" || typeof v === "number") return Core.escapeHtml(v);
      return "[invalid]";
    },
    disarmClear() {}
  };
  vm.runInNewContext(html.slice(start, end) + "\nrenderCards();", context);
  const ids = Array.from(elements["card-list"].innerHTML.matchAll(/<article class="card[^"]*" data-id="([^"]*)"/g), m => m[1]);
  return { ids, comparator };
}

function sign(n) {
  assert.equal(typeof n, "number");
  assert.ok(Number.isFinite(n), "comparison must return a finite number, got " + String(n));
  return Math.sign(n);
}

function ruleOrder(cards) {
  return Array.from(Core.buildRuleLibrary(cards), r => r.cardIds[0]);
}

const validCards = () => [
  card("v1", "2027-W01", "2026-01-01"),
  card("v2", "2026-W53", "2026-12-29"),
  card("v3", "2025-W52", "2025-12-24"),
  card("v4", "2026-W53", "2026-12-30"),
  card("v5", "2026-W01", "2025-12-30"),
  card("v6", "2026-W53", "2026-12-29"),
  card("v7", "2020-W53", ""),
  card("v8", "2026-W02", undefined),
  card("v9", "2026-W02", "")
];
const ascendingValid = ["v7", "v3", "v5", "v8", "v9", "v2", "v6", "v4", "v1"];
const descendingValid = ["v1", "v4", "v2", "v6", "v8", "v9", "v5", "v3", "v7"];

function mixedCards() {
  const good = validCards();
  const bad = invalid.map(([, week], i) =>
    card("bad" + i, week, i % 3 === 0 ? "2026-12-" + String(28 - i).padStart(2, "0") : i % 3 === 1 ? Symbol("created") : hostile)
  );
  const mixed = [];
  for (let i = 0; i < Math.max(good.length, bad.length); i++) {
    if (i < bad.length) mixed.push(bad[i]);
    if (i < good.length) mixed.push(good[i]);
  }
  return { mixed, badIds: bad.map(c => c.id) };
}

test("周次比较：有效与各类非法周次互换位置后都返回有限数", () => {
  for (const [label, bad] of invalid) {
    assert.doesNotThrow(() => {
      assert.equal(sign(Core.compareWeeks("2026-W01", bad)), -1, label);
      assert.equal(sign(Core.compareWeeks(bad, "2026-W01")), 1, label);
    }, label);
  }
});

test("周次比较：两个非法周次任意组合都视为相同排序位置", () => {
  for (const [la, a] of invalid) {
    for (const [lb, b] of invalid) {
      const ab = Core.compareWeeks(a, b);
      const ba = Core.compareWeeks(b, a);
      assert.equal(sign(ab), 0, la + " / " + lb);
      assert.equal(sign(ba), 0, lb + " / " + la);
    }
  }
});

test("倒序卡片比较函数：正反两个方向都返回有限数，非法周次在后", () => {
  const { comparator } = renderDescending([card("a", "2026-W01"), card("b", "2026-W02")]);
  assert.equal(typeof comparator, "function");
  const good = card("good", "2026-W02", "2026-01-08");
  assert.equal(sign(comparator(good, card("early", "2026-W01"))), -1);
  assert.equal(sign(comparator(card("early", "2026-W01"), good)), 1);
  for (const [la, a] of invalid) {
    const x = card("x", a, Symbol("created"));
    assert.equal(sign(comparator(good, x)), -1, la);
    assert.equal(sign(comparator(x, good)), 1, la);
    for (const [lb, b] of invalid) {
      const y = card("y", b, hostile);
      assert.equal(sign(comparator(x, y)), 0, la + " / " + lb);
      assert.equal(sign(comparator(y, x)), 0, la + " / " + lb);
    }
  }
});

test("有效周次：规则库与倒序卡片保持原有的周次和创建顺序", () => {
  const cards = validCards();
  assert.deepEqual(ruleOrder(cards), ascendingValid);
  assert.deepEqual(renderDescending(cards).ids, descendingValid);
  assert.deepEqual(ruleOrder(cards.slice().reverse()), ["v7", "v3", "v5", "v9", "v8", "v6", "v2", "v4", "v1"]);
  assert.deepEqual(renderDescending(cards.slice().reverse()).ids, ["v1", "v4", "v6", "v2", "v9", "v8", "v5", "v3", "v7"]);

  const weeks = [["2025-W52", "2026-W01"], ["2026-W53", "2027-W01"], ["2020-W53", "2021-W01"]];
  for (const [a, b] of weeks) {
    assert.equal(sign(Core.compareWeeks(a, b)), -1);
    assert.equal(sign(Core.compareWeeks(b, a)), 1);
    assert.equal(sign(Core.compareWeeks(a, a)), 0);
  }
  assert.equal(sign(Core.compareWeeks("2026-W01", null)), -1);
});

test("规则库：多种非法周次稳定排在最后，有效项顺序不变", () => {
  const { mixed, badIds } = mixedCards();
  const before = mixed.slice();
  assert.deepEqual(ruleOrder(mixed), ascendingValid.concat(badIds));
  assert.deepEqual(mixed, before);
  mixed.forEach((c, i) => assert.equal(c, before[i]));
});

test("倒序卡片：多种非法周次稳定排在最后，有效项从新到旧", () => {
  const { mixed, badIds } = mixedCards();
  const before = mixed.slice();
  assert.deepEqual(renderDescending(mixed).ids, descendingValid.concat(badIds));
  mixed.forEach((c, i) => assert.equal(c, before[i]));
  assert.equal(mixed.length, before.length);
});

test("全部为非法周次：规则库与倒序卡片都保持输入顺序", () => {
  const cards = [
    card("z", "unknown", "2026-12-03"),
    card("y", null, "2026-12-01"),
    card("x", "", "2026-12-02"),
    card("w", undefined, ""),
    card("v", "2026-W99", "2026-11-01"),
    card("u", "2025-W53", "2026-10-01")
  ];
  const expected = ["z", "y", "x", "w", "v", "u"];
  assert.deepEqual(ruleOrder(cards), expected);
  assert.deepEqual(renderDescending(cards).ids, expected);
});

test("重复规则：优先采用最早的有效周次，无效项排在其后", () => {
  const cards = [
    card("bad1", null, "2025-01-01", "先跑完回归测试再合并"),
    card("late", "2026-W03", "2026-01-20", "先跑完回归测试再合并"),
    card("bad2", ["2026-W01"], "2025-01-02", "先跑完回归测试再合并"),
    card("early", "2026-W02", "2026-01-10", "先跑完回归测试再合并"),
    card("bad3", undefined, "2025-01-03", "另一条需要遵守的规则"),
    card("bad4", null, "2025-01-01", "另一条需要遵守的规则")
  ];
  const lib = Array.from(Core.buildRuleLibrary(cards));
  assert.equal(lib.length, 2);
  assert.equal(lib[0].firstWeek, "2026-W02");
  assert.deepEqual(Array.from(lib[0].cardIds), ["early", "late", "bad1", "bad2"]);
  assert.equal(lib[1].firstWeek, undefined);
  assert.deepEqual(Array.from(lib[1].cardIds), ["bad3", "bad4"]);
});

test("缺少周次字段的记录排在最后", () => {
  const cards = [
    { id: "missing", rule: "没有填写周次的规则" },
    card("good", "2026-W01"),
    { id: "missing2", rule: "另一条没有填写周次的规则" }
  ];
  assert.deepEqual(ruleOrder(cards), ["good", "missing", "missing2"]);
  assert.deepEqual(renderDescending(cards).ids, ["good", "missing", "missing2"]);
});
