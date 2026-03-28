/**
 * ServerManager web editor – file tree, text editor, apply changes.
 * Expects: /editor/<token>?server=host:port
 * API: apiBase + /api/editor/session|files|file|apply
 */
(function () {
  "use strict";

  var token = null;
  var server = null;
  var apiBase = null;
  var trusted = false;
  var isDemo = false;
  var sessionBasePath = "";
  var sessionOpenPath = null;  // when set, session opened a specific file (e.g. /sm loc editor)
  var currentPath = "";
  var openFiles = {};  // relPath -> { content, dirty }
  var modifiedPaths = new Set();
  var nodeEditorActive = false;
  var nodeSkriptPath = null;  // .sk path when in node mode (or "new-script.sk" for create new)
  var modalResolve = null;
  var demoManifest = null;  // { tree: { "": { folders, files }, ... }, content: { "path": "..." } } from /demo/manifest.json (built from demo/plugins/)
  var nodeGraph = { nodes: [], connections: [] };  // nodes: [{ id, type, content, x, y }], connections: [{ fromNode, toNode }]
  var nodeIdCounter = 0;
  var nodeDragState = null;
  var connectionDragState = null;  // { fromNode, fromOutput, pendingLine, endX, endY }
  var selectedNodeId = null;       // when set, sidebar shows INSPECTOR
  var connectorDisconnectMode = null;  // { nodeId, conn: "input"|"output" } when user clicked once to show X; click again to break
  var folderPathSet = {};
  var folderIndexPaths = [""];
  var folderIndexBuildPromise = null;
  var folderJumpMatches = [];
  var folderJumpSelectedIndex = -1;

  var NODE_PRESETS = {
    trigger: ["on load:", "on join:", "on quit:", "on break:", "on place:", "on chat:", "every 1 second:", "command /<text>:"],
    condition: ["if block is grass:", "if player has permission \"\":", "if chance of 50%:", "else:"],
    effect: ["send \"\" to player", "broadcast \"\"", "cancel event", "wait 1 second", "stop"]
  };

  var DEMO_FILES = {
    "": { folders: ["GriefPreventionData", "LuckPerms", "Skript", "WorldEdit"], files: [] },
    "GriefPreventionData": { folders: ["ClaimData", "Logs", "PlayerData"], files: ["_schemaVersion", "bannedWords.txt", "config.yml", "messages.yml"] },
    "GriefPreventionData/ClaimData": { folders: [], files: [] },
    "GriefPreventionData/Logs": { folders: [], files: [] },
    "GriefPreventionData/PlayerData": { folders: [], files: [] },
    "LuckPerms": { folders: [], files: ["config.yml", "data.json"] },
    "Skript": { folders: ["scripts"], files: ["config.yml", "config.sk"] },
    "Skript/scripts": { folders: [], files: ["example.sk", "welcome.sk"] },
    "WorldEdit": { folders: [], files: ["config.yml", "worldedit.txt"] }
  };

  var DEMO_CONTENT = {
    "GriefPreventionData/config.yml": "# Default values are perfect for most servers.\n# See: https://github.com/TechFortress/GriefPrevention/wiki/Setup\n\nGriefPrevention:\n  SeaLevelOverrides:\n    world: -1\n    world_nether: -1\n    world_the_end: -1\n  Claims:\n    Mode:\n      world: Survival\n      world_nether: Survival\n      world_the_end: Disabled\n  # ... more options in the full config",
    "GriefPreventionData/messages.yml": "# GriefPrevention messages\n# Customize in-game messages here.\n\ndeath-ban: \"&cYou have been death banned.\"\nno-build: \"&cYou cannot build here.\"\nno-container: \"&cYou cannot open containers here.\"",
    "LuckPerms/config.yml": "# LuckPerms Configuration\n# https://luckperms.net/wiki/Configuration\n\nserver: \"global\"\ninclude-global: true\ninclude-global-world: true\n",
    "Skript/config.yml": "# Skript config\nscript-options:\n  save-default-configs: true\n  allow-script-errors: false\n",
    "Skript/scripts/example.sk": "on join:\n    send \"Welcome to the server!\" to player\n    # Edit this script in the full editor",
    "WorldEdit/config.yml": "# WorldEdit configuration\nmax-block-change-limit: 32768\nmax-super-pickaxe-size: 5\n"
  };

  var el = function (id) { return document.getElementById(id); };
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.from((root || document).querySelectorAll(sel)); };

  function parseUrl() {
    var path = window.location.pathname.replace(/\/$/, "");
    var match = path.match(/^\/editor\/([a-zA-Z0-9]+)$/);
    if (!match) return false;
    token = match[1];
    if (token === "demo") {
      isDemo = true;
      trusted = true;
      sessionBasePath = "Skript/scripts";
      return true;
    }
    var params = new URLSearchParams(window.location.search);
    server = params.get("server") || "";
    if (server) {
      apiBase = "http://" + server.replace(/^https?:\/\//, "");
    } else {
      apiBase = "";
    }
    return true;
  }

  function loadDemoManifest() {
    return fetch("/demo/manifest.json", { credentials: "omit" })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (data) {
        demoManifest = data && (data.tree || data.content) ? data : null;
        return demoManifest;
      })
      .catch(function () { demoManifest = null; return null; });
  }

  function getDemoList(path) {
    var key = path || "";
    if (demoManifest && demoManifest.tree && demoManifest.tree[key]) {
      var t = demoManifest.tree[key];
      return { folders: t.folders || [], files: t.files || [] };
    }
    var data = DEMO_FILES[key];
    if (!data) return { folders: [], files: [] };
    return { folders: data.folders || [], files: data.files || [] };
  }

  function getDemoFileContent(path) {
    if (demoManifest && demoManifest.content && demoManifest.content[path] !== undefined)
      return demoManifest.content[path];
    return DEMO_CONTENT[path] || "# Demo – no content for " + path + "\n# Add files under demo/plugins/ and run npm run build-demo to refresh.";
  }

  function apiGet(path) {
    var url = apiBase + path + (path.indexOf("?") >= 0 ? "&" : "?") + "token=" + encodeURIComponent(token);
    return fetch(url, { credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      return r;
    });
  }

  function apiPost(path, body) {
    var url = apiBase + path + "?token=" + encodeURIComponent(token);
    return fetch(url, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      return r.json();
    });
  }

  function loadSession() {
    return apiGet("/api/editor/session").then(function (r) { return r.json(); }).then(function (data) {
      if (!data.valid) throw new Error("Invalid or expired session");
      trusted = !!data.trusted;
      sessionBasePath = (data.basePath && String(data.basePath).trim()) || "";
      return data;
    });
  }

  /** True only when session base path is exactly Skript/scripts (so root view is the scripts folder). */
  function isSkriptSession() {
    if (!sessionBasePath) return false;
    var norm = sessionBasePath.replace(/\\/g, "/").trim().toLowerCase();
    return norm === "skript/scripts" || norm.endsWith("/skript/scripts");
  }

  /** True when current folder is Skript or Skript/scripts or under it (so Node editor toggle should show). */
  function isInSkriptDirectory(path) {
    if (!path) return false;
    var norm = path.replace(/\\/g, "/").trim();
    return norm === "Skript" || norm === "Skript/scripts" || norm.indexOf("Skript/scripts/") === 0;
  }

  /** True when we're in the Skript plugin folder but not in its scripts subfolder (e.g. viewing config.sk). Node editor should not open .sk from here; use create-new-script flow instead. */
  function isInSkriptButNotScriptsFolder() {
    return currentPath === "Skript";
  }

  /** True when we're viewing the root of a Skript session (base path is Skript/scripts). Exclude demo so plugins root doesn't show the toggle. */
  function isSkriptSessionRoot() {
    return !isDemo && currentPath === "" && isSkriptSession();
  }

  function shouldShowNodeToggle() {
    if (nodeEditorActive) return true;
    if (!isDemo && isSkriptSession()) return true;
    return isSkriptSessionRoot() || isInSkriptDirectory(currentPath);
  }

  function updateNodeToggleVisibility() {
    var toggle = el("editor-node-toggle");
    if (!toggle) return;
    if (isDemo && currentPath === "") {
      toggle.classList.add("hidden");
      toggle.textContent = "Node editor";
      return;
    }
    if (shouldShowNodeToggle()) {
      toggle.classList.remove("hidden");
      toggle.textContent = nodeEditorActive ? "File editor" : "Node editor";
      toggle.title = nodeEditorActive ? "Switch back to text file editor" : "Switch to node editor for Skript";
    } else {
      toggle.classList.add("hidden");
    }
  }

  function showModal(message, confirmLabel, options) {
    options = options || {};
    var modal = el("editor-modal");
    var msgEl = el("editor-modal-message");
    var confirmBtn = el("editor-modal-confirm");
    var inputEl = el("editor-modal-input");
    if (!modal || !msgEl || !confirmBtn) return Promise.reject(new Error("Modal elements missing"));
    msgEl.textContent = message;
    confirmBtn.textContent = confirmLabel || "OK";
    if (inputEl) {
      if (options.showInput) {
        inputEl.classList.remove("hidden");
        inputEl.value = options.inputValue || "";
        inputEl.placeholder = options.inputPlaceholder || "";
      } else {
        inputEl.classList.add("hidden");
        inputEl.value = "";
      }
    }
    modal.classList.remove("hidden");
    return new Promise(function (resolve) {
      modalResolve = resolve;
    });
  }

  /** Returns a Promise that resolves to the entered filename (without .sk) or null if cancelled. */
  function showNewSkriptModal() {
    return showModal("New script name (without .sk):", "Create", {
      showInput: true,
      inputPlaceholder: "e.g. welcome"
    }).then(function (result) {
      if (result === false || result === undefined) return null;
      var raw = typeof result === "string" ? result : "";
      var name = raw.trim().replace(/\.sk$/i, "");
      if (!name) return null;
      name = name.replace(/[^a-zA-Z0-9_\-\s]/g, "-").replace(/\s+/g, "-");
      return name || null;
    });
  }

  function hideModal() {
    var modal = el("editor-modal");
    if (modal) modal.classList.add("hidden");
    modalResolve = null;
  }

  function switchToNodeEditor(skriptPath) {
    nodeEditorActive = true;
    nodeSkriptPath = skriptPath;
    var pane = document.getElementById("editor-pane");
    var nodePane = document.getElementById("editor-node-pane");
    var nodePathEl = document.getElementById("editor-node-path");
    if (pane) {
      pane.classList.add("hidden");
      pane.setAttribute("aria-hidden", "true");
    }
    if (nodePane) {
      nodePane.classList.remove("hidden");
      nodePane.removeAttribute("aria-hidden");
      if (nodePathEl) nodePathEl.textContent = skriptPath || "New Skript (unsaved)";
    }
    updateNodeToggleVisibility();
    updateApplyButton();
    initNodeCanvas();
  }

  function switchToFileEditor() {
    nodeEditorActive = false;
    nodeSkriptPath = null;
    var pane = document.getElementById("editor-pane");
    var nodePane = document.getElementById("editor-node-pane");
    if (nodePane) {
      nodePane.classList.add("hidden");
      nodePane.setAttribute("aria-hidden", "true");
    }
    if (pane) {
      pane.classList.remove("hidden");
      pane.removeAttribute("aria-hidden");
      var path = getCurrentOpenFilePath();
      if (path && openFiles[path]) showEditorContent(path, openFiles[path].content);
    }
    updateNodeToggleVisibility();
    updateApplyButton();
  }

  function getCurrentOpenFilePath() {
    var pathEl = el("editor-path");
    if (!pathEl || !pathEl.textContent) return null;
    return pathEl.textContent.trim() || null;
  }

  function loadFiles(path) {
    if (isDemo) return Promise.resolve(getDemoList(path));
    var q = "path=" + encodeURIComponent(path || "");
    return apiGet("/api/editor/files?" + q).then(function (r) { return r.json(); });
  }

  function loadFile(path) {
    if (isDemo) return Promise.resolve(getDemoFileContent(path));
    var q = "path=" + encodeURIComponent(path);
    return apiGet("/api/editor/file?" + q).then(function (r) { return r.text(); });
  }

  function applyEdits(edits) {
    return apiPost("/api/editor/apply", { edits: edits });
  }

  function normalizeFolderPath(path) {
    return String(path || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  }

  function rememberFolderPath(path) {
    var normalized = normalizeFolderPath(path);
    if (folderPathSet[normalized]) return false;
    folderPathSet[normalized] = true;
    folderIndexPaths.push(normalized);
    folderIndexPaths.sort(function (a, b) {
      if (a === "") return -1;
      if (b === "") return 1;
      return a.localeCompare(b);
    });
    return true;
  }

  function rememberFolderChildren(basePath, folders) {
    var parent = normalizeFolderPath(basePath);
    (folders || []).forEach(function (name) {
      rememberFolderPath(parent ? parent + "/" + name : name);
    });
  }

  function folderPathScore(path, query) {
    var normalizedPath = normalizeFolderPath(path).toLowerCase();
    var normalizedQuery = normalizeFolderPath(query).toLowerCase();
    if (!normalizedQuery) return normalizedPath ? 700 + normalizedPath.split("/").length : 0;
    var baseName = normalizedPath.split("/").pop() || "";
    if (normalizedPath === normalizedQuery) return 0;
    if (baseName === normalizedQuery) return normalizedPath.indexOf("/") === -1 ? 1 : 2;
    if (normalizedPath.indexOf(normalizedQuery + "/") === 0) return 3 + normalizedPath.split("/").length;
    if (baseName.indexOf(normalizedQuery) === 0) return 40 + normalizedPath.split("/").length;
    if (normalizedPath.indexOf("/" + normalizedQuery + "/") >= 0) return 80 + normalizedPath.split("/").length;
    if (normalizedPath.indexOf(normalizedQuery) >= 0) return 120 + normalizedPath.indexOf(normalizedQuery);
    return 9999;
  }

  function getFolderJumpMatches(query) {
    var normalizedQuery = normalizeFolderPath(query);
    var results = folderIndexPaths
      .filter(function (path) {
        if (!path) return !normalizedQuery;
        if (!normalizedQuery) return path.split("/").length <= 2;
        return folderPathScore(path, normalizedQuery) < 9999;
      })
      .sort(function (a, b) {
        var scoreDiff = folderPathScore(a, normalizedQuery) - folderPathScore(b, normalizedQuery);
        if (scoreDiff !== 0) return scoreDiff;
        var depthDiff = a.split("/").length - b.split("/").length;
        if (depthDiff !== 0) return depthDiff;
        return a.localeCompare(b);
      });
    return results.slice(0, 10);
  }

  function hideFolderJumpResults() {
    var resultsEl = el("editor-folder-jump-results");
    var input = el("editor-folder-jump-input");
    folderJumpMatches = [];
    folderJumpSelectedIndex = -1;
    if (resultsEl) {
      resultsEl.classList.add("hidden");
      resultsEl.innerHTML = "";
    }
    if (input) input.setAttribute("aria-expanded", "false");
  }

  function selectFolderJumpResult(index) {
    var resultsEl = el("editor-folder-jump-results");
    if (!resultsEl || !folderJumpMatches.length) return;
    if (index < 0) index = folderJumpMatches.length - 1;
    if (index >= folderJumpMatches.length) index = 0;
    folderJumpSelectedIndex = index;
    $$(".editor-folder-jump-option", resultsEl).forEach(function (row, rowIndex) {
      if (rowIndex === index) row.classList.add("active");
      else row.classList.remove("active");
    });
  }

  function goToFolderFromJump(path) {
    var normalized = normalizeFolderPath(path);
    var input = el("editor-folder-jump-input");
    navigateTo(normalized);
    if (input) input.value = "";
    hideFolderJumpResults();
  }

  function renderFolderJumpResults(query) {
    var input = el("editor-folder-jump-input");
    var resultsEl = el("editor-folder-jump-results");
    if (!input || !resultsEl) return;
    folderJumpMatches = getFolderJumpMatches(query);
    folderJumpSelectedIndex = folderJumpMatches.length ? 0 : -1;
    if (!folderJumpMatches.length) {
      resultsEl.innerHTML = "<div class=\"editor-folder-jump-empty\">No matching folders</div>";
      resultsEl.classList.remove("hidden");
      input.setAttribute("aria-expanded", "true");
      return;
    }
    resultsEl.innerHTML = "";
    folderJumpMatches.forEach(function (path, index) {
      var row = document.createElement("div");
      row.className = "editor-folder-jump-option" + (index === 0 ? " active" : "");
      row.setAttribute("role", "option");
      row.dataset.path = path;
      row.innerHTML =
        "<span class=\"editor-folder-jump-option-primary\">" +
          "<span class=\"editor-folder-jump-option-icon\">📁</span>" +
          "<span class=\"editor-folder-jump-option-path\">" + escapeHtml(path || getBreadcrumbRootLabel()) + "</span>" +
        "</span>" +
        "<span class=\"editor-folder-jump-option-kind\">" + (path.indexOf("/") === -1 ? "Top" : "Folder") + "</span>";
      row.addEventListener("mousedown", function (e) {
        e.preventDefault();
        goToFolderFromJump(path);
      });
      resultsEl.appendChild(row);
    });
    resultsEl.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  }

  function updateFolderJumpResults() {
    var input = el("editor-folder-jump-input");
    if (!input) return;
    renderFolderJumpResults(input.value || "");
  }

  function buildFolderIndex() {
    if (folderIndexBuildPromise) return folderIndexBuildPromise;
    folderPathSet = {};
    folderIndexPaths = [];
    rememberFolderPath("");
    folderIndexBuildPromise = new Promise(function (resolve) {
      var queue = [""];
      function step() {
        if (!queue.length) {
          folderIndexBuildPromise = null;
          if (document.activeElement === el("editor-folder-jump-input")) updateFolderJumpResults();
          resolve(folderIndexPaths.slice());
          return;
        }
        var basePath = queue.shift();
        loadFiles(basePath).then(function (data) {
          var folders = data && data.folders ? data.folders : [];
          rememberFolderChildren(basePath, folders);
          folders.forEach(function (name) {
            var child = normalizeFolderPath(basePath ? basePath + "/" + name : name);
            if (child && folderPathSet[child]) queue.push(child);
          });
        }).catch(function () {
          // Ignore indexing failures for individual folders; UI navigation still works.
        }).finally(function () {
          window.setTimeout(step, 0);
        });
      }
      step();
    });
    return folderIndexBuildPromise;
  }

  function initFolderJump() {
    var input = el("editor-folder-jump-input");
    var resultsEl = el("editor-folder-jump-results");
    if (!input || !resultsEl || input.dataset.bound === "1") return;
    input.dataset.bound = "1";
    input.addEventListener("focus", function () {
      updateFolderJumpResults();
    });
    input.addEventListener("input", function () {
      updateFolderJumpResults();
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (resultsEl.classList.contains("hidden")) updateFolderJumpResults();
        else selectFolderJumpResult(folderJumpSelectedIndex + 1);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (resultsEl.classList.contains("hidden")) updateFolderJumpResults();
        else selectFolderJumpResult(folderJumpSelectedIndex - 1);
        return;
      }
      if (e.key === "Enter") {
        var target = folderJumpMatches[folderJumpSelectedIndex] || normalizeFolderPath(input.value);
        if (target || target === "") {
          e.preventDefault();
          goToFolderFromJump(target);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hideFolderJumpResults();
        input.blur();
      }
    });
    document.addEventListener("click", function (e) {
      if (!resultsEl.classList.contains("hidden") && !input.parentNode.contains(e.target)) hideFolderJumpResults();
    });
  }

  function renderFileTree(path, container) {
    container.innerHTML = "<span class=\"file-tree-loading\">Loading…</span>";
    loadFiles(path).then(function (data) {
      container.innerHTML = "";
      var folders = data.folders || [];
      var files = data.files || [];
      rememberFolderChildren(path, folders);
      if (document.activeElement === el("editor-folder-jump-input")) updateFolderJumpResults();
      folders.forEach(function (name) {
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-folder";
        row.dataset.path = (path ? path + "/" : "") + name;
        row.innerHTML = "<span class=\"file-tree-icon\">📁</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        row.addEventListener("click", function () {
          navigateTo((path ? path + "/" : "") + name);
        });
        container.appendChild(row);
      });
      files.forEach(function (name) {
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-file";
        var relPath = (path ? path + "/" : "") + name;
        row.dataset.path = relPath;
        row.innerHTML = "<span class=\"file-tree-icon\">📄</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        row.addEventListener("click", function () { openFile(relPath); });
        row.addEventListener("contextmenu", function (e) {
          e.preventDefault();
          showContextMenu(e, relPath, false);
        });
        container.appendChild(row);
      });
      if (folders.length === 0 && files.length === 0) {
        var empty = document.createElement("div");
        empty.className = "file-tree-empty";
        empty.textContent = "Empty folder";
        container.appendChild(empty);
      }
    }).catch(function (err) {
      container.innerHTML = "<span class=\"file-tree-error\">Error: " + escapeHtml(err.message) + "</span>";
    });
  }

  function escapeHtml(s) {
    var div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  /** Only plugins/Skript and its contents are allowed for deep link. Returns path or "". */
  function getPathFromHash() {
    var h = (window.location.hash || "").replace(/^#/, "").trim().replace(/\/+$/, "");
    if (!h) return "";
    if (isDemo) {
      if (h !== "plugins/Skript" && h.indexOf("plugins/Skript/") !== 0) return "";
      var path = h === "plugins/Skript" ? "Skript" : h.slice("plugins/".length);
      return path.replace(/\/+$/, "");
    }
    if (sessionBasePath && sessionBasePath.trim() && isSkriptSession()) {
      var base = sessionBasePath.replace(/\\/g, "/").trim();
      if (h !== "plugins/" + base && h.indexOf("plugins/" + base + "/") !== 0) return "";
      if (h === "plugins/" + base) return "";
      if (h.indexOf("plugins/" + base + "/") === 0) return h.slice(("plugins/" + base + "/").length).replace(/\/+$/, "");
    }
    return "";
  }

  /** Only update hash when we're in plugins/Skript (or under it). */
  function setHashFromPath(path) {
    var newHash = "";
    if (isDemo) {
      if (path === "Skript" || (path && path.indexOf("Skript/") === 0)) newHash = "plugins/" + path;
    } else if (sessionBasePath && sessionBasePath.trim() && isSkriptSession()) {
      var base = sessionBasePath.replace(/\\/g, "/").trim();
      newHash = path ? "plugins/" + base + "/" + path : "plugins/" + base;
    }
    var currentHash = (window.location.hash || "").replace(/^#/, "").trim();
    if (newHash && currentHash !== newHash) {
      try { window.history.replaceState(null, "", (window.location.pathname + window.location.search) + "#" + newHash); } catch (e) {
        window.location.hash = newHash;
      }
    }
  }

  function getBreadcrumbRootLabel() {
    if (isDemo) return "plugins";
    if (sessionBasePath && sessionBasePath.trim()) {
      return sessionBasePath.replace(/\\/g, "/").trim().split("/").join(" / ");
    }
    return "plugins";
  }

  function navigateTo(path) {
    currentPath = path;
    var breadcrumb = el("editor-breadcrumb");
    if (breadcrumb) {
      var parts = path ? path.split("/") : [];
      var rootLabel = escapeHtml(getBreadcrumbRootLabel());
      breadcrumb.innerHTML = "<span class=\"breadcrumb-item\" data-path=\"\">" + rootLabel + "</span>";
      parts.forEach(function (p, i) {
        var sub = parts.slice(0, i + 1).join("/");
        breadcrumb.innerHTML += " <span class=\"breadcrumb-sep\">/</span> <span class=\"breadcrumb-item\" data-path=\"" + escapeHtml(sub) + "\">" + escapeHtml(p) + "</span>";
      });
      $$(".breadcrumb-item", breadcrumb).forEach(function (span) {
        span.addEventListener("click", function () {
          navigateTo(span.dataset.path || "");
        });
      });
    }
    renderFileTree(path, el("file-tree-list"));
    updateNodeToggleVisibility();
    setHashFromPath(path);
  }

  function openFile(relPath) {
    if (openFiles[relPath]) {
            showEditorContent(relPath, openFiles[relPath].content);
      el("editor-path").textContent = relPath;
      el("editor-pane").classList.remove("hidden");
      el("editor-workspace").classList.remove("hidden");
      return;
    }
    el("editor-path").textContent = relPath;
    el("editor-content").value = "Loading…";
    el("editor-pane").classList.remove("hidden");
    el("editor-workspace").classList.remove("hidden");
    loadFile(relPath).then(function (content) {
      openFiles[relPath] = { content: content, dirty: false };
      showEditorContent(relPath, content);
    }).catch(function (err) {
      el("editor-content").value = "# Error loading file\n" + err.message;
    });
  }

  // Simple YAML syntax highlighter - VSCode inspired colors
  function highlightYaml(text) {
    var lines = text.split("\n");
    var highlighted = "";
    lines.forEach(function (line) {
      var trimmed = line.trim();
      // Comment (green)
      if (trimmed.startsWith("#")) {
        highlighted += '<span class="yaml-comment">' + escapeHtml(line) + "</span>\n";
        return;
      }
      // Key: value
      var match = line.match(/^(\s*)([^:#\n]+)(:\s*)(.*)$/);
      if (match) {
        var indent = match[1];
        var key = match[2];
        var colon = match[3];
        var value = match[4];
        highlighted += indent + '<span class="yaml-key">' + escapeHtml(key) + '</span>' + 
                      '<span class="yaml-colon">' + escapeHtml(colon) + '</span>' +
                      '<span class="yaml-value">' + escapeHtml(value) + '</span>\n';
        return;
      }
      // Just a line
      highlighted += escapeHtml(line) + "\n";
    });
    return highlighted;
  }

  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function highlightContent(text, path) {
    var ta = el("editor-content");
    if (!ta) return;
    var ext = path.split(".").pop().toLowerCase();
    if (ext === "yml" || ext === "yaml") {
      // Apply custom YAML highlighting directly to textarea
      ta.value = highlightYamlInTextarea(text);
    } else {
      ta.value = text;
    }
  }

  // Custom YAML highlighter that works in textarea
  function highlightYamlInTextarea(text) {
    // This is a simplified approach - we'll use CSS to style the content
    // For now, just return the text as-is since we can't style inside textarea directly
    return text;
  }

  function showEditorContent(relPath, content) {
    var ta = el("editor-content");
    ta.value = content;
    ta.dataset.path = relPath;
    
    // Initialize CodeMirror if not already done
    if (!ta.CodeMirror) {
      var editor = CodeMirror.fromTextArea(ta, {
        mode: 'yaml',
        theme: 'material-darker',
        lineNumbers: true,
        lineWrapping: true,
        indentUnit: 2,
        indentWithTabs: false,
        matchBrackets: true,
        autoCloseBrackets: true,
        gutters: ["CodeMirror-linenumbers"]
      });
      
      editor.on('change', function() {
        if (!openFiles[relPath]) return;
        openFiles[relPath].dirty = true;
        openFiles[relPath].content = editor.getValue();
        modifiedPaths.add(relPath);
        updateApplyButton();
      });
    } else {
      // Update existing CodeMirror instance
      var editor = ta.CodeMirror;
      editor.setValue(content);
    }
    
    updateApplyButton();
  }

  function updateApplyButton() {
    var btn = el("editor-apply-btn");
    var count = modifiedPaths.size;
    if (btn) {
      btn.disabled = count === 0;
      btn.textContent = count > 0 ? "Apply changes (" + count + ")" : "Apply changes";
    }
  }

  function showContextMenu(e, path, isFolder) {
    var menu = el("editor-context-menu");
    if (!menu) return;
    menu.classList.remove("hidden");
    menu.style.left = e.pageX + "px";
    menu.style.top = e.pageY + "px";
    menu.dataset.path = path;
    menu.dataset.folder = isFolder ? "1" : "0";
  }

  function hideContextMenu() {
    var menu = el("editor-context-menu");
    if (menu) menu.classList.add("hidden");
  }

  function nodeGraphToSkriptText() {
    var lines = [];
    function getChildren(nodeId) {
      return nodeGraph.connections.filter(function (c) { return c.fromNode === nodeId; }).map(function (c) { return c.toNode; });
    }
    function visit(nodeId, indent) {
      var node = nodeGraph.nodes.find(function (n) { return n.id === nodeId; });
      if (!node) return;
      lines.push("\t".repeat(indent) + (node.content || ""));
      var hasCommandOpts = node.commandDescription != null || node.commandUsage != null || node.commandPermission != null || node.commandExecutableBy != null;
      if (node.commandDescription != null) lines.push("\t".repeat(indent + 1) + "description: " + node.commandDescription);
      if (node.commandUsage != null) lines.push("\t".repeat(indent + 1) + "usage: " + node.commandUsage);
      if (node.commandPermission != null) lines.push("\t".repeat(indent + 1) + "permission: " + node.commandPermission);
      if (node.commandExecutableBy != null) lines.push("\t".repeat(indent + 1) + "executable by: " + node.commandExecutableBy);
      var children = getChildren(nodeId);
      if (hasCommandOpts) lines.push("\t".repeat(indent + 1) + "trigger:");
      var childIndent = hasCommandOpts ? indent + 2 : indent + 1;
      children.forEach(function (childId) { visit(childId, childIndent); });
    }
    var roots = nodeGraph.nodes.filter(function (n) { return n.type === "trigger"; });
    if (roots.length === 0) roots = nodeGraph.nodes.filter(function (n) { return !nodeGraph.connections.some(function (c) { return c.toNode === n.id; }); });
    roots.forEach(function (r) { visit(r.id, 0); });
    return lines.join("\n");
  }

  function doApply() {
    var edits = [];
    modifiedPaths.forEach(function (path) {
      var state = openFiles[path];
      if (state && state.dirty) edits.push({ path: path, content: state.content });
    });
    if (nodeEditorActive && nodeSkriptPath && modifiedPaths.has(nodeSkriptPath)) {
      var generated = nodeGraphToSkriptText();
      if (!openFiles[nodeSkriptPath]) openFiles[nodeSkriptPath] = { content: "", dirty: false };
      openFiles[nodeSkriptPath].content = generated;
      var idx = edits.findIndex(function (e) { return e.path === nodeSkriptPath; });
      if (idx >= 0) edits[idx].content = generated;
      else edits.push({ path: nodeSkriptPath, content: generated });
    }
    if (edits.length === 0) return;
    if (isDemo) {
      edits.forEach(function (e) {
        openFiles[e.path] = { content: e.content, dirty: false };
        modifiedPaths.delete(e.path);
      });
      updateApplyButton();
      var currentOpen = getCurrentOpenFilePath();
      if (currentOpen && edits.some(function (e) { return e.path === currentOpen; })) {
        var state = openFiles[currentOpen];
        if (state) showEditorContent(currentOpen, state.content);
      }
      showToast("Changes applied (demo – not saved to server).");
      return;
    }
    var btn = el("editor-apply-btn");
    if (btn) btn.disabled = true;
    applyEdits(edits).then(function (res) {
      if (res.success) {
        edits.forEach(function (e) {
          var s = openFiles[e.path];
          if (s) s.dirty = false;
          modifiedPaths.delete(e.path);
        });
        updateApplyButton();
        var currentOpen = getCurrentOpenFilePath();
        if (currentOpen && edits.some(function (e) { return e.path === currentOpen; })) {
          var state = openFiles[currentOpen];
          if (state) showEditorContent(currentOpen, state.content);
        }
        showToast(trusted ? "Changes applied." : "Edits queued. Run /sm applyedits in-game to apply (or /sm trusteditor to auto-apply).");
      } else {
        showToast("Error: " + (res.message || "Unknown"));
      }
    }).catch(function (err) {
      showToast("Error: " + err.message);
    }).finally(function () {
      if (btn) btn.disabled = false;
    });
  }

  function showToast(msg) {
    var toast = el("editor-toast");
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(toast._tid);
    toast._tid = setTimeout(function () { toast.classList.add("hidden"); }, 5000);
  }

  function onNodeToggleClick() {
    if (nodeEditorActive) {
      switchToFileEditor();
      return;
    }
    if (!shouldShowNodeToggle()) {
      showToast("To use the node editor, open the Skript scripts folder. Use the link from /sm skript editor in-game, or navigate to Skript > scripts in the file tree.");
      return;
    }
    var currentPath_open = getCurrentOpenFilePath();
    var isSk = currentPath_open && currentPath_open.toLowerCase().endsWith(".sk");
    if (isSk && isInSkriptButNotScriptsFolder()) {
      showNewSkriptModal().then(function (filenameNoExt) {
        if (!filenameNoExt) return;
        var newPath = "Skript/scripts/" + filenameNoExt + ".sk";
        var defaultContent = "# " + filenameNoExt + "\n# Built with node editor\n\non load:\n    \n";
        openFiles[newPath] = { content: defaultContent, dirty: true };
        modifiedPaths.add(newPath);
        switchToNodeEditor(newPath);
        updateApplyButton();
      });
      return;
    }
    if (isSk) {
      switchToNodeEditor(currentPath_open);
      loadSkriptStructureForNodeEditor(currentPath_open);
      return;
    }
    showNewSkriptModal().then(function (filenameNoExt) {
      if (!filenameNoExt) return;
      var newPath = filenameNoExt + ".sk";
      var defaultContent = "# " + filenameNoExt + "\n# Built with node editor\n\non load:\n    \n";
      openFiles[newPath] = { content: defaultContent, dirty: true };
      modifiedPaths.add(newPath);
      switchToNodeEditor(newPath);
      updateApplyButton();
    });
  }

  function nextNodeId() { return "n" + (++nodeIdCounter); }

  function addNode(type, content, x, y, commandMeta) {
    var node = { id: nextNodeId(), type: type, content: content || type + " ...", x: x, y: y };
    if (commandMeta) {
      if (commandMeta.commandDescription != null) node.commandDescription = commandMeta.commandDescription;
      if (commandMeta.commandUsage != null) node.commandUsage = commandMeta.commandUsage;
      if (commandMeta.commandPermission != null) node.commandPermission = commandMeta.commandPermission;
      if (commandMeta.commandExecutableBy != null) node.commandExecutableBy = commandMeta.commandExecutableBy;
    }
    nodeGraph.nodes.push(node);
    return node;
  }

  function addConnection(fromNodeId, toNodeId) {
    var toNode = nodeGraph.nodes.find(function (n) { return n.id === toNodeId; });
    if (!toNode || toNode.type === "trigger") return false;
    if (nodeGraph.connections.some(function (c) { return c.fromNode === fromNodeId && c.toNode === toNodeId; })) return false;
    nodeGraph.connections.push({ fromNode: fromNodeId, toNode: toNodeId });
    return true;
  }

  function removeConnection(fromNodeId, toNodeId) {
    nodeGraph.connections = nodeGraph.connections.filter(function (c) { return !(c.fromNode === fromNodeId && c.toNode === toNodeId); });
  }

  function getConnectionsForConnector(nodeId, connType) {
    if (connType === "output") return nodeGraph.connections.filter(function (c) { return c.fromNode === nodeId; });
    return nodeGraph.connections.filter(function (c) { return c.toNode === nodeId; });
  }

  function showLibrary() {
    var lib = el("editor-node-library");
    var insp = el("editor-node-inspector");
    if (lib) lib.classList.remove("hidden");
    if (insp) insp.classList.add("hidden");
  }

  function showInspector() {
    var lib = el("editor-node-library");
    var insp = el("editor-node-inspector");
    if (lib) lib.classList.add("hidden");
    if (insp) insp.classList.remove("hidden");
  }

  function updateInspectorFromNode(nodeId) {
    var node = nodeGraph.nodes.find(function (n) { return n.id === nodeId; });
    var pill = el("editor-node-inspector-type-pill");
    var presetSel = el("editor-node-inspector-preset");
    var labelTa = el("editor-node-inspector-label");
    if (!pill || !presetSel || !labelTa) return;
    if (!node) { pill.textContent = ""; presetSel.innerHTML = ""; labelTa.value = ""; return; }
    pill.textContent = node.type;
    pill.className = "editor-node-type-pill editor-node-type-" + node.type;
    var presets = NODE_PRESETS[node.type] || [];
    presetSel.innerHTML = "<option value=\"\">— Custom —</option>" + presets.map(function (p) { return "<option value=\"" + escapeHtml(p) + "\">" + escapeHtml(p) + "</option>"; }).join("");
    if (presets.indexOf(node.content || "") >= 0) presetSel.value = node.content;
    else presetSel.selectedIndex = 0;
    labelTa.value = node.content || "";
  }

  function applyInspectorLabel() {
    if (!selectedNodeId) return;
    var labelTa = el("editor-node-inspector-label");
    var node = nodeGraph.nodes.find(function (n) { return n.id === selectedNodeId; });
    if (!labelTa || !node) return;
    node.content = labelTa.value.trim() || node.type + " ...";
    renderNodeEditorCanvas();
    if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
  }

  function selectNode(nodeId) {
    selectedNodeId = nodeId;
    showInspector();
    updateInspectorFromNode(nodeId);
    renderNodeEditorCanvas();
  }

  function nodeGraphToCanvasCoords(canvas, clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    return { x: clientX - rect.left + canvas.scrollLeft, y: clientY - rect.top + canvas.scrollTop };
  }

  function renderNodeEditorCanvas() {
    var canvas = el("editor-node-canvas");
    if (!canvas) return;
    var inner = el("editor-node-canvas-inner");
    var nodesContainer = el("editor-node-nodes");
    var svg = el("editor-node-connections");
    if (!inner) {
      inner = canvas.querySelector(".editor-node-canvas-inner");
      if (!inner) {
        inner = document.createElement("div");
        inner.id = "editor-node-canvas-inner";
        inner.className = "editor-node-canvas-inner";
        svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.id = "editor-node-connections";
        svg.setAttribute("class", "editor-node-connections");
        svg.setAttribute("aria-hidden", "true");
        nodesContainer = document.createElement("div");
        nodesContainer.id = "editor-node-nodes";
        nodesContainer.className = "editor-node-nodes";
        inner.appendChild(svg);
        inner.appendChild(nodesContainer);
        canvas.appendChild(inner);
      }
    }
    if (!nodesContainer) nodesContainer = inner.querySelector(".editor-node-nodes") || el("editor-node-nodes");
    if (!svg) svg = inner.querySelector(".editor-node-connections") || el("editor-node-connections");
    if (!nodesContainer || !svg) return;
    var minW = 2000, minH = 1500;
    if (nodeGraph.nodes.length > 0) {
      nodeGraph.nodes.forEach(function (n) { minW = Math.max(minW, n.x + 300); minH = Math.max(minH, n.y + 120); });
    }
    inner.style.minWidth = minW + "px";
    inner.style.minHeight = minH + "px";
    nodesContainer.style.minWidth = minW + "px";
    nodesContainer.style.minHeight = minH + "px";
    svg.setAttribute("width", minW);
    svg.setAttribute("height", minH);
    svg.style.width = minW + "px";
    svg.style.height = minH + "px";
    nodesContainer.innerHTML = "";
    if (nodeGraph.nodes.length === 0) {
      var placeholder = document.createElement("div");
      placeholder.className = "editor-node-canvas-placeholder";
      placeholder.textContent = "Drag Trigger, Condition, or Effect here — or open a .sk file to load its structure.";
      nodesContainer.appendChild(placeholder);
    }
    nodeGraph.nodes.forEach(function (node) {
      var box = document.createElement("div");
      box.className = "editor-node-box";
      box.dataset.nodeId = node.id;
      box.dataset.type = node.type;
      box.style.left = node.x + "px";
      box.style.top = node.y + "px";
      var body = "<div class=\"editor-node-box-header\"><span class=\"editor-node-box-type\">" + escapeHtml(node.type) + "</span></div>" +
        "<div class=\"editor-node-box-body\">" + escapeHtml((node.content || "").slice(0, 60)) + ((node.content || "").length > 60 ? "…" : "") + "</div>";
      var hasCommandOpts = node.commandDescription || node.commandUsage || node.commandPermission || node.commandExecutableBy;
      if (hasCommandOpts) {
        body += "<details class=\"editor-node-command-opts\"><summary>Command options</summary><div class=\"editor-node-command-opts-inner\">";
        if (node.commandDescription) body += "<div class=\"editor-node-opt\"><span class=\"editor-node-opt-label\">Description</span><span class=\"editor-node-opt-value\">" + escapeHtml(node.commandDescription) + "</span></div>";
        if (node.commandUsage) body += "<div class=\"editor-node-opt\"><span class=\"editor-node-opt-label\">Usage</span><span class=\"editor-node-opt-value\">" + escapeHtml(node.commandUsage) + "</span></div>";
        if (node.commandPermission) body += "<div class=\"editor-node-opt\"><span class=\"editor-node-opt-label\">Permission</span><span class=\"editor-node-opt-value\">" + escapeHtml(node.commandPermission) + "</span></div>";
        if (node.commandExecutableBy) body += "<div class=\"editor-node-opt\"><span class=\"editor-node-opt-label\">Executable by</span><span class=\"editor-node-opt-value\">" + escapeHtml(node.commandExecutableBy) + "</span></div>";
        body += "</div></details>";
      }
      body += (node.type !== "trigger" ? "<span class=\"editor-node-conn input\" data-conn=\"input\" data-node-id=\"" + escapeHtml(node.id) + "\" title=\"Drop connection here; click to disconnect\"></span>" : "") +
        "<span class=\"editor-node-conn output\" data-conn=\"output\" data-node-id=\"" + escapeHtml(node.id) + "\" title=\"Drag to connect; click to disconnect\"></span>" +
        "<button type=\"button\" class=\"editor-node-box-cog\" data-node-id=\"" + escapeHtml(node.id) + "\" title=\"Inspector\">⚙</button>";
      box.innerHTML = body;
      if (selectedNodeId === node.id) box.classList.add("selected");
      var isDisconnect = connectorDisconnectMode && connectorDisconnectMode.nodeId === node.id;
      box.querySelectorAll(".editor-node-conn").forEach(function (c) {
        if (isDisconnect && connectorDisconnectMode.conn === c.dataset.conn) c.classList.add("disconnect-mode");
      });
      nodesContainer.appendChild(box);
    });
    svg.innerHTML = "";
    var rect = canvas.getBoundingClientRect();
    nodeGraph.connections.forEach(function (conn) {
      var fromBox = nodesContainer.querySelector(".editor-node-box[data-node-id=\"" + conn.fromNode + "\"]");
      var toBox = nodesContainer.querySelector(".editor-node-box[data-node-id=\"" + conn.toNode + "\"]");
      var outConn = fromBox && fromBox.querySelector(".editor-node-conn.output");
      var inConn = toBox && toBox.querySelector(".editor-node-conn.input");
      if (!outConn || !inConn) return;
      var r1 = outConn.getBoundingClientRect();
      var r2 = inConn.getBoundingClientRect();
      var c1 = nodeGraphToCanvasCoords(canvas, r1.left + r1.width / 2, r1.top + r1.height / 2);
      var c2 = nodeGraphToCanvasCoords(canvas, r2.left + r2.width / 2, r2.top + r2.height / 2);
      var line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", c1.x);
      line.setAttribute("y1", c1.y);
      line.setAttribute("x2", c2.x);
      line.setAttribute("y2", c2.y);
      svg.appendChild(line);
    });
    if (connectionDragState && connectionDragState.pendingLine) {
      var pl = connectionDragState.pendingLine;
      var fromBox = nodesContainer.querySelector(".editor-node-box[data-node-id=\"" + connectionDragState.fromNode + "\"]");
      var outConn = fromBox && fromBox.querySelector(".editor-node-conn.output");
      if (outConn) {
        var r1 = outConn.getBoundingClientRect();
        var c1 = nodeGraphToCanvasCoords(canvas, r1.left + r1.width / 2, r1.top + r1.height / 2);
        pl.setAttribute("x1", c1.x);
        pl.setAttribute("y1", c1.y);
        pl.setAttribute("x2", connectionDragState.endX);
        pl.setAttribute("y2", connectionDragState.endY);
        svg.appendChild(pl);
      }
    }
    attachNodeCanvasEvents();
  }

  function attachNodeCanvasEvents() {
    var canvas = el("editor-node-canvas");
    var nodesContainer = el("editor-node-nodes");
    if (!canvas || !nodesContainer) return;
    $$(".editor-node-palette-btn").forEach(function (btn) {
      btn.ondragstart = function (e) {
        e.dataTransfer.setData("text/plain", JSON.stringify({ type: btn.dataset.type }));
        e.dataTransfer.effectAllowed = "copy";
      };
    });
    canvas.ondragover = function (e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    };
    canvas.ondrop = function (e) {
      e.preventDefault();
      var raw = e.dataTransfer.getData("text/plain");
      if (!raw) return;
      var data = JSON.parse(raw);
      var coords = nodeGraphToCanvasCoords(canvas, e.clientX, e.clientY);
      var content = data.type === "trigger" ? "on load:" : data.type === "condition" ? "if condition:" : "effect";
      addNode(data.type, content, coords.x - 90, coords.y - 30);
      renderNodeEditorCanvas();
      if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
    };
    canvas.onclick = function (e) {
      if (!e.target.closest(".editor-node-box")) {
        selectedNodeId = null;
        connectorDisconnectMode = null;
        showLibrary();
        renderNodeEditorCanvas();
      }
    };
    nodesContainer.querySelectorAll(".editor-node-box").forEach(function (box) {
      box.onmousedown = function (e) {
        if (e.target.classList.contains("editor-node-conn") || e.target.classList.contains("editor-node-box-cog")) return;
        e.preventDefault();
        var nodeId = box.dataset.nodeId;
        var node = nodeGraph.nodes.find(function (n) { return n.id === nodeId; });
        if (!node) return;
        nodeDragState = { nodeId: nodeId, startX: node.x, startY: node.y, mouseStartX: e.clientX, mouseStartY: e.clientY };
      };
      box.onclick = function (e) {
        if (e.target.classList.contains("editor-node-conn")) return;
        e.stopPropagation();
        selectNode(box.dataset.nodeId);
      };
    });
    nodesContainer.querySelectorAll(".editor-node-box-cog").forEach(function (btn) {
      btn.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        selectNode(btn.dataset.nodeId);
      };
    });
    nodesContainer.querySelectorAll(".editor-node-conn.output").forEach(function (conn) {
      conn.onmousedown = function (e) {
        e.preventDefault();
        e.stopPropagation();
        var nodeId = conn.dataset.nodeId;
        if (getConnectionsForConnector(nodeId, "output").length > 0) return;
        var canvas = el("editor-node-canvas");
        var coords = nodeGraphToCanvasCoords(canvas, e.clientX, e.clientY);
        var line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", coords.x);
        line.setAttribute("y1", coords.y);
        line.setAttribute("x2", coords.x);
        line.setAttribute("y2", coords.y);
        line.classList.add("pending");
        el("editor-node-connections").appendChild(line);
        connectionDragState = { fromNode: nodeId, pendingLine: line, endX: coords.x, endY: coords.y };
      };
    });
    nodesContainer.querySelectorAll(".editor-node-conn").forEach(function (conn) {
      conn.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        var nodeId = conn.dataset.nodeId;
        var connType = conn.dataset.conn;
        var conns = getConnectionsForConnector(nodeId, connType);
        if (conns.length === 0) return;
        if (connectorDisconnectMode && connectorDisconnectMode.nodeId === nodeId && connectorDisconnectMode.conn === connType) {
          conns.forEach(function (c) { removeConnection(c.fromNode, c.toNode); });
          connectorDisconnectMode = null;
          renderNodeEditorCanvas();
          if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
        } else {
          connectorDisconnectMode = { nodeId: nodeId, conn: connType };
          renderNodeEditorCanvas();
        }
      };
    });
    nodesContainer.querySelectorAll(".editor-node-conn.input").forEach(function (conn) {
      conn.onmouseup = function (e) {
        e.preventDefault();
        if (!connectionDragState) return;
        var toNodeId = conn.dataset.nodeId;
        if (addConnection(connectionDragState.fromNode, toNodeId)) {
          if (connectionDragState.pendingLine && connectionDragState.pendingLine.parentNode)
            connectionDragState.pendingLine.parentNode.removeChild(connectionDragState.pendingLine);
          renderNodeEditorCanvas();
          if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
        }
        connectionDragState = null;
      };
    });
  }

  function initNodeCanvas() {
    var canvas = el("editor-node-canvas");
    if (!canvas) return;
    if (!selectedNodeId) showLibrary();
    if (!window._nodeCanvasListenersAttached) {
      window._nodeCanvasListenersAttached = true;
      document.addEventListener("mousemove", onNodeCanvasMouseMove);
      document.addEventListener("mouseup", onNodeCanvasMouseUp);
      var clearBtn = el("editor-node-clear-selection");
      if (clearBtn) clearBtn.addEventListener("click", function () {
        selectedNodeId = null;
        connectorDisconnectMode = null;
        showLibrary();
        renderNodeEditorCanvas();
      });
      var labelTa = el("editor-node-inspector-label");
      if (labelTa) labelTa.addEventListener("input", applyInspectorLabel);
      if (labelTa) labelTa.addEventListener("change", applyInspectorLabel);
      var presetSel = el("editor-node-inspector-preset");
      if (presetSel) presetSel.addEventListener("change", function () {
        if (!selectedNodeId) return;
        var node = nodeGraph.nodes.find(function (n) { return n.id === selectedNodeId; });
        if (!node || !presetSel.value) return;
        node.content = presetSel.value;
        labelTa.value = node.content;
        renderNodeEditorCanvas();
        if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
      });
    }
    renderNodeEditorCanvas();
  }

  function onNodeCanvasMouseMove(e) {
    if (nodeDragState) {
      var canvas = el("editor-node-canvas");
      var coords = nodeGraphToCanvasCoords(canvas, e.clientX, e.clientY);
      var dx = coords.x - nodeGraphToCanvasCoords(canvas, nodeDragState.mouseStartX, nodeDragState.mouseStartY).x;
      var dy = coords.y - nodeGraphToCanvasCoords(canvas, nodeDragState.mouseStartX, nodeDragState.mouseStartY).y;
      var node = nodeGraph.nodes.find(function (n) { return n.id === nodeDragState.nodeId; });
      if (node) { node.x = nodeDragState.startX + dx; node.y = nodeDragState.startY + dy; renderNodeEditorCanvas(); }
      return;
    }
    if (connectionDragState && connectionDragState.pendingLine) {
      var canvas = el("editor-node-canvas");
      var coords = nodeGraphToCanvasCoords(canvas, e.clientX, e.clientY);
      connectionDragState.endX = coords.x;
      connectionDragState.endY = coords.y;
      connectionDragState.pendingLine.setAttribute("x2", coords.x);
      connectionDragState.pendingLine.setAttribute("y2", coords.y);
    }
  }

  function onNodeCanvasMouseUp(e) {
    if (nodeDragState) {
      if (nodeSkriptPath) { modifiedPaths.add(nodeSkriptPath); updateApplyButton(); }
      nodeDragState = null;
    }
    if (connectionDragState && !e.target.classList.contains("editor-node-conn")) {
      if (connectionDragState.pendingLine && connectionDragState.pendingLine.parentNode)
        connectionDragState.pendingLine.parentNode.removeChild(connectionDragState.pendingLine);
      connectionDragState = null;
    }
  }

  function parseSkriptToStructureInBrowser(rawText) {
    if (!rawText || typeof rawText !== "string") return { nodes: [] };
    var lines = rawText.split(/\r?\n/);
    var flat = [];
    lines.forEach(function (line, i) {
      if (line.trim() === "" || line.trim().indexOf("#") === 0) return;
      var trimmed = line.trimStart();
      var indentStr = line.slice(0, line.length - trimmed.length);
      var indent = indentStr.split("").reduce(function (acc, ch) { return ch === "\t" ? acc + 1 : ch === " " ? acc + 0.25 : acc; }, 0);
      flat.push({ content: trimmed, indent: Math.round(indent), lineNumber: i + 1 });
    });
    var stack = [{ indent: -1, children: [] }];
    flat.forEach(function (item) {
      while (stack.length > 1 && stack[stack.length - 1].indent >= item.indent) stack.pop();
      var parent = stack[stack.length - 1];
      var type = "effect";
      if (/^on\s/i.test(item.content) || /^command\s/i.test(item.content) || /^every\s/i.test(item.content)) type = "trigger";
      else if (/^if\s/i.test(item.content) || item.content.trim() === "else:") type = "condition";
      var node = { content: item.content, lineNumber: item.lineNumber, indentation: item.indent, type: type, children: [] };
      if (type === "trigger" && /^command\s/i.test(item.content)) {
        node.commandDescription = null;
        node.commandUsage = null;
        node.commandPermission = null;
        node.commandExecutableBy = null;
      }
      parent.children.push(node);
      stack.push({ indent: item.indent, children: node.children, node: node });
    });
    var rootChildren = stack[0].children;
    rootChildren.forEach(function (node) {
      if (node.type === "trigger" && node.children && node.children.length > 0) {
        var triggerKids = [];
        node.children.forEach(function (ch) {
          var c = (ch.content || "").trim();
          if (/^description:/i.test(c)) node.commandDescription = c.replace(/^description:\s*/i, "").trim();
          else if (/^usage:/i.test(c)) node.commandUsage = c.replace(/^usage:\s*/i, "").trim();
          else if (/^permission:/i.test(c)) node.commandPermission = c.replace(/^permission:\s*/i, "").trim();
          else if (/^executable by:/i.test(c)) node.commandExecutableBy = c.replace(/^executable by:\s*/i, "").trim();
          else if (c === "trigger:") triggerKids = ch.children || [];
          else triggerKids.push(ch);
        });
        node.children = triggerKids;
      }
    });
    return { nodes: rootChildren };
  }

  function loadSkriptStructureForNodeEditor(skriptPath) {
    var canvas = el("editor-node-canvas");
    var nodesContainer = el("editor-node-nodes");
    if (!canvas || !nodesContainer) return;
    if (isDemo) {
      nodeGraph = { nodes: [], connections: [] };
      nodeIdCounter = 0;
      var content = (openFiles[skriptPath] && openFiles[skriptPath].content) ? openFiles[skriptPath].content : getDemoFileContent(skriptPath);
      if (typeof content === "string" && content.indexOf("# Demo – no content") === 0 && skriptPath.indexOf("Skript/scripts/") !== 0) {
        var alt = getDemoFileContent("Skript/scripts/" + skriptPath);
        if (typeof alt === "string" && alt.indexOf("# Demo – no content") !== 0) content = alt;
      }
      if (typeof content === "string") {
        var data = parseSkriptToStructureInBrowser(content);
        structureToNodeGraph(data);
      }
      initNodeCanvas();
      return;
    }
    nodeGraph = { nodes: [], connections: [] };
    nodeIdCounter = 0;
    var state = openFiles[skriptPath];
    if (state && typeof state.content === "string") {
      var data = parseSkriptToStructureInBrowser(state.content);
      structureToNodeGraph(data);
      initNodeCanvas();
      return;
    }
    apiGet("/api/editor/file?path=" + encodeURIComponent(skriptPath)).then(function (r) { return r.text(); }).then(function (content) {
      var data = parseSkriptToStructureInBrowser(content);
      structureToNodeGraph(data);
      initNodeCanvas();
    }).catch(function () {
      initNodeCanvas();
    });
  }

  function structureToNodeGraph(data) {
    nodeGraph = { nodes: [], connections: [] };
    nodeIdCounter = 0;
    if (!data.nodes || data.nodes.length === 0) return;
    var step = 80;
    var x = 40;
    var y = 40;
    var flat = [];
    function isComment(content) {
      return typeof content === "string" && content.trim().indexOf("#") === 0;
    }
    function flatten(n) {
      if (isComment(n.content)) {
        if (n.children && n.children.length) n.children.forEach(flatten);
        return;
      }
      var item = { type: n.type || "effect", content: n.content || "", indentation: n.indentation || 0 };
      if (n.commandDescription != null) item.commandDescription = n.commandDescription;
      if (n.commandUsage != null) item.commandUsage = n.commandUsage;
      if (n.commandPermission != null) item.commandPermission = n.commandPermission;
      if (n.commandExecutableBy != null) item.commandExecutableBy = n.commandExecutableBy;
      flat.push(item);
      if (n.children && n.children.length) n.children.forEach(flatten);
    }
    data.nodes.forEach(flatten);
    var prevId = null;
    flat.forEach(function (n) {
      var commandMeta = (n.commandDescription != null || n.commandUsage != null || n.commandPermission != null || n.commandExecutableBy != null) ? n : null;
      var node = addNode(n.type, n.content, x, y, commandMeta);
      if (n.type === "trigger") {
        x += 320;
        y = 40;
        prevId = node.id;
      } else {
        y += step;
        if (prevId) addConnection(prevId, node.id);
        prevId = node.id;
      }
    });
  }

  function renderNodeEditorFromStructure(canvas, data) {
    structureToNodeGraph(data);
    initNodeCanvas();
  }

  function initWorkspace() {
    var sessionBlock = el("editor-session");
    var workspace = el("editor-workspace");
    var trustBanner = el("editor-trust-banner");
    if (!workspace || !sessionBlock) return;

    sessionBlock.classList.add("hidden");
    workspace.classList.remove("hidden");
    if (trustBanner) {
      if (trusted) trustBanner.classList.add("hidden");
      else {
        trustBanner.classList.remove("hidden");
        var cmd = trustBanner.querySelector(".trust-command");
        if (cmd) cmd.textContent = "/sm trusteditor " + token;
      }
    }
    var snapshotNote = el("editor-snapshot-note");
    if (snapshotNote) {
      if (sessionOpenPath) {
        snapshotNote.textContent = "Session is a snapshot. To see changes made outside the editor, get a new link (/sm loc editor or /sm editor).";
        snapshotNote.classList.remove("hidden");
      } else {
        snapshotNote.classList.add("hidden");
      }
    }

    var nodeToggle = el("editor-node-toggle");
    if (nodeToggle) {
      nodeToggle.addEventListener("click", onNodeToggleClick);
      updateNodeToggleVisibility();
    }
    initFolderJump();
    buildFolderIndex();

    var modalCancel = el("editor-modal-cancel");
    var modalConfirm = el("editor-modal-confirm");
    var modalBackdrop = document.querySelector(".editor-modal-backdrop");
    if (modalCancel) modalCancel.addEventListener("click", function () { if (modalResolve) { var r = modalResolve; modalResolve = null; r(false); } hideModal(); });
    if (modalConfirm) modalConfirm.addEventListener("click", function () {
      var inputEl = el("editor-modal-input");
      var value = (inputEl && !inputEl.classList.contains("hidden")) ? inputEl.value : true;
      if (modalResolve) { var r = modalResolve; modalResolve = null; r(value); }
      hideModal();
    });
    if (modalBackdrop) modalBackdrop.addEventListener("click", function () { if (modalResolve) { var r = modalResolve; modalResolve = null; r(false); } hideModal(); });

    var initialPath = getPathFromHash();
    navigateTo(initialPath);
    el("editor-pane").classList.add("hidden");
    document.addEventListener("click", hideContextMenu);
    window.addEventListener("hashchange", function () {
      var p = getPathFromHash();
      if (p !== currentPath) navigateTo(p);
    });
  }

  function init() {
    if (!parseUrl()) return;
    var sessionBlock = el("editor-session");
    var workspace = el("editor-workspace");
    var landing = el("editor-landing");
    if (!sessionBlock && !workspace) return;

    landing && landing.classList.add("hidden");
    if (isDemo) {
      sessionBlock && sessionBlock.classList.add("hidden");
      loadDemoManifest().then(function () {
        initWorkspace();
        var trustBanner = el("editor-trust-banner");
        if (trustBanner) {
          trustBanner.classList.remove("hidden");
          trustBanner.innerHTML = "<span>This is a <strong>demo</strong> – browse example plugin files. Run <code>/sm editor</code> in-game to get a real session and apply changes.</span>";
        }
      });
      return;
    }
    if (sessionBlock) {
      var tokenEl = sessionBlock.querySelector("#session-token, .token-badge");
      if (tokenEl) tokenEl.textContent = token;
    }

    loadSession().then(function (data) {
      sessionOpenPath = data.openPath || null;
      initWorkspace();
      if (data.openPath) openFile(data.openPath);
    }).catch(function (err) {
      if (sessionBlock) {
        sessionBlock.classList.remove("hidden");
        var tokenEl = sessionBlock.querySelector("#session-token, .token-badge");
        if (tokenEl) tokenEl.textContent = token;
        var help = sessionBlock.querySelector(".help-text:not(.hidden)");
        if (help) help.innerHTML = "Session invalid or expired. Run <code>/sm editor</code> in-game to get a new link. <br><small>" + escapeHtml(err.message) + "</small>";
      }
    });

    var applyBtn = el("editor-apply-btn");
    if (applyBtn) applyBtn.addEventListener("click", doApply);
    document.addEventListener("keydown", function (e) {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "G" || e.key === "g")) {
        var folderJumpInput = el("editor-folder-jump-input");
        var visibleWorkspace = el("editor-workspace");
        if (folderJumpInput && visibleWorkspace && !visibleWorkspace.classList.contains("hidden")) {
          e.preventDefault();
          folderJumpInput.focus();
          folderJumpInput.select();
          updateFolderJumpResults();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        var workspace = el("editor-workspace");
        if (workspace && !workspace.classList.contains("hidden")) doApply();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
