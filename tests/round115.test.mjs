import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
const script = (id) => {
  const start = html.indexOf('<script id="' + id + '">');
  assert.ok(start >= 0, id);
  return html.slice(html.indexOf(">", start) + 1, html.indexOf("</script>", start));
};
const KEY = "weekly-review-mirror:v1";

function card(id, extra = {}) {
  return {
    id, week: "2026-W52", date: "2026-12-22", title: "回顾" + id,
    blocker: "演示前只剩半天的时间", decision: "跳过回归测试直接合并",
    foolish: "小改动影响了相邻页面布局", better: "",
    rule: "当合并界面改动时，必须先跑完核心页面清单" + id,
    score: 3, verified: false, createdAt: "2026-12-22T02:00:00.000Z", ...extra
  };
}

function environment(initial = null) {
  const data = new Map();
  if (initial) data.set(KEY, JSON.stringify({ schema: 1, cards: [], fragments: "", reportWeek: "2026-W52", ...initial }));
  const env = {
    data, pages: [], failRead: false, failWrite: false,
    saved() { return data.has(KEY) ? JSON.parse(data.get(KEY)) : null; },
    titles() { return (env.saved()?.cards || []).map((c) => c.title); }
  };
  env.storage = {
    getItem(k) {
      if (env.failRead) throw new Error("read denied");
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (env.failWrite) throw new Error("quota exceeded");
      data.set(k, String(v));
    }
  };
  env.open = () => {
    const elements = new Map();
    const listeners = new Map();
    const downloads = [];
    const radio = { value: "3", checked: true };
    function element() {
      const handlers = new Map();
      return {
        value: "", textContent: "", innerHTML: "", className: "", files: [],
        style: {}, classList: { add() {}, remove() {} },
        addEventListener(name, fn) { handlers.set(name, fn); },
        fire(name, ev = {}) {
          const fn = handlers.get(name);
          assert.ok(fn, "missing listener " + name);
          return fn.call(this, { preventDefault() {}, ...ev });
        },
        setAttribute() {}, getAttribute() { return null; },
        appendChild() {}, remove() {}, click() { downloads.push(this); }, select() {}
      };
    }
    const get = (id) => {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    };
    const blobs = [];
    const window = {
      localStorage: env.storage,
      addEventListener(name, fn) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(fn);
      }
    };
    const document = {
      getElementById: get,
      querySelector(sel) { return sel.includes("tbody") ? get("trend-body") : radio; },
      createElement: element,
      body: { appendChild() {} },
      execCommand() { return true; }
    };
    class FakeBlob {
      constructor(parts) { this.text = parts.join(""); blobs.push(this); }
    }
    const sandbox = {
      window, document, navigator: {}, Blob: FakeBlob,
      URL: { createObjectURL() { return "blob:test"; }, revokeObjectURL() {} },
      FileReader: class {
        readAsText(file) { this.result = file.content; this.onload(); }
      },
      setTimeout() {}, Date, Math, JSON, console
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(script("core-logic"), sandbox);
    vm.runInContext(script("wrm-app"), sandbox);
    const page = {
      get, Core: sandbox.WeeklyReviewMirror,
      click(id) { const el = get(id); el.fire("click", { target: el }); },
      add(title) {
        const c = card(title);
        get("f-title").value = title;
        get("f-week").value = c.week;
        for (const f of ["blocker", "decision", "foolish", "better", "rule"]) get("f-" + f).value = c[f];
        get("card-form").fire("submit");
      },
      action(act, id) {
        const btn = { getAttribute(name) { return name === "data-id" ? id : act; } };
        get("card-list").fire("click", { target: { closest() { return btn; } } });
      },
      fragments(text) { get("fragments").value = text; get("fragments").fire("input"); },
      week(value) { get("report-week").value = value; get("report-week").fire("change"); },
      import(payload) {
        const input = get("import-json");
        input.files = [{ size: 100, content: JSON.stringify(payload) }];
        input.fire("change");
      },
      notify(key = KEY, storageArea = env.storage) {
        for (const fn of listeners.get("storage") || []) fn({ key, storageArea });
      },
      shown() {
        return [...get("card-list").innerHTML.matchAll(/<span class="card-title">(.*?)<\/span>/g)]
          .map((m) => m[1]);
      },
      exported() {
        get("btn-export-json").fire("click");
        return JSON.parse(blobs[blobs.length - 1].text);
      }
    };
    env.pages.push(page);
    return page;
  };
  return env;
}

const titles = (cards) => Array.from(cards, (c) => c.title).sort();
const ids = (cards) => Array.from(cards, (c) => c.id).sort();

test("two pages adding review cards keep both cards even before storage events arrive", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  a.add("页面甲");
  b.add("页面乙");
  assert.deepEqual(env.titles().sort(), ["回顾a", "页面乙", "页面甲"].sort());
  assert.equal(new Set(env.saved().cards.map((c) => c.id)).size, 3);
  assert.deepEqual(b.shown().sort(), env.titles().sort());
});

test("saving unrelated changes in a stale page preserves other pages' deletions and verification", () => {
  const env = environment({ cards: [card("a"), card("b")] });
  const a = env.open(), b = env.open();
  a.action("delete", "a");
  a.action("verify", "b");
  b.fragments("- 完成乙页面的工作");
  assert.deepEqual(ids(env.saved().cards), ["b"]);
  assert.equal(env.saved().cards[0].verified, true);
  assert.equal(env.saved().fragments, "- 完成乙页面的工作");
});

test("local deletion does not remove a card added by another page", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  a.add("页面甲");
  b.action("delete", "a");
  assert.deepEqual(env.titles(), ["页面甲"]);
});

test("deleting or verifying a card already deleted elsewhere does not restore it", () => {
  const env = environment({ cards: [card("a"), card("b")] });
  const a = env.open(), b = env.open();
  a.action("delete", "a");
  a.action("delete", "b");
  b.action("verify", "a");
  b.action("delete", "b");
  assert.deepEqual(env.saved().cards, []);
});

test("two stale pages setting the same verification keep the requested status", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  a.action("verify", "a");
  b.action("verify", "a");
  assert.equal(env.saved().cards[0].verified, true);
});

test("storage events update other pages without losing an unfinished card form", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  b.get("f-title").value = "尚未提交的草稿";
  a.add("页面甲");
  a.fragments("- 完成甲页面的同步内容");
  a.week("2026-W51");
  b.notify();
  assert.deepEqual(b.shown().sort(), ["回顾a", "页面甲"].sort());
  assert.equal(b.get("fragments").value, "- 完成甲页面的同步内容");
  assert.equal(b.get("report-week").value, "2026-W51");
  assert.match(b.get("report-preview").textContent, /甲页面的同步内容/);
  assert.equal(b.get("f-title").value, "尚未提交的草稿");
});

test("clearing browser storage is reflected and stale pages do not restore cleared data", () => {
  const env = environment({ cards: [card("a")], fragments: "旧碎片" });
  const a = env.open(), b = env.open();
  env.data.clear();
  a.notify(null);
  assert.deepEqual(a.shown(), []);
  assert.equal(a.get("fragments").value, "");
  b.add("清空后新增");
  assert.deepEqual(env.titles(), ["清空后新增"]);
  assert.equal(env.saved().fragments, "");
});

test("fragment, report week and card edits from different pages are merged by field", () => {
  const env = environment({ cards: [card("a")], fragments: "原文" });
  const a = env.open(), b = env.open();
  a.fragments("甲页面的新碎片");
  b.week("2026-W50");
  assert.equal(env.saved().fragments, "甲页面的新碎片");
  assert.equal(env.saved().reportWeek, "2026-W50");
  b.action("verify", "a");
  a.fragments("甲页面再次修改");
  assert.equal(env.saved().cards[0].verified, true);
  assert.equal(env.saved().reportWeek, "2026-W50");
});

test("concurrent edits to the same fragments preserve both versions", () => {
  const env = environment({ fragments: "原文" });
  const a = env.open(), b = env.open();
  a.fragments("甲写的内容");
  b.fragments("乙写的内容");
  const saved = env.saved().fragments;
  assert.ok(saved.includes("甲写的内容"));
  assert.ok(saved.includes("乙写的内容"));
  assert.equal(b.get("fragments").value, saved);
  assert.match(b.get("storage-banner").textContent, /两个页面/);
});

test("sample cards and imports use the latest saved cards", () => {
  const env = environment(null);
  const a = env.open(), b = env.open();
  a.click("btn-sample-all");
  const count = env.saved().cards.length;
  b.click("btn-sample-all");
  assert.equal(env.saved().cards.length, count);

  a.fragments("甲已有的碎片");
  b.import({ cards: [card("imported")], fragments: "导入的碎片" });
  assert.equal(env.saved().cards.length, count + 1);
  assert.equal(env.saved().fragments, "甲已有的碎片");

  const c = env.open();
  a.add("导出前新增");
  assert.ok(titles(c.exported().cards).includes("导出前新增"));
});

test("clearing all asks again if another page added cards the user has not seen", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  b.click("btn-clear-cards");
  a.add("页面甲");
  b.click("btn-clear-cards");
  assert.equal(env.saved().cards.length, 2);
  b.click("btn-clear-cards");
  b.click("btn-clear-cards");
  assert.deepEqual(env.saved().cards, []);
});

test("unsaved changes survive another page's save and are merged on retry", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  env.failWrite = true;
  a.add("甲未保存");
  a.fragments("甲未保存的碎片");
  env.failWrite = false;
  b.add("页面乙");
  b.fragments("乙的碎片");
  a.notify();
  assert.deepEqual(a.shown().sort(), ["回顾a", "甲未保存", "页面乙"].sort());
  a.click("btn-organize");
  assert.deepEqual(env.titles().sort(), ["回顾a", "甲未保存", "页面乙"].sort());
  assert.equal(env.saved().fragments.split("甲未保存的碎片").length - 1, 1);
  assert.ok(env.saved().fragments.includes("乙的碎片"));
});

test("a failed read does not overwrite existing saved data", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  b.add("页面乙");
  const before = env.data.get(KEY);
  env.failRead = true;
  a.add("页面甲");
  assert.equal(env.data.get(KEY), before);
  assert.match(a.get("storage-banner").textContent, /刷新后会丢失/);
  env.failRead = false;
  a.week("2026-W51");
  assert.deepEqual(env.titles().sort(), ["回顾a", "页面乙", "页面甲"].sort());
});

test("importing into a stale page keeps cards saved by another page", () => {
  const env = environment(null);
  const a = env.open(), b = env.open();
  a.import({ cards: [card("same", { title: "甲导入" })] });
  b.import({ cards: [card("other", { title: "乙导入" })] });
  assert.deepEqual(env.titles().sort(), ["乙导入", "甲导入"].sort());
  assert.match(b.get("backup-alert").innerHTML, /已导入 1 张/);
});

test("storage becoming unreadable keeps the current page's records", () => {
  const env = environment({ cards: [card("a")], fragments: "保留的碎片" });
  const a = env.open();
  env.data.set(KEY, "{broken");
  a.notify();
  assert.deepEqual(a.shown(), ["回顾a"]);
  a.add("后续新增");
  assert.deepEqual(env.titles().sort(), ["后续新增", "回顾a"].sort());
  assert.equal(env.saved().fragments, "保留的碎片");
});

test("single-page saves and unrelated storage events keep existing behavior", () => {
  const env = environment(null);
  const a = env.open();
  a.add("单页卡片");
  a.fragments("单页碎片");
  assert.deepEqual(env.titles(), ["单页卡片"]);
  env.data.set(KEY, JSON.stringify({ schema: 1, cards: [], fragments: "", reportWeek: "" }));
  a.notify("another-key");
  a.notify(KEY, {});
  assert.deepEqual(a.shown(), ["单页卡片"]);
  a.notify();
  assert.deepEqual(a.shown(), []);
});
