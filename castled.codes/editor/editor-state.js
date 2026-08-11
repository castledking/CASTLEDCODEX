(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CastledEditorState = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /** Record a user edit against the file currently displayed by CodeMirror. */
  function recordChange(openFiles, modifiedPaths, path, content, origin) {
    // CodeMirror emits `setValue` while switching documents. That is display
    // synchronization, not a user edit, and must never create a phantom save.
    if (!path || !openFiles[path] || origin === "setValue") return false;
    openFiles[path].dirty = true;
    openFiles[path].content = content;
    modifiedPaths.add(path);
    return true;
  }

  function hasExternalChange(baseline, disk) {
    return baseline === null ? disk.exists : !disk.exists || disk.content !== baseline;
  }

  /** Number of leading characters to remove for one relative outdent step. */
  function outdentWidth(line, indentUnit) {
    if (!line) return 0;
    if (line.charAt(0) === "\t") return 1;
    var spaces = 0;
    var limit = Math.max(1, indentUnit || 2);
    while (spaces < limit && line.charAt(spaces) === " ") spaces++;
    return spaces;
  }

  return {
    recordChange: recordChange,
    hasExternalChange: hasExternalChange,
    outdentWidth: outdentWidth
  };
});
