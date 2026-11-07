const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

const source = fs.readFileSync(__dirname + "/editor.js", "utf8");
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };

// Run the real editor handlers with a small DOM/CodeMirror adapter. The fake API
// stores files separately from the browser cache, so reopening a fresh session
// verifies persistence rather than just checking the current document's text.
function createEditor(disk, options = {}) {
  function element() {
    const classes = new Set();
    const listeners = {};
    return {
      dataset: {}, value: "", textContent: "", innerHTML: "", disabled: false, children: [],
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        contains: (name) => classes.has(name),
        toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      },
      addEventListener: (name, handler) => (listeners[name] ||= []).push(handler),
      dispatch(name, event = {}) { (listeners[name] || []).forEach((handler) => handler(event)); },
      querySelector: () => null, querySelectorAll: () => [],
      appendChild(child) { this.children.push(child); },
      replaceChildren() { this.children = []; },
      focus() {}, setAttribute() {}, removeAttribute() {},
    };
  }
  const ids = ["editor-session", "editor-workspace", "editor-pane", "editor-path", "editor-content",
    "editor-apply-btn", "editor-toast", "file-tree-list", "editor-modal", "editor-modal-message",
    "editor-modal-input", "editor-modal-location", "editor-modal-files", "editor-modal-confirm", "editor-modal-cancel",
    "editor-save-status", "editor-node-inspector-label", "editor-close-session", "editor-session-closed",
    "editor-server-name", "editor-server-icon"];
  const elements = Object.fromEntries(ids.map((id) => [id, element()]));
  elements["editor-modal"].classList.add("hidden");
  elements["editor-session-closed"].classList.add("hidden");
  const document = Object.assign(element(), {
    readyState: "loading", hidden: false,
    getElementById: (id) => elements[id] || null,
    createElement: element,
  });
  const requests = [];
  const pending = [];
  let closeRequests = 0;
  let documentText = "";
  let change;
  const cm = {
    on(name, handler) { if (name === "change") change = handler; },
    getValue: () => documentText,
    setValue(value) { documentText = value; change?.(cm, { origin: "setValue" }); },
    edit(value) { documentText = value; change(cm, { origin: "+input" }); },
    listSelections: () => [{ anchor: { line: 0, ch: 2 }, head: { line: 0, ch: 2 } }],
    getScrollInfo: () => ({ left: 0, top: 40 }),
    setSelections() {}, scrollTo() {}, focus() {}, hasFocus: () => true,
  };
  const context = vm.createContext({
    document, console, URLSearchParams, Set, Promise,
    // Toast timers should not keep the test process alive.
    setTimeout: () => 1, clearTimeout() {},
    CodeMirror: { fromTextArea(ta) { documentText = ta.value; return cm; } },
    fetch: async (url, init = {}) => {
      const parsed = new URL(url, "http://editor.test");
      const path = parsed.searchParams.get("path");
      let data;
      if (parsed.pathname.endsWith("/session")) data = options.closed
        ? { valid: false, closed: true } : { valid: true, trusted: !options.staged, branding: options.branding };
      else if (parsed.pathname.endsWith("/session/close")) { closeRequests++; data = { success: true }; }
      else if (parsed.pathname.endsWith("/files")) data = { folders: [], files: [] };
      else if (parsed.pathname.endsWith("/file-state")) data = { exists: path in disk, content: disk[path] ?? null };
      else if (parsed.pathname.endsWith("/file")) data = disk[path];
      else if (parsed.pathname.endsWith("/apply")) {
        assert.equal(parsed.searchParams.get("token"), "testsession");
        const edits = JSON.parse(init.body).edits;
        requests.push(edits);
        const finish = () => {
          if (!options.staged && !options.dropWrites && !options.fail) {
            for (const edit of edits) disk[edit.path] = edit.content;
          }
          return options.fail ? { success: false, message: "Write failed" }
            : { success: true, staged: !!options.staged };
        };
        data = options.delay ? await new Promise((resolve) => pending.push(() => resolve(finish()))) : finish();
      } else throw new Error("Unexpected request: " + url);
      return { ok: true, json: async () => data, text: async () => data };
    },
  });
  context.window = Object.assign(element(), {
    location: { pathname: "/editor/testsession", search: "", hash: "" },
    history: { replaceState() {} },
    CastledEditorState: require("./editor-state.js"),
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `window.testEditor = {
    init: init, openFile: openFile, checkSessionStatus: checkSessionStatus,
    startNodeEdit: function(path) {
      switchToNodeEditor(path);
      structureToNodeGraph({ nodes: [{ type: "trigger", content: openFiles[path].content }] });
      selectedNodeId = nodeGraph.nodes[0].id;
    },
    editNodeLabel: applyInspectorLabel
  };\n})();`), context);
  context.window.testEditor.init();
  return {
    elements, requests, cm,
    closeRequests: () => closeRequests,
    close: async () => { elements["editor-close-session"].dispatch("click"); await flush(); },
    checkSession: async () => { await context.window.testEditor.checkSessionStatus(); await flush(); },
    open: async (path) => { context.window.testEditor.openFile(path); await flush(); },
    edit: (content) => cm.edit(content),
    apply: async () => { elements["editor-apply-btn"].dispatch("click"); await flush(); },
    shortcut: async (metaKey = false) => {
      document.dispatch("keydown", { key: "s", ctrlKey: !metaKey, metaKey, preventDefault() {} });
      await flush();
    },
    confirm: async (yes = true) => {
      elements[yes ? "editor-modal-confirm" : "editor-modal-cancel"].dispatch("click");
      await flush();
    },
    escape: async () => { document.dispatch("keydown", { key: "Escape", preventDefault() {} }); await flush(); },
    startNodeEdit: (path) => context.window.testEditor.startNodeEdit(path),
    editNode: (label) => {
      elements["editor-node-inspector-label"].value = label;
      context.window.testEditor.editNodeLabel();
    },
    finishSave: async () => { assert.ok(pending.length, "a save is waiting"); pending.shift()(); await flush(); },
    modalVisible: () => !elements["editor-modal"].classList.contains("hidden"),
  };
}

test("Apply changes saves edits in a previous file while viewing a clean file", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old" };
  const editor = createEditor(disk);
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.open("B.yml");
  await editor.apply();
  assert.deepEqual(disk, { "A.yml": "a: new", "B.yml": "b: old" });
  const refreshed = createEditor(disk);
  await refreshed.open("A.yml");
  assert.equal(refreshed.cm.getValue(), "a: new");
});

test("Ctrl+S lists all edited files before saving them together", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old", "C.yml": "c: old" };
  const editor = createEditor(disk);
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.open("B.yml");
  editor.edit("b: new");
  await editor.open("C.yml");
  await editor.shortcut();
  assert.equal(editor.requests.length, 0, "nothing is written before confirmation");
  assert.equal(editor.modalVisible(), true);
  assert.deepEqual(editor.elements["editor-modal-files"].children.map((child) => child.textContent), ["A.yml", "B.yml"]);
  await editor.confirm();
  assert.deepEqual(editor.requests, [[{ path: "A.yml", content: "a: new" }, { path: "B.yml", content: "b: new" }]]);
  const refreshed = createEditor(disk);
  await refreshed.open("A.yml");
  assert.equal(refreshed.cm.getValue(), "a: new");
  await refreshed.open("B.yml");
  assert.equal(refreshed.cm.getValue(), "b: new");
});

test("cancelling the multiple-file confirmation retains every edit", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old" };
  const editor = createEditor(disk);
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.open("B.yml");
  editor.edit("b: new");
  await editor.apply();
  await editor.shortcut();
  assert.equal(editor.modalVisible(), true, "a repeated shortcut leaves confirmation intact");
  await editor.confirm(false);
  assert.equal(editor.requests.length, 0);
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(2\)/);
  await editor.open("A.yml");
  assert.equal(editor.cm.getValue(), "a: new");
  assert.equal(disk["A.yml"], "a: old");
  await editor.apply();
  assert.deepEqual(editor.elements["editor-modal-files"].children.map((child) => child.textContent), ["A.yml", "B.yml"]);
  await editor.confirm();
  assert.deepEqual(disk, { "A.yml": "a: new", "B.yml": "b: new" });
});

test("editing during a save remains unsaved after switching files", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old" };
  const editor = createEditor(disk, { delay: true });
  await editor.open("A.yml");
  editor.edit("a: first");
  await editor.apply();
  editor.edit("a: latest");
  await editor.open("B.yml");
  await editor.finishSave();
  assert.equal(disk["A.yml"], "a: first");
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(1\)/, "newer edits still need saving");
  await editor.shortcut(true);
  await editor.finishSave();
  const refreshed = createEditor(disk);
  await refreshed.open("A.yml");
  assert.equal(refreshed.cm.getValue(), "a: latest");
});

test("repeated Ctrl+S cannot start overlapping saves", async () => {
  const editor = createEditor({ "A.yml": "a: old" }, { delay: true });
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.shortcut();
  await editor.shortcut();
  assert.equal(editor.requests.length, 1);
  await editor.finishSave();
});

test("a failed save keeps the file dirty and allows retry", async () => {
  const options = { fail: true };
  const disk = { "A.yml": "a: old" };
  const editor = createEditor(disk, options);
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.apply();
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(1\)/);
  options.fail = false;
  await editor.apply();
  assert.equal(disk["A.yml"], "a: new");
  assert.equal(editor.elements["editor-apply-btn"].disabled, true);
});

test("staged changes stay visibly pending until they are applied in-game", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old" };
  const editor = createEditor(disk, { staged: true });
  await editor.open("A.yml");
  editor.edit("a: queued");
  await editor.open("B.yml");
  editor.edit("b: queued");
  await editor.apply();
  await editor.confirm();
  assert.deepEqual(disk, { "A.yml": "a: old", "B.yml": "b: old" });
  assert.match(editor.elements["editor-save-status"].textContent, /2 awaiting in-game approval/);
  disk["A.yml"] = "a: queued"; // Simulate /sm applyedits on the server.
  disk["B.yml"] = "b: queued";
  await editor.open("A.yml");
  await editor.open("B.yml");
  assert.equal(editor.elements["editor-save-status"].textContent, "");
});

test("a conflict in a previously edited file prevents the entire batch from saving", async () => {
  const disk = { "A.yml": "a: old", "B.yml": "b: old" };
  const editor = createEditor(disk);
  await editor.open("A.yml");
  editor.edit("a: local");
  await editor.open("B.yml");
  editor.edit("b: local");
  disk["A.yml"] = "a: external";
  await editor.apply();
  await editor.confirm();
  assert.equal(editor.requests.length, 0);
  assert.match(editor.elements["editor-toast"].textContent, /A.yml changed outside this editor/);
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(2\)/);
});

test("Escape cancels multiple-file confirmation without discarding edits", async () => {
  const editor = createEditor({ "A.yml": "a: old", "B.yml": "b: old" });
  await editor.open("A.yml");
  editor.edit("a: new");
  await editor.open("B.yml");
  editor.edit("b: new");
  await editor.shortcut();
  await editor.escape();
  assert.equal(editor.modalVisible(), false);
  assert.equal(editor.requests.length, 0);
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(2\)/);
});

test("node edits are included after switching to another file", async () => {
  const disk = { "A.sk": "on load:", "B.yml": "b: old" };
  const editor = createEditor(disk, { delay: true });
  await editor.open("A.sk");
  editor.startNodeEdit("A.sk");
  editor.editNode("on join:");
  await editor.apply();
  editor.editNode("on quit:");
  await editor.open("B.yml");
  await editor.finishSave();
  assert.equal(disk["A.sk"], "on join:");
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(1\)/);
  await editor.shortcut();
  await editor.finishSave();
  assert.equal(disk["A.sk"], "on quit:");
});

test("server branding uses literal text and accepts only PNG data icons", async () => {
  const editor = createEditor({}, { branding: { name: "<b>Server A</b>", icon: "javascript:alert(1)" } });
  await flush();
  assert.equal(editor.elements["editor-server-name"].textContent, "<b>Server A</b>");
  assert.equal(editor.elements["editor-server-icon"].src, "/assets/logo2.svg");
});

test("close session confirms unsaved work and cancel keeps the current edits", async () => {
  const editor = createEditor({ "A.yml": "old" });
  await editor.open("A.yml");
  editor.edit("new");
  await editor.close();
  assert.equal(editor.modalVisible(), true);
  assert.equal(editor.closeRequests(), 0);
  await editor.confirm(false);
  assert.equal(editor.closeRequests(), 0);
  assert.equal(editor.cm.getValue(), "new");
  assert.match(editor.elements["editor-apply-btn"].textContent, /\(1\)/);
  await editor.close();
  await editor.confirm();
  assert.equal(editor.closeRequests(), 1);
  assert.equal(editor.elements["editor-session-closed"].classList.contains("hidden"), false);
  assert.equal(editor.elements["editor-workspace"].classList.contains("hidden"), true);
  await editor.shortcut();
  assert.equal(editor.requests.length, 0, "closed sessions cannot apply edits");
});

test("closure by an in-game command is picked up by session status", async () => {
  const options = {};
  const editor = createEditor({ "A.yml": "old" }, options);
  await editor.open("A.yml");
  options.closed = true;
  await editor.checkSession();
  assert.equal(editor.elements["editor-session-closed"].classList.contains("hidden"), false);
  assert.equal(editor.elements["editor-workspace"].classList.contains("hidden"), true);
});
