const assert = require("node:assert/strict");
const test = require("node:test");
const { recordChange, hasExternalChange, outdentWidth } = require("./editor-state.js");

test("edits belong to the currently displayed file, not the first opened file", () => {
  const openFiles = {
    "plugins/A/config.yml": { content: "a: old", dirty: false },
    "plugins/B/config.yml": { content: "b: old", dirty: false },
  };
  const modified = new Set();

  recordChange(openFiles, modified, "plugins/B/config.yml", "b: new", "+input");

  assert.deepEqual(openFiles["plugins/A/config.yml"], { content: "a: old", dirty: false });
  assert.deepEqual(openFiles["plugins/B/config.yml"], { content: "b: new", dirty: true });
  assert.deepEqual([...modified], ["plugins/B/config.yml"]);
});

test("switching files with setValue does not create a phantom edit", () => {
  const openFiles = { "plugins/B/config.yml": { content: "b: old", dirty: false } };
  const modified = new Set();

  const recorded = recordChange(openFiles, modified, "plugins/B/config.yml", "b: old", "setValue");

  assert.equal(recorded, false);
  assert.equal(openFiles["plugins/B/config.yml"].dirty, false);
  assert.equal(modified.size, 0);
});

test("external changes are detected against the content originally loaded", () => {
  assert.equal(hasExternalChange("before", { exists: true, content: "before" }), false);
  assert.equal(hasExternalChange("before", { exists: true, content: "after" }), true);
  assert.equal(hasExternalChange("before", { exists: false, content: null }), true);
  assert.equal(hasExternalChange(null, { exists: true, content: "created elsewhere" }), true);
});

test("relative outdent preserves nested YAML structure", () => {
  const before = [
    "      Item_39:",
    "        Amount: 1",
    "        Buy:",
    "          Price: 0.0",
    "          Commands:",
    "            - '[OPEN_SHOP] shop'",
  ];

  const after = before.map((line) => line.slice(outdentWidth(line, 2)));

  assert.deepEqual(after, [
    "    Item_39:",
    "      Amount: 1",
    "      Buy:",
    "        Price: 0.0",
    "        Commands:",
    "          - '[OPEN_SHOP] shop'",
  ]);
});
