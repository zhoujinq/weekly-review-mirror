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
      if (!elements.has(id)) {
      const el = element();
      if (id === "fragments") {
        // Browser textareas normalize CRLF and CR to LF.
        let value = "";
        Object.defineProperty(el, "value", {
          get() { return value; },
          set(v) { value = String(v == null ? "" : v).replace(/\r\n?/g, "\n"); }
        });
      }
      elements.set(id, el);
    }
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


for (const [name, newline] of [["CRLF", "\r\n"], ["CR", "\r"]]) {
  for (const action of ["btn-organize", "btn-download-report"]) {
    test(name + " imported fragments cleared in another page stay cleared after " + action, () => {
      const env = environment({ cards: [card("a")], fragments: "" });
      const a = env.open();
      const imported = "- 完成第一项工作" + newline + "- 完成第二项工作";
      a.import({ cards: [], fragments: imported });
      assert.equal(env.saved().fragments, imported);
      const b = env.open();
      assert.equal(b.get("fragments").value, "- 完成第一项工作\n- 完成第二项工作");

      a.click("btn-clear-fragments");
      assert.equal(env.saved().fragments, "");
      b.click(action);

      assert.equal(env.saved().fragments, "");
      assert.equal(b.get("fragments").value, "");
      assert.doesNotMatch(b.get("report-preview").textContent, /完成第一项工作/);
      assert.doesNotMatch(b.get("storage-banner").textContent, /两个页面同时修改/);
      assert.deepEqual(env.titles(), ["回顾a"]);
    });
  }
}

test("line ending differences do not create fragment conflicts", () => {
  const Core = environment({ fragments: "" }).open().Core;
  const st = (fragments) => ({ schema: 1, cards: [], fragments, reportWeek: "" });
  const base = st("第一行\r\n第二行");
  const unchanged = Core.mergeConcurrentStates(base, st("第一行\n第二行"), st("最新\r\n内容"));
  assert.equal(unchanged.state.fragments, "最新\r\n内容");
  assert.equal(unchanged.fragmentsConflict, false);

  const remoteUnchanged = Core.mergeConcurrentStates(base, st("本页新内容"), st("第一行\n第二行"));
  assert.equal(remoteUnchanged.state.fragments, "本页新内容");
  assert.equal(remoteUnchanged.fragmentsConflict, false);

  const sameEdit = Core.mergeConcurrentStates(base, st("相同\n内容"), st("相同\r\n内容"));
  assert.equal(sameEdit.state.fragments, "相同\n内容");
  assert.equal(sameEdit.fragmentsConflict, false);

  const localClear = Core.mergeConcurrentStates(base, st(""), st("第一行\n第二行"));
  assert.equal(localClear.state.fragments, "");
  assert.equal(localClear.fragmentsConflict, false);
});

test("local clearing of imported CRLF fragments is not a conflict with equivalent remote text", () => {
  const env = environment({ fragments: "第一行\r\n第二行" });
  const a = env.open(), b = env.open();
  b.click("btn-organize");
  assert.equal(env.saved().fragments, "第一行\n第二行");
  a.click("btn-clear-fragments");
  assert.equal(env.saved().fragments, "");
  assert.doesNotMatch(a.get("storage-banner").textContent, /两个页面同时修改/);
});

test("actual edits to imported CRLF fragments still preserve both pages' content", () => {
  const env = environment({ fragments: "第一行\r\n第二行" });
  const a = env.open(), b = env.open();
  a.fragments("另一页面的新碎片");
  b.fragments("第一行\n第二行 ");
  assert.equal(env.saved().fragments, "另一页面的新碎片\n\n第一行\n第二行 ");
  assert.match(b.get("storage-banner").textContent, /两个页面同时修改/);

  const env2 = environment({ fragments: "第一行\r\n第二行" });
  const c = env2.open(), d = env2.open();
  c.click("btn-clear-fragments");
  d.fragments("第一行\n第二行\n新增内容");
  assert.equal(env2.saved().fragments, "第一行\n第二行\n新增内容");
});

for (const notify of [true, false]) {
  test("repeated failed saves merge unsaved fragments only with the latest remote text (notify=" + notify + ")", () => {
    const env = environment({ cards: [card("a")], fragments: "原文" });
    const a = env.open(), b = env.open();
    env.failWrite = true;
    a.fragments("甲未保存\n甲未保存");
    env.failWrite = false;

    for (let i = 0; i < 5; i++) {
      b.fragments("乙更新" + i);
      if (notify) a.notify();
      env.failWrite = true;
      a.click("btn-organize");
      env.failWrite = false;
      assert.equal(env.saved().fragments, "乙更新" + i);
      assert.equal(a.get("fragments").value, "乙更新" + i + "\n\n甲未保存\n甲未保存");
    }

    b.add("其他页面新增卡片");
    a.notify();
    a.click("btn-organize");
    assert.equal(env.saved().fragments, "乙更新4\n\n甲未保存\n甲未保存");
    assert.ok(env.titles().includes("其他页面新增卡片"));

    b.notify();
    b.fragments("后续内容");
    a.notify();
    assert.equal(a.get("fragments").value, "后续内容");
  });
}

test("edits made after an unsaved fragment conflict are preserved", () => {
  const env = environment({ fragments: "原文" });
  const a = env.open(), b = env.open();
  env.failWrite = true;
  a.fragments("甲未保存");
  env.failWrite = false;
  b.fragments("乙第一次");
  a.notify();

  env.failWrite = true;
  a.fragments("甲整理后的文字");
  env.failWrite = false;
  b.fragments("乙第二次");
  a.notify();
  b.fragments("乙第三次");
  a.notify();

  assert.equal(a.get("fragments").value, "乙第三次\n\n甲整理后的文字");
  a.click("btn-organize");
  assert.equal(env.saved().fragments, "乙第三次\n\n甲整理后的文字");
});

test("clearing an unsaved merged fragment or local fragments keeps existing deletion behavior", () => {
  const env = environment({ fragments: "原文" });
  const a = env.open(), b = env.open();
  env.failWrite = true;
  a.fragments("甲未保存");
  env.failWrite = false;
  b.fragments("乙第一次");
  a.notify();

  env.failWrite = true;
  a.click("btn-clear-fragments");
  env.failWrite = false;
  a.click("btn-organize");
  assert.equal(env.saved().fragments, "");

  const env2 = environment({ fragments: "原文" });
  const c = env2.open(), d = env2.open();
  env2.failWrite = true;
  c.click("btn-clear-fragments");
  env2.failWrite = false;
  d.fragments("丁的碎片");
  c.notify();
  d.fragments("原文");
  c.notify();
  c.click("btn-organize");
  assert.equal(env2.saved().fragments, "原文");
});

test("unsaved fragments survive repeated remote updates across clearing and joined remote content", () => {
  const env = environment({ fragments: "原文" });
  const a = env.open(), b = env.open();
  env.failWrite = true;
  a.fragments("甲未保存");
  env.failWrite = false;

  b.fragments("乙第一次");
  a.notify();
  b.fragments("乙第一次\n\n甲未保存");
  a.notify();
  assert.equal(a.get("fragments").value, "乙第一次\n\n甲未保存");

  b.fragments("乙第二次\r");
  const saved = env.saved();
  saved.fragments = "乙第二次\r\n";
  env.data.set(KEY, JSON.stringify(saved));
  a.notify();
  assert.equal(a.exported().fragments, "乙第二次\r\n\n甲未保存");

  b.fragments("");
  a.notify();
  assert.equal(a.get("fragments").value, "甲未保存");

  b.fragments("原文");
  a.notify();
  assert.equal(a.get("fragments").value, "原文\n\n甲未保存");
  a.fragments("甲再次清空前的内容");
  assert.equal(env.saved().fragments, "甲再次清空前的内容");
});
