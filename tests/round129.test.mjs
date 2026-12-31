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
    data, pages: [], failRead: false, failWrite: false, failBackup: false, failBackupRead: false, ignoreBackup: false, writes: [],
    saved() { return data.has(KEY) ? JSON.parse(data.get(KEY)) : null; },
    titles() { return (env.saved()?.cards || []).map((c) => c.title); }
  };
  env.storage = {
    get length() { return data.size; },
    key(i) { return Array.from(data.keys())[i] ?? null; },
    getItem(k) {
      if (env.failRead || (env.failBackupRead && k !== KEY)) throw new Error("read denied");
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (env.failWrite) throw new Error("quota exceeded");
      if (k !== KEY && env.failBackup) throw new Error("backup storage unavailable");
      if (k !== KEY && env.ignoreBackup) return;
      env.writes.push({ key: k, value: String(v), mainBefore: data.has(KEY) ? data.get(KEY) : null });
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
      corruptedDownloads() {
        const list = get("unreadable-downloads");
        const matches = [...list.innerHTML.matchAll(/data-unreadable="(\d+)"/g)];
        return matches.map((m) => {
          const before = blobs.length;
          const btn = { getAttribute(name) { return name === "data-unreadable" ? m[1] : null; } };
          list.fire("click", { target: { closest() { return btn; } } });
          return blobs.length > before ? blobs[blobs.length - 1].text : null;
        });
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


function backups(env) {
  return Array.from(env.data.entries()).filter(([k]) => k !== KEY).map(([, v]) => v);
}

function assertBackedUpBeforeWrite(env, raw) {
  assert.deepEqual(backups(env), [raw]);
  const mainWrite = env.writes.findIndex((w) => w.key === KEY);
  const backupWrite = env.writes.findIndex((w) => w.key !== KEY && w.value === raw);
  assert.ok(backupWrite >= 0, "backup must be written");
  assert.ok(mainWrite > backupWrite, "backup must be written before overwriting the archive");
  assert.equal(env.writes[backupWrite].mainBefore, raw);
}

const CORRUPT = "\uFEFF{\"cards\":[{\"id\":\"lost\",\"title\":\"损坏的回顾\"}]\r\n  <b>原文</b> ";

for (const notify of [false, true]) {
  test("saving old cards backs up an archive corrupted by another page (storage event: " + notify + ")", () => {
    const env = environment({ cards: [card("a")], fragments: "保留的碎片" });
    const a = env.open();
    env.open();
    env.data.set(KEY, CORRUPT);
    if (notify) a.notify();
    assert.equal(env.data.get(KEY), CORRUPT, "reading alone must not overwrite the archive");
    a.add("后续新增");
    assertBackedUpBeforeWrite(env, CORRUPT);
    assert.deepEqual(env.titles().sort(), ["后续新增", "回顾a"].sort());
    assert.equal(env.saved().fragments, "保留的碎片");
  });
}

test("first opening an already corrupted archive and then saving backs up the exact original", () => {
  const env = environment(null);
  env.data.set(KEY, CORRUPT);
  const a = env.open();
  assert.deepEqual(a.shown(), []);
  assert.equal(env.data.get(KEY), CORRUPT);
  a.fragments("新的碎片");
  assertBackedUpBeforeWrite(env, CORRUPT);
  assert.equal(env.saved().fragments, "新的碎片");
  assert.deepEqual(env.saved().cards, []);
});

for (const initial of [false, true]) {
  test("backup failure leaves corrupted archive unchanged and shows a Chinese error (initial: " + initial + ")", () => {
    const env = initial ? environment(null) : environment({ cards: [card("a")] });
    if (initial) env.data.set(KEY, CORRUPT);
    const a = env.open();
    env.data.set(KEY, CORRUPT);
    env.failBackup = true;
    a.add("未保存卡片");
    assert.equal(env.data.get(KEY), CORRUPT);
    assert.deepEqual(backups(env), []);
    assert.equal(env.writes.some((w) => w.key === KEY), false);
    const message = a.get("storage-banner").textContent;
    assert.match(message, /备份.*失败|无法备份/);
    assert.match(message, /未覆盖|没有覆盖/);
    assert.match(message, /下载/);

    a.fragments("再次尝试");
    assert.equal(env.data.get(KEY), CORRUPT);
    env.failBackup = false;
    a.click("btn-organize");
    assertBackedUpBeforeWrite(env, CORRUPT);
    assert.ok(env.titles().includes("未保存卡片"));
  });
}

test("unreadable or silently failing backup storage prevents overwriting", () => {
  for (const mode of ["failBackupRead", "ignoreBackup"]) {
    const env = environment(null);
    env.data.set(KEY, CORRUPT);
    const a = env.open();
    env[mode] = true;
    a.fragments("新的碎片");
    assert.equal(env.data.get(KEY), CORRUPT, mode);
    assert.match(a.get("storage-banner").textContent, /未覆盖|没有覆盖/);
  }
});

test("identical corrupted contents are stored once and different contents are kept separately", () => {
  const env = environment(null);
  const a = env.open();
  for (const raw of [CORRUPT, CORRUPT, "[1,2]", CORRUPT, "null"]) {
    env.data.set(KEY, raw);
    a.fragments("保存");
    assert.equal(env.saved().fragments, "保存");
  }
  assert.deepEqual(backups(env).sort(), [CORRUPT, "[1,2]", "null"].sort());
  const reloaded = env.open();
  env.data.set(KEY, CORRUPT);
  reloaded.fragments("重新打开");
  assert.equal(backups(env).length, 3);
});

test("users can download current and saved corrupted archives after reopening without importing them", () => {
  const env = environment(null);
  env.data.set(KEY, CORRUPT);
  const a = env.open();
  assert.deepEqual(a.corruptedDownloads(), [CORRUPT]);
  assert.equal(a.get("unreadable-downloads").innerHTML.includes("<b>原文</b>"), false);

  env.failBackup = true;
  a.fragments("新的碎片");
  assert.deepEqual(a.corruptedDownloads(), [CORRUPT]);
  env.failBackup = false;
  a.fragments("新的碎片2");

  const b = env.open();
  assert.deepEqual(b.shown(), []);
  assert.deepEqual(b.corruptedDownloads(), [CORRUPT]);
  assert.equal(b.exported().fragments, "新的碎片2");
  assert.deepEqual(b.exported().cards, []);

  b.import({ cards: [] });
  const second = "[3]";
  env.data.set(KEY, second);
  b.notify();
  assert.deepEqual(b.corruptedDownloads().sort(), [CORRUPT, second].sort());
  b.fragments("保存另一份");
  assert.deepEqual(b.corruptedDownloads().sort(), [CORRUPT, second].sort());
});

test("direct core writes also back up unreadable archives", () => {
  const env = environment(null);
  const a = env.open();
  const Core = a.Core;
  const mem = new Map([[KEY, "{direct broken"]]);
  const storage = {
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); }
  };
  assert.equal(Core.saveState(storage, { cards: [], fragments: "one" }), true);
  mem.set(KEY, "{direct broken");
  assert.equal(Core.saveState(storage, { cards: [], fragments: "two" }), true);
  assert.deepEqual(Array.from(mem.entries()).filter(([k]) => k !== KEY).map(([, v]) => v), ["{direct broken"]);

  mem.set(KEY, "{another broken");
  const failing = {
    getItem: storage.getItem,
    setItem(k, v) {
      if (k !== KEY) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; }
      mem.set(k, String(v));
    }
  };
  assert.equal(Core.saveState(failing, { cards: [] }), false);
  assert.equal(mem.get(KEY), "{another broken");
});

test("normal archives still merge across pages without creating corrupted-data backups", () => {
  const env = environment({ cards: [card("a")] });
  const a = env.open(), b = env.open();
  a.add("页面甲");
  b.add("页面乙");
  assert.deepEqual(env.titles().sort(), ["回顾a", "页面甲", "页面乙"].sort());
  a.action("delete", "a");
  b.fragments("正常碎片");
  assert.equal(env.titles().includes("回顾a"), false);
  assert.deepEqual(backups(env), []);
  assert.deepEqual(b.corruptedDownloads(), []);
});
