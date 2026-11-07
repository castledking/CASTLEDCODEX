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
  var sessionEnded = false;
  var closingSession = false;
  var sessionStatusTimer = null;
  var sessionStatusPromise = null;
  var serverPendingCount = 0;
  var isDemo = false;
  var sessionBasePath = "";
  var sessionRootPath = "";  // absolute container path of the session's plugins root (e.g. /home/container/plugins)
  var sessionOpenPath = null;  // when set, session opened a specific file (e.g. /sm loc editor)
  var currentPath = "";
  var openFiles = {};  // relPath -> { content, dirty }
  var modifiedPaths = new Set();
  var applyInProgress = false;
  var selectedPaths = new Set();  // relPaths selected via checkboxes in current dir
  var nodeEditorActive = false;
  var nodeSkriptPath = null;  // .sk path when in node mode (or "new-script.sk" for create new)
  var modalResolve = null;
  var modalPreviousFocus = null;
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
  var findState = null;  // { query, caseSensitive, allMatches, currentIndex, markers, currentMarker, term } for the find/replace widget; term is the search term that produced the matches, a RegExp once the whitespace-tolerant pass took over
  var untitledCounter = 0;
  var binaryFiles = false;  // plugin reads/writes raw bytes (READ_FILE_BYTES / WRITE_FILE_BYTES)
  var textureEditor = null;
  var imageOpenToken = 0;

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
    var match = path.match(/^\/editor\/([a-zA-Z0-9]+)(?:\/files)?$/);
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
    return fetch(url, { credentials: "omit" }).then(checkApiResponse);
  }

  function checkApiResponse(response) {
    if (response.status === 410) {
      return response.json().then(function (data) {
        showSessionEnded(!!data.closed);
        throw new Error(data.closed ? "Session closed" : "Session expired");
      });
    }
    if (!response.ok) {
      if (response.headers && (response.headers.get("content-type") || "").includes("application/json")) {
        return response.json().then(function (data) { throw new Error(data.error || data.message || response.status + " " + response.statusText); });
      }
      throw new Error(response.status + " " + response.statusText);
    }
    return response;
  }

  function apiPost(path, body) {
    var url = apiBase + path + "?token=" + encodeURIComponent(token);
    return fetch(url, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(checkApiResponse).then(function (r) { return r.json(); });
  }

  function loadSession() {
    return apiGet("/api/editor/session").then(function (r) { return r.json(); }).then(function (data) {
      if (!data.valid) {
        if (data.closed || data.expired) showSessionEnded(!!data.closed);
        throw new Error(data.closed ? "Session closed" : "Invalid or expired session");
      }
      trusted = !!data.trusted;
      sessionBasePath = (data.basePath && String(data.basePath).trim()) || "";
      sessionRootPath = (data.rootPath && String(data.rootPath).trim()) || "";
      binaryFiles = Array.isArray(data.capabilities) && data.capabilities.indexOf("binary-files") >= 0;
      serverPendingCount = data.pending || 0;
      applyBranding(data.branding);
      return data;
    });
  }

  function applyBranding(branding) {
    if (!branding) return;
    var name = typeof branding.name === "string" && branding.name.trim() ? branding.name.trim().slice(0, 100) : "YourServerName";
    var label = el("editor-server-name");
    var icon = el("editor-server-icon");
    if (label) label.textContent = name;
    if (icon) {
      icon.onerror = function () { icon.onerror = null; icon.src = "/assets/logo2.svg"; };
      icon.src = typeof branding.icon === "string" && /^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(branding.icon)
        ? branding.icon : "/assets/logo2.svg";
    }
    document.title = (sessionEnded ? "Session closed" : "Editor") + " – " + name;
  }

  function showSessionEnded(closed) {
    sessionEnded = true;
    closingSession = false;
    if (sessionStatusTimer !== null) window.clearInterval(sessionStatusTimer);
    sessionStatusTimer = null;
    if (modalResolve) {
      var resolve = modalResolve;
      hideModal();
      resolve(false);
    }
    imageOpenToken++;
    if (textureEditor) textureEditor.close();
    modifiedPaths.clear();
    openFiles = {};
    ["editor-workspace", "editor-landing", "editor-global-find"].forEach(function (id) {
      var block = el(id);
      if (block) block.classList.add("hidden");
    });
    var expired = el("editor-session");
    var ended = el("editor-session-closed");
    if (expired) expired.classList.toggle("hidden", closed);
    if (ended) ended.classList.toggle("hidden", !closed);
    document.title = closed ? "Session closed – ServerManager" : "Session expired – ServerManager";
    try { if (closed) window.sessionStorage.setItem("sm.closed." + token, "1"); } catch (_) {}
  }

  function checkSessionStatus() {
    if (isDemo || sessionEnded || closingSession) return Promise.resolve();
    if (sessionStatusPromise) return sessionStatusPromise;
    sessionStatusPromise = apiGet("/api/editor/session").then(function (r) { return r.json(); }).then(function (data) {
      if (data.closed || data.expired) { showSessionEnded(!!data.closed); return; }
      if (!data.valid) return; // A brief tunnel reconnect must not close a working tab.
      serverPendingCount = data.pending || 0;
      applyBranding(data.branding);
    }).catch(function () {
      // Keep local edits while the server reconnects. Explicit revocation is handled above.
    }).finally(function () { sessionStatusPromise = null; });
    return sessionStatusPromise;
  }

  function closeEditorSession() {
    if (sessionEnded || closingSession) return;
    if (applyInProgress || modalResolve) { showToast("Finish the current action before closing the session."); return; }
    var pending = Math.max(serverPendingCount, Object.keys(openFiles).filter(function (path) { return openFiles[path].pending; }).length);
    var confirmation = modifiedPaths.size || pending
      ? showModal("Close this session? " + modifiedPaths.size + " unsaved file(s) and " + pending + " queued change(s) will be discarded.", "Close session")
      : Promise.resolve(true);
    confirmation.then(function (ok) {
      if (!ok) return;
      closingSession = true;
      var button = el("editor-close-session");
      if (button) button.disabled = true;
      var close = isDemo ? Promise.resolve({ success: true }) : apiPost("/api/editor/session/close", {});
      return close.then(function (data) {
        if (!data.success) throw new Error(data.error || "Could not close session");
        showSessionEnded(true);
      }).catch(function (error) {
        showToast("Could not close session: " + error.message);
      }).finally(function () {
        closingSession = false;
        if (button) button.disabled = false;
      });
    }).catch(function (error) { showToast(error.message); });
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
    return !isDemo && isSkriptSession() && currentPath === "Skript/scripts";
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
    var locationEl = el("editor-modal-location");
    var filesEl = el("editor-modal-files");
    var sizeEl = el("editor-modal-size");
    if (!modal || !msgEl || !confirmBtn) return Promise.reject(new Error("Modal elements missing"));
    if (sizeEl) {
      sizeEl.classList.toggle("hidden", !options.pngSize);
      if (options.pngSize) setupSizePicker(sizeEl, options.pngSize);
    }
    msgEl.textContent = message;
    confirmBtn.textContent = confirmLabel || "OK";
    if (locationEl) locationEl.classList.add("hidden");
    if (filesEl) {
      filesEl.replaceChildren();
      (options.files || []).forEach(function (path) {
        var item = document.createElement("li");
        item.textContent = path;
        filesEl.appendChild(item);
      });
      filesEl.classList.toggle("hidden", !options.files || options.files.length === 0);
    }
    if (inputEl) {
      inputEl.oninput = null;
      if (options.showInput) {
        inputEl.classList.remove("hidden");
        inputEl.value = options.inputValue || "";
        inputEl.placeholder = options.inputPlaceholder || "";
        if (typeof options.onInput === "function") {
          var update = function () { options.onInput(inputEl.value); };
          inputEl.oninput = update;
          update();
        }
      } else {
        inputEl.classList.add("hidden");
        inputEl.value = "";
      }
    }
    modalPreviousFocus = document.activeElement;
    modal.classList.remove("hidden");
    (options.showInput && inputEl ? inputEl : confirmBtn).focus();
    return new Promise(function (resolve) {
      modalResolve = resolve;
    });
  }

  /** Size presets and custom width/height for "New PNG"; keeps `size` ({ width, height }) up to date. */
  function setupSizePicker(container, size) {
    var widthInput = el("editor-modal-width");
    var heightInput = el("editor-modal-height");
    var presets = $$("[data-size]", container);
    var sync = function () {
      presets.forEach(function (btn) {
        var n = parseInt(btn.dataset.size, 10);
        btn.setAttribute("aria-pressed", n === size.width && n === size.height ? "true" : "false");
      });
    };
    var read = function () {
      size.width = Math.max(1, Math.min(4096, parseInt(widthInput.value, 10) || 1));
      size.height = Math.max(1, Math.min(4096, parseInt(heightInput.value, 10) || 1));
      sync();
    };
    widthInput.value = String(size.width);
    heightInput.value = String(size.height);
    widthInput.oninput = read;
    heightInput.oninput = read;
    presets.forEach(function (btn) {
      btn.onclick = function () {
        var n = parseInt(btn.dataset.size, 10);
        widthInput.value = heightInput.value = String(n);
        read();
      };
    });
    sync();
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
    if (modalPreviousFocus) modalPreviousFocus.focus();
    modalPreviousFocus = null;
  }

  function switchToNodeEditor(skriptPath) {
    hideTextureEditor();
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
    hideTextureEditor();
    captureNodeChanges();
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
    if (textureEditor && textureEditor.isOpen()) return textureEditor.currentPath();
    var pane = el("editor-pane");
    var ta = el("editor-content");
    if (pane && !pane.classList.contains("hidden") && ta && ta.dataset.path) return ta.dataset.path;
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

  function loadDiskState(path) {
    if (isDemo) return Promise.resolve({ exists: true, content: getDemoFileContent(path) });
    var q = "path=" + encodeURIComponent(path);
    return apiGet("/api/editor/file-state?" + q).then(function (r) { return r.json(); });
  }

  function base64FromBytes(bytes) {
    var binary = "";
    for (var i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function bytesFromBase64(text) {
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /**
   * Raw bytes of a file: { bytes, staged } or null when it does not exist. `diskOnly`
   * ignores a version this session has queued for approval.
   */
  function loadFileBytes(path, diskOnly) {
    if (isDemo) return Promise.reject(new Error("The demo has no image files to open."));
    if (binaryFiles) {
      var url = apiBase + "/api/editor/file-bytes?path=" + encodeURIComponent(path) + (diskOnly ? "&diskOnly=1" : "") +
        "&token=" + encodeURIComponent(token);
      return fetch(url, { credentials: "omit", cache: "no-store" }).then(function (res) {
        if (res.status === 404) return null;
        if (!res.ok) {
          return res.json().catch(function () { return null; }).then(function (body) {
            throw new Error((body && body.error) || ("Could not read " + path + " (" + res.status + ")"));
          });
        }
        var staged = res.headers.get("x-editor-staged") === "1";
        return res.arrayBuffer().then(function (buffer) { return { bytes: new Uint8Array(buffer), staged: staged }; });
      });
    }
    // Plugins without byte reads: the download route returns the same bytes, though the
    // plugin announces it in chat as a download.
    return fetch(apiBase + "/api/editor/download?token=" + encodeURIComponent(token), {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: [path] })
    }).then(function (res) {
      var type = res.headers.get("content-type") || "";
      if (type.indexOf("application/json") >= 0) {
        return res.json().then(function (data) {
          if (data && data.success && data.data) return { bytes: bytesFromBase64(data.data), staged: false };
          if (data && /not found/i.test(data.error || "")) return null;
          throw new Error((data && data.error) || ("Could not read " + path));
        });
      }
      if (!res.ok) throw new Error("Could not read " + path + " (" + res.status + ")");
      return res.arrayBuffer().then(function (buffer) { return { bytes: new Uint8Array(buffer), staged: false }; });
    });
  }

  function isImageEdit(edit) {
    return edit.kind === "image";
  }

  /** Has the PNG on disk moved away from the version this editor started from? */
  function imageChangedOnDisk(state, disk) {
    var bytes = disk && disk.bytes;
    // A version we queued that has since been approved in-game is ours, not an outside change.
    if (bytes && state.pending && sameBytes(bytes, state.pendingBytes)) return false;
    return state.baselineBytes ? !bytes || !sameBytes(bytes, state.baselineBytes) : !!bytes;
  }

  /** Images cannot be merged, so an outside change asks before overwriting instead of refusing. */
  function verifyImageUnchanged(path, state) {
    if (!binaryFiles) {
      // Without byte reads only creation can be checked: never overwrite a file that appeared meanwhile.
      if (!state.isNew || state.pending) return Promise.resolve();
      return loadFiles(dirOf(path)).then(function (data) {
        var name = baseName(path);
        if ((data.files || []).indexOf(name) >= 0 || (data.folders || []).indexOf(name) >= 0) {
          state.externalConflict = true;
          updateTextureSaveState(path);
          throw new Error(path + " already exists. Create the new texture under another name.");
        }
      });
    }
    return loadFileBytes(path, true).then(function (disk) {
      if (!imageChangedOnDisk(state, disk)) return;
      state.externalConflict = true;
      updateTextureSaveState(path);
      var message = disk
        ? path + " changed on disk since you opened it. Overwrite it with your edited version?"
        : path + " was deleted outside this editor. Save your edited version again?";
      return showModal(message, disk ? "Overwrite" : "Save").then(function (ok) {
        if (!ok) throw new Error("Not saved: " + path + " changed outside this editor.");
        state.baselineBytes = disk ? disk.bytes : null;
        state.isNew = !disk;
      });
    });
  }

  function verifyNoExternalChanges(edits) {
    if (isDemo) return Promise.resolve();
    // Image checks may prompt, so they run one at a time after the text checks.
    var images = edits.filter(isImageEdit);
    var texts = edits.filter(function (edit) { return !isImageEdit(edit); });
    return Promise.all(texts.map(function (edit) {
      var state = openFiles[edit.path];
      if (!state) return null;
      return loadDiskState(edit.path).then(function (disk) {
        var changed = window.CastledEditorState.hasExternalChange(state.baseline, disk);
        if (changed) {
          state.externalConflict = true;
          throw new Error(edit.path + " changed outside this editor. Reload/reopen it and merge your changes before applying.");
        }
      });
    })).then(function () {
      return images.reduce(function (chain, edit) {
        return chain.then(function () {
          var state = openFiles[edit.path];
          return state ? verifyImageUnchanged(edit.path, state) : null;
        });
      }, Promise.resolve());
    });
  }

  /** Encodes the pixel snapshot of each image edit as PNG bytes (and base64 for the wire). */
  function prepareImageEdits(edits) {
    return Promise.all(edits.filter(isImageEdit).map(function (edit) {
      return window.CastledPng.encode(edit.width, edit.height, edit.rgba).then(function (bytes) {
        edit.bytes = bytes;
        edit.data = base64FromBytes(bytes);
      });
    }));
  }

  function wireEdit(edit) {
    return isImageEdit(edit)
      ? { path: edit.path, data: edit.data, encoding: "base64" }
      : { path: edit.path, content: edit.content };
  }

  /** Normalises an /upload response for one file into the /apply response shape. */
  function uploadResult(res, path) {
    if (res && res.staged) return { success: true, staged: true, message: res.message };
    var failure = res && (res.results || []).filter(function (r) { return r.error; })[0];
    if (!res || !res.success || failure) {
      return { success: false, message: "Save failed: " + path + " (" + ((failure && failure.error) || (res && res.error) || "upload failed") + ")" };
    }
    return { success: true };
  }

  function applyEdits(edits) {
    return prepareImageEdits(edits).then(function () {
      return verifyNoExternalChanges(edits);
    }).then(function () {
      var images = edits.filter(isImageEdit);
      if (!images.length || binaryFiles) return apiPost("/api/editor/apply", { edits: edits.map(wireEdit) });
      // Older plugins take raw bytes only through upload: text goes through apply, PNGs through upload.
      var results = [];
      var texts = edits.filter(function (edit) { return !isImageEdit(edit); });
      var chain = texts.length
        ? apiPost("/api/editor/apply", { edits: texts.map(wireEdit) }).then(function (res) { results.push(res); })
        : Promise.resolve();
      images.forEach(function (edit) {
        chain = chain.then(function () {
          if (results.some(function (r) { return !r.success; })) return;
          return apiPost("/api/editor/upload", {
            dir: dirOf(edit.path),
            files: [{ name: baseName(edit.path), data: edit.data }]
          }).then(function (res) { results.push(uploadResult(res, edit.path)); });
        });
      });
      return chain.then(function () {
        var failed = results.filter(function (r) { return !r.success; });
        if (failed.length) return { success: false, message: failed.map(function (r) { return r.message; }).join(" ") };
        var staged = results.filter(function (r) { return r.staged; });
        return staged.length
          ? { success: true, staged: true, message: staged[0].message }
          : { success: true, message: "Saved successfully." };
      });
    });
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
      buildFolderIndex();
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
        var relPath = (path ? path + "/" : "") + name;
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-folder";
        row.dataset.path = relPath;
        row.innerHTML = '<input type="checkbox" class="file-tree-checkbox" aria-label="Select ' + escapeHtml(name) + '" />' +
          "<span class=\"file-tree-icon\">📁</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        var cb = row.querySelector(".file-tree-checkbox");
        cb.checked = selectedPaths.has(relPath);
        if (selectedPaths.has(relPath)) row.classList.add("selected");
        cb.addEventListener("click", function (e) {
          e.stopPropagation();
          toggleSelection(relPath);
        });
        row.addEventListener("click", function () {
          navigateTo(relPath);
        });
        row.addEventListener("contextmenu", function (e) {
          e.preventDefault();
          showContextMenu(e, relPath, true);
        });
        container.appendChild(row);
      });
      files.forEach(function (name) {
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-file";
        var relPath = (path ? path + "/" : "") + name;
        row.dataset.path = relPath;
        row.innerHTML = '<input type="checkbox" class="file-tree-checkbox" aria-label="Select ' + escapeHtml(name) + '" />' +
          "<span class=\"file-tree-icon\">" + (isImagePath(name) ? "🖼️" : "📄") + "</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        var cb = row.querySelector(".file-tree-checkbox");
        cb.checked = selectedPaths.has(relPath);
        if (selectedPaths.has(relPath)) row.classList.add("selected");
        cb.addEventListener("click", function (e) {
          e.stopPropagation();
          toggleSelection(relPath);
        });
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
      updateSelectAllState();
    }).catch(function (err) {
      container.innerHTML = "<span class=\"file-tree-error\">Error: " + escapeHtml(err.message) + "</span>";
    });
  }

  function toggleSelection(relPath) {
    if (selectedPaths.has(relPath)) selectedPaths.delete(relPath);
    else selectedPaths.add(relPath);
    var row = document.querySelector('.file-tree-row[data-path="' + cssEscape(relPath) + '"]');
    if (row) {
      var cb = row.querySelector(".file-tree-checkbox");
      cb.checked = selectedPaths.has(relPath);
      row.classList.toggle("selected", selectedPaths.has(relPath));
    }
    updateSelectionUI();
  }

  function clearSelection() {
    selectedPaths.clear();
    $$(".file-tree-row").forEach(function (row) {
      var cb = row.querySelector(".file-tree-checkbox");
      if (cb) cb.checked = false;
      row.classList.remove("selected");
    });
    updateSelectionUI();
  }

  function cssEscape(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return s.replace(/["\\]/g, "\\$&");
  }

  function getSelectedPaths() {
    return Array.from(selectedPaths);
  }

  function updateSelectionUI() {
    var toolbar = el("editor-select-toolbar");
    var createActions = el("editor-create-actions");
    var selectionActions = el("editor-selection-actions");
    var count = el("editor-select-count");
    var n = selectedPaths.size;
    if (toolbar) toolbar.classList.remove("hidden");
    if (createActions) createActions.classList.toggle("hidden", n > 0);
    if (selectionActions) selectionActions.classList.toggle("hidden", n === 0);
    if (count) count.textContent = n + " selected";
    var folderWithItems = el("editor-toolbar-new-folder-with-items");
    if (folderWithItems) folderWithItems.textContent = "New folder with (" + n + ") items";
    var renameBtn = el("editor-toolbar-rename");
    if (renameBtn) renameBtn.disabled = n !== 1;
    updateSelectAllState();
  }

  function updateSelectAllState() {
    var selAll = el("editor-select-all");
    if (!selAll) return;
    var rows = $$(".file-tree-row", el("file-tree-list"));
    var checkable = rows.map(function (r) { return r.dataset.path; }).filter(function (p) { return p; });
    var checked = checkable.filter(function (p) { return selectedPaths.has(p); });
    selAll.checked = checkable.length > 0 && checked.length === checkable.length;
    selAll.indeterminate = checked.length > 0 && checked.length < checkable.length;
  }

  function toggleSelectAll() {
    var selAll = el("editor-select-all");
    if (!selAll) return;
    var rows = $$(".file-tree-row", el("file-tree-list"));
    var checkable = rows.map(function (r) { return r.dataset.path; }).filter(function (p) { return p; });
    var selectedCount = checkable.filter(function (p) { return selectedPaths.has(p); }).length;
    var wantAll = selectedCount !== checkable.length || checkable.length === 0;
    rows.forEach(function (row) {
      var p = row.dataset.path;
      if (!p) return;
      var cb = row.querySelector(".file-tree-checkbox");
      if (wantAll) {
        selectedPaths.add(p);
        if (cb) cb.checked = true;
        row.classList.add("selected");
      } else {
        selectedPaths.delete(p);
        if (cb) cb.checked = false;
        row.classList.remove("selected");
      }
    });
    updateSelectionUI();
  }

  function escapeHtml(s) {
    var div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  /** Parse the #/plugins/... deep-link hash into a path relative to the plugins root. Returns "" for the root. */
  function getPathFromHash() {
    var h = (window.location.hash || "").replace(/^#/, "").replace(/^\//, "").trim().replace(/\/+$/, "");
    if (!h) return "";
    if (isDemo) {
      if (h !== "plugins/Skript" && h.indexOf("plugins/Skript/") !== 0) return "";
      var demoPath = h === "plugins/Skript" ? "Skript" : h.slice("plugins/".length);
      return demoPath.replace(/\/+$/, "");
    }
    if (h === "plugins") return "";
    if (h.indexOf("plugins/") === 0) return h.slice("plugins/".length).replace(/\/+$/, "");
    return "";
  }

  /** Update the URL hash to the canonical #/plugins/<path> deep-link format. */
  function setHashFromPath(path) {
    var newHash = "";
    if (isDemo) {
      if (path === "Skript" || (path && path.indexOf("Skript/") === 0)) newHash = "plugins/" + path;
    } else {
      newHash = path ? "plugins/" + path : "plugins";
    }
    var currentHash = (window.location.hash || "").replace(/^#/, "").trim();
    if (newHash && currentHash !== newHash) {
      try { window.history.replaceState(null, "", (window.location.pathname + window.location.search) + "#/" + newHash); } catch (e) {
        window.location.hash = "/" + newHash;
      }
    }
  }

  function getBreadcrumbRootLabel() {
    return "plugins";
  }

  function navigateTo(path) {
    currentPath = path;
    clearSelection();
    var breadcrumb = el("editor-breadcrumb");
    if (breadcrumb) {
      var parts = path ? path.split("/") : [];
      var rootLabel = escapeHtml(getBreadcrumbRootLabel());
      breadcrumb.innerHTML = '<span class="breadcrumb-slash">/</span><span class="breadcrumb-item breadcrumb-root" data-path="">' + rootLabel + "</span>";
      parts.forEach(function (p, i) {
        var sub = parts.slice(0, i + 1).join("/");
        breadcrumb.innerHTML += '<span class="breadcrumb-sep">/</span><span class="breadcrumb-item" data-path="' + escapeHtml(sub) + '">' + escapeHtml(p) + "</span>";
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
    if (isImagePath(relPath)) return openImageFile(relPath);
    if (nodeEditorActive) switchToFileEditor();
    hideTextureEditor();
    closeFind();
    if (openFiles[relPath]) {
      showEditorContent(relPath, openFiles[relPath].content);
      el("editor-path").textContent = relPath;
      el("editor-pane").classList.remove("hidden");
      el("editor-workspace").classList.remove("hidden");
      refreshOpenFile(relPath, true);
      return;
    }
    el("editor-path").textContent = relPath;
    el("editor-content").value = "Loading…";
    el("editor-pane").classList.remove("hidden");
    el("editor-workspace").classList.remove("hidden");
    loadFile(relPath).then(function (content) {
      openFiles[relPath] = { content: content, baseline: content, dirty: false, pending: false, externalConflict: false };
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

  function showEditorContent(relPath, content, preserveView) {
    var ta = el("editor-content");
    var previousPath = ta.dataset.path || "";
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
        extraKeys: {
          "Shift-Tab": outdentSelection
        },
        gutters: ["CodeMirror-linenumbers"]
      });
      ta.CodeMirror = editor;
      editor.on('change', function(instance, change) {
        var activePath = ta.dataset.path || "";
        if (window.CastledEditorState.recordChange(
          openFiles,
          modifiedPaths,
          activePath,
          instance.getValue(),
          change && change.origin
        )) updateApplyButton();
      });
    } else {
      // Update existing CodeMirror instance
      var editor = ta.CodeMirror;
      var selections = preserveView && previousPath === relPath ? editor.listSelections() : null;
      var scroll = preserveView && previousPath === relPath ? editor.getScrollInfo() : null;
      editor.setValue(content);
      if (selections) editor.setSelections(selections);
      if (scroll) editor.scrollTo(scroll.left, scroll.top);
    }
    
    updateApplyButton();
  }

  function outdentSelection(cm) {
    var lines = {};
    cm.listSelections().forEach(function (selection) {
      var from = selection.anchor.line < selection.head.line ||
        (selection.anchor.line === selection.head.line && selection.anchor.ch <= selection.head.ch)
        ? selection.anchor : selection.head;
      var to = from === selection.anchor ? selection.head : selection.anchor;
      var lastLine = to.line;
      // A selection ending at column zero does not include that final line.
      if (to.ch === 0 && lastLine > from.line) lastLine--;
      for (var line = from.line; line <= lastLine; line++) lines[line] = true;
    });

    cm.operation(function () {
      Object.keys(lines).map(Number).sort(function (a, b) { return b - a; }).forEach(function (lineNo) {
        var line = cm.getLine(lineNo) || "";
        var width = window.CastledEditorState.outdentWidth(line, cm.getOption("indentUnit"));
        if (width > 0) cm.replaceRange("", { line: lineNo, ch: 0 }, { line: lineNo, ch: width }, "+input");
      });
    });
  }

  function refreshOpenFile(path, notify) {
    var state = openFiles[path];
    if (!state) return Promise.resolve(false);
    if (state.kind === "image") return refreshImageFile(path, state, notify);
    if (state.refreshPromise) return state.refreshPromise;
    state.refreshPromise = loadDiskState(path).then(function (disk) {
      if (state.pending && disk.exists && disk.content === state.pendingContent) {
        state.baseline = disk.content;
        state.pending = false;
        state.pendingContent = null;
        state.externalConflict = false;
        updateApplyButton();
      }
      var changed = window.CastledEditorState.hasExternalChange(state.baseline, disk);
      if (!changed) return false;

      if (state.dirty || state.pending) {
        state.externalConflict = true;
        if (notify) showToast(path + " changed outside this editor. Your local/pending version was kept; reopen after resolving it.");
        return false;
      }

      state.content = disk.content || "";
      state.baseline = disk.exists ? state.content : null;
      state.externalConflict = false;
      if (getCurrentOpenFilePath() === path) showEditorContent(path, state.content, true);
      if (notify) showToast("Reloaded external changes to " + path + ".");
      return true;
    }).catch(function (err) {
      if (notify) showToast("Could not check " + path + " for external changes: " + err.message);
      return false;
    }).finally(function () {
      state.refreshPromise = null;
    });
    return state.refreshPromise;
  }

  function refreshCurrentFile(notify) {
    var path = getCurrentOpenFilePath();
    if (!path || nodeEditorActive) return;
    refreshOpenFile(path, notify);
  }

  function updateApplyButton() {
    var btn = el("editor-apply-btn");
    var count = modifiedPaths.size;
    if (btn) {
      btn.disabled = applyInProgress || count === 0;
      btn.textContent = applyInProgress ? "Applying changes…" : count > 0 ? "Apply changes (" + count + ")" : "Apply changes";
    }
    var status = el("editor-save-status");
    if (status) {
      var pendingCount = Object.keys(openFiles).filter(function (path) { return openFiles[path].pending; }).length;
      var parts = [];
      if (count) parts.push(count + " unsaved file" + (count === 1 ? "" : "s"));
      if (pendingCount) parts.push(pendingCount + " awaiting in-game approval");
      status.textContent = parts.join(" · ");
    }
  }

  function getActiveEditor() {
    var ta = el("editor-content");
    return (ta && ta.CodeMirror) ? ta.CodeMirror : null;
  }

  function openFind(mode) {
    var cm = getActiveEditor();
    if (!cm) return;
    var bar = el("editor-find-bar");
    if (!bar) return;
    var firstOpen = !findState;
    if (!findState) {
      findState = {
        query: "",
        caseSensitive: false,
        allMatches: [],
        currentIndex: -1,
        markers: [],
        currentMarker: null,
        term: null
      };
    }
    bar.classList.remove("hidden");
    var replaceRow = el("editor-replace-row");
    if (replaceRow) {
      if (mode === "replace") replaceRow.classList.remove("hidden");
      else replaceRow.classList.add("hidden");
    }
    var input = el("editor-find-input");
    if (firstOpen && input) {
      var sel = cm.getSelection();
      if (sel && sel.length <= 300 && sel.indexOf("\n") === -1) {
        input.value = sel;
      }
    }
    if (input) { input.focus(); input.select(); }
    refreshFindHighlights();
  }

  function closeFind() {
    var bar = el("editor-find-bar");
    if (bar) bar.classList.add("hidden");
    var wasOpen = !!findState;
    clearFindHighlights();
    findState = null;
    if (wasOpen) {
      var cm = getActiveEditor();
      if (cm) cm.focus();
    }
  }

  function clearFindHighlights() {
    if (!findState) return;
    findState.markers.forEach(function (m) { m.clear(); });
    if (findState.currentMarker) findState.currentMarker.clear();
    findState.markers = [];
    findState.currentMarker = null;
  }

  function updateFindCount() {
    var countEl = el("editor-find-count");
    if (!countEl) return;
    var total = findState ? findState.allMatches.length : 0;
    var loose = !!(findState && findState.term instanceof RegExp);
    if (total === 0) {
      countEl.textContent = findState && findState.query ? "No results" : "";
      countEl.title = "";
      return;
    }
    var current = findState.currentIndex >= 0 ? findState.currentIndex + 1 : 0;
    countEl.textContent = current + "/" + total + (loose ? " ~" : "");
    countEl.title = loose ? "No exact match - line breaks and spacing ignored." : "";
  }

  function collectSearchMatches(cursor) {
    var matches = [];
    while (cursor.findNext()) {
      matches.push({ from: cursor.from(), to: cursor.to() });
    }
    return matches;
  }

  // A literal search is what the user means almost every time, so it is the only
  // pass that decides which matches get shown. Only when it comes up empty does a
  // whitespace-tolerant pattern get a turn, which is what lets text copied out of
  // a folded YAML scalar - a message written across two lines but read back as
  // one - find the line it came from.
  function searchDocument(doc, query, caseSensitive) {
    var matches = collectSearchMatches(doc.getSearchCursor(query, null, !caseSensitive));
    if (matches.length > 0) return { matches: matches, term: query };
    var pattern = window.CastledEditorState.buildLooseFindPattern(query, caseSensitive);
    if (!pattern) return { matches: matches, term: query };
    var loose = collectSearchMatches(doc.getSearchCursor(pattern, null, false));
    return loose.length > 0 ? { matches: loose, term: pattern } : { matches: matches, term: query };
  }

  function refreshFindHighlights() {
    var cm = getActiveEditor();
    if (!cm || !findState) return;
    clearFindHighlights();
    var input = el("editor-find-input");
    var query = input ? input.value : "";
    findState.query = query;
    if (!query) {
      findState.allMatches = [];
      findState.term = null;
      findState.currentIndex = -1;
      updateFindCount();
      return;
    }
    var doc = cm.getDoc();
    var found = searchDocument(doc, query, findState.caseSensitive);
    findState.term = found.term;
    var matches = found.matches;
    findState.allMatches = matches;
    matches.forEach(function (m) {
      findState.markers.push(doc.markText(m.from, m.to, { className: "find-highlight" }));
    });
    if (findState.currentIndex >= matches.length) findState.currentIndex = matches.length - 1;
    if (findState.currentIndex < 0) findState.currentIndex = 0;
    gotoFindMatch(findState.currentIndex, true);
  }

  function gotoFindMatch(index, forward) {
    if (!findState || findState.allMatches.length === 0) {
      findState.currentIndex = -1;
      updateFindCount();
      return;
    }
    var total = findState.allMatches.length;
    var idx = index;
    if (forward) {
      if (idx >= total) idx = 0;
    } else {
      if (idx < 0) idx = total - 1;
    }
    findState.currentIndex = idx;
    var cm = getActiveEditor();
    if (!cm) return;
    var match = findState.allMatches[idx];
    var doc = cm.getDoc();
    if (findState.currentMarker) findState.currentMarker.clear();
    findState.currentMarker = doc.markText(match.from, match.to, { className: "find-highlight-current" });
    cm.setSelection(match.from, match.to);
    cm.scrollIntoView(match.to, 100);
    updateFindCount();
  }

  function findNextMatch() {
    if (!findState) return;
    if (findState.allMatches.length === 0) {
      refreshFindHighlights();
      return;
    }
    gotoFindMatch(findState.currentIndex + 1, true);
  }

  function findPrevMatch() {
    if (!findState) return;
    if (findState.allMatches.length === 0) {
      refreshFindHighlights();
      return;
    }
    gotoFindMatch(findState.currentIndex - 1, false);
  }

  function toggleFindCase() {
    if (!findState) return;
    findState.caseSensitive = !findState.caseSensitive;
    var btn = el("editor-find-case");
    if (btn) {
      btn.classList.toggle("active", findState.caseSensitive);
      btn.setAttribute("aria-pressed", findState.caseSensitive ? "true" : "false");
    }
    refreshFindHighlights();
  }

  function toggleReplaceRow() {
    var row = el("editor-replace-row");
    if (!row) return;
    row.classList.toggle("hidden");
    if (row.classList.contains("hidden")) {
      var fi = el("editor-find-input");
      if (fi) fi.focus();
    } else {
      var ri = el("editor-replace-input");
      if (ri) { ri.focus(); ri.select(); }
    }
  }

  function replaceCurrentMatch() {
    var cm = getActiveEditor();
    if (!cm || !findState || findState.allMatches.length === 0) return;
    var repl = el("editor-replace-input");
    var text = repl ? repl.value : "";
    var match = findState.allMatches[findState.currentIndex];
    if (!match) return;
    cm.getDoc().replaceRange(text, match.from, match.to);
    refreshFindHighlights();
  }

  function replaceAllMatches() {
    var cm = getActiveEditor();
    if (!cm || !findState || !findState.query) return;
    var repl = el("editor-replace-input");
    var text = repl ? repl.value : "";
    var cursor = cm.getDoc().getSearchCursor(findState.term || findState.query, null, !findState.caseSensitive);
    var count = 0;
    while (cursor.findNext()) {
      cursor.replace(text);
      count++;
    }
    if (count > 0) showToast("Replaced " + count + " occurrence" + (count === 1 ? "" : "s") + ".");
    refreshFindHighlights();
  }

  function onFindInputKeydown(e) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) findPrevMatch();
      else findNextMatch();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "h") {
      e.preventDefault();
      toggleReplaceRow();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "f") {
      e.preventDefault();
      var fi = el("editor-find-input");
      if (fi) { fi.focus(); fi.select(); }
    }
  }

  function onReplaceInputKeydown(e) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) replaceAllMatches();
      else replaceCurrentMatch();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "h") {
      e.preventDefault();
      toggleReplaceRow();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "f") {
      e.preventDefault();
      var fi = el("editor-find-input");
      if (fi) { fi.focus(); fi.select(); }
    }
  }

  function initFindBar() {
    var findInput = el("editor-find-input");
    if (findInput) {
      findInput.addEventListener("input", refreshFindHighlights);
      findInput.addEventListener("keydown", onFindInputKeydown);
    }
    var replaceInput = el("editor-replace-input");
    if (replaceInput) {
      replaceInput.addEventListener("keydown", onReplaceInputKeydown);
    }
    function wire(id, fn) {
      var btn = el(id);
      if (btn) btn.addEventListener("click", fn);
    }
    wire("editor-find-next", findNextMatch);
    wire("editor-find-prev", findPrevMatch);
    wire("editor-find-close", closeFind);
    wire("editor-find-case", toggleFindCase);
    wire("editor-find-toggle-replace", toggleReplaceRow);
    wire("editor-replace-one", replaceCurrentMatch);
    wire("editor-replace-all", replaceAllMatches);
  }

  function showContextMenu(e, path, isFolder) {
    var menu = el("editor-context-menu");
    if (!menu) return;
    menu.innerHTML = "";
    var isArchive = /\.(tar\.gz|tgz|zip|rar)$/i.test(path);
    var items = [];
    if (!isFolder && isImagePath(path)) {
      items.push({ label: "Edit texture", fn: function () { openImageFile(path); } });
    } else if (!isFolder) {
      items.push({ label: "Open", fn: function () { openFile(path); } });
    } else {
      items.push({ label: "Open", fn: function () { navigateTo(path); } });
    }
    items.push({ sep: true });
    items.push({ label: "Rename", fn: function () { renamePaths([path]); } });
    items.push({ label: "Move", fn: function () { movePaths([path]); } });
    items.push({ label: "Duplicate", fn: function () { duplicatePaths([path]); } });
    items.push({ label: "Archive", fn: function () { archivePaths([path]); } });
    if (isArchive) items.push({ label: "Unarchive", fn: function () { unarchivePath(path); } });
    items.push({ label: "Download", fn: function () { downloadPaths([path]); } });
    items.push({ sep: true });
    items.push({ label: "Delete", danger: true, fn: function () { deletePaths([path]); } });

    items.forEach(function (item) {
      if (item.sep) {
        var sep = document.createElement("div");
        sep.className = "editor-context-menu-sep";
        menu.appendChild(sep);
        return;
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "editor-context-menu-item" + (item.danger ? " danger" : "");
      btn.textContent = item.label;
      btn.addEventListener("click", function () {
        hideContextMenu();
        item.fn();
      });
      menu.appendChild(btn);
    });

    menu.classList.remove("hidden");
    var mw = menu.offsetWidth || 160;
    var mh = menu.offsetHeight || 200;
    var x = Math.min(e.pageX, window.innerWidth - mw - 8);
    var y = Math.min(e.pageY, window.innerHeight - mh - 8);
    menu.style.left = Math.max(0, x) + "px";
    menu.style.top = Math.max(0, y) + "px";
    menu.dataset.path = path;
    menu.dataset.folder = isFolder ? "1" : "0";
  }

  function hideContextMenu() {
    var menu = el("editor-context-menu");
    if (menu) menu.classList.add("hidden");
  }

  // ——— Texture editor (PNG files) ———

  function isImagePath(path) {
    return /\.png$/i.test(path || "");
  }

  function getTextureEditor() {
    if (!textureEditor) {
      textureEditor = window.CastledTextureEditor.create(el("editor-texture-pane"), {
        onDocumentChange: function (session) { syncImageDirty(session.path); },
        toast: showToast
      });
    }
    return textureEditor;
  }

  function hideTextureEditor() {
    if (textureEditor && textureEditor.isOpen()) textureEditor.close();
  }

  /** Leaves the node editor (keeping its edits) without showing the text pane. */
  function leaveNodeEditor() {
    if (!nodeEditorActive) return;
    captureNodeChanges();
    nodeEditorActive = false;
    nodeSkriptPath = null;
    var nodePane = el("editor-node-pane");
    if (nodePane) {
      nodePane.classList.add("hidden");
      nodePane.setAttribute("aria-hidden", "true");
    }
    updateNodeToggleVisibility();
  }

  function syncImageDirty(path) {
    var state = openFiles[path];
    if (!state || state.kind !== "image") return;
    state.dirty = state.doc.stateId !== state.savedStateId;
    if (state.dirty) modifiedPaths.add(path);
    else modifiedPaths.delete(path);
    updateApplyButton();
    updateTextureSaveState(path);
  }

  function updateTextureSaveState(path) {
    var state = openFiles[path];
    if (!textureEditor || !state || state.kind !== "image" || textureEditor.currentPath() !== path) return;
    if (state.externalConflict) textureEditor.setSaveState("Changed on disk – applying will ask before overwriting", "conflict");
    else if (state.dirty) textureEditor.setSaveState(state.isNew ? "New file – not saved yet" : "Unsaved changes", "dirty");
    else if (state.pending) textureEditor.setSaveState("Awaiting in-game approval", "pending");
    else textureEditor.setSaveState("Saved", "saved");
  }

  /** Reads the animation settings of `<texture>.png.mcmeta` for the live preview, if there is one. */
  function loadAnimationMeta(path) {
    var metaName = baseName(path) + ".mcmeta";
    return loadFiles(dirOf(path)).then(function (data) {
      if ((data.files || []).indexOf(metaName) < 0) return null;
      return loadFile(path + ".mcmeta").then(function (text) {
        var anim = JSON.parse(text).animation;
        if (!anim || typeof anim !== "object") return null;
        return {
          frametime: anim.frametime > 0 ? anim.frametime : 1,
          frames: Array.isArray(anim.frames) ? anim.frames : null,
          height: anim.height > 0 ? anim.height : null
        };
      });
    }).catch(function () { return null; });
  }

  function newImageState(path, doc, baselineBytes, baselineImage, animation) {
    return {
      kind: "image",
      doc: doc,
      dirty: false,
      pending: false,
      pendingBytes: null,
      externalConflict: false,
      baselineBytes: baselineBytes,
      savedStateId: doc.stateId,
      isNew: !baselineBytes,
      session: { path: path, doc: doc, baseline: baselineImage, animation: animation }
    };
  }

  function openImageFile(relPath) {
    closeFind();
    leaveNodeEditor();
    el("editor-pane").classList.add("hidden");
    el("editor-workspace").classList.remove("hidden");
    var editor = getTextureEditor();
    var openToken = ++imageOpenToken;
    var existing = openFiles[relPath];
    if (existing && existing.kind === "image") {
      editor.open(existing.session);
      updateTextureSaveState(relPath);
      refreshOpenFile(relPath, true);
      return Promise.resolve(existing);
    }
    editor.showPlaceholder(relPath, "Loading " + baseName(relPath) + "…");
    var bytesPromise = loadFileBytes(relPath, false).then(function (file) {
      if (!file) throw new Error("the file no longer exists.");
      // The version this session has queued for approval is shown, but the disk
      // version stays the baseline that saves are checked against.
      if (!file.staged) return { shown: file.bytes, disk: file.bytes };
      return loadFileBytes(relPath, true).then(function (disk) {
        return { shown: file.bytes, disk: disk ? disk.bytes : null, pending: file.bytes };
      });
    });
    return Promise.all([bytesPromise, loadAnimationMeta(relPath)]).then(function (results) {
      var files = results[0];
      return Promise.all([
        window.CastledPng.decode(files.shown),
        files.disk && files.disk !== files.shown ? window.CastledPng.decode(files.disk).catch(function () { return null; }) : null
      ]).then(function (images) {
        if (openToken !== imageOpenToken) return null;
        var shown = images[0];
        var doc = new window.CastledTexture.TextureDocument(shown.width, shown.height, shown.data);
        var baselineImage = files.disk === files.shown ? { width: shown.width, height: shown.height, data: shown.data } : images[1];
        var state = newImageState(relPath, doc, files.disk, baselineImage, results[1]);
        if (files.pending) {
          state.pending = true;
          state.pendingBytes = files.pending;
        }
        openFiles[relPath] = state;
        editor.open(state.session);
        syncImageDirty(relPath);
        return state;
      });
    }).catch(function (err) {
      if (openToken !== imageOpenToken) return null;
      editor.showPlaceholder(relPath, "Could not open " + baseName(relPath) + ": " + err.message);
      return null;
    });
  }

  function refreshImageFile(path, state, notify) {
    // Without byte reads every check would be announced in chat as a download.
    if (!binaryFiles || isDemo) return Promise.resolve(false);
    if (state.refreshPromise) return state.refreshPromise;
    state.refreshPromise = loadFileBytes(path, true).then(function (disk) {
      var bytes = disk && disk.bytes;
      if (bytes && state.pending && sameBytes(bytes, state.pendingBytes)) {
        // Our queued version was approved in-game.
        state.baselineBytes = bytes;
        state.pending = false;
        state.pendingBytes = null;
        state.isNew = false;
        state.externalConflict = false;
        updateApplyButton();
        updateTextureSaveState(path);
        return window.CastledPng.decode(bytes).then(function (image) {
          state.session.baseline = image;
          if (textureEditor && textureEditor.currentSession() === state.session) textureEditor.setBaseline(image);
          return false;
        });
      }
      if (!imageChangedOnDisk(state, disk)) return false;
      if (state.dirty || state.pending || !bytes) {
        state.externalConflict = true;
        updateTextureSaveState(path);
        if (notify) showToast(path + (bytes ? " changed" : " was deleted") + " outside this editor. Your version was kept; applying will ask before overwriting.");
        return false;
      }
      return window.CastledPng.decode(bytes).then(function (image) {
        // Swapped in as an undo step, so nothing drawn here is ever lost.
        state.doc.replacePixels("Reload from disk", image.width, image.height, image.data);
        state.savedStateId = state.doc.stateId;
        state.baselineBytes = bytes;
        state.externalConflict = false;
        state.session.baseline = image;
        if (textureEditor && textureEditor.currentSession() === state.session) textureEditor.setBaseline(image);
        syncImageDirty(path);
        if (notify) showToast("Reloaded external changes to " + path + ".");
        return true;
      });
    }).catch(function (err) {
      if (notify) showToast("Could not check " + path + " for external changes: " + err.message);
      return false;
    }).finally(function () {
      state.refreshPromise = null;
    });
    return state.refreshPromise;
  }

  /** "New PNG": asks for a name and size, then opens a transparent texture that is created on Apply. */
  function createPng(suggestedName) {
    var size = { width: 16, height: 16 };
    return showModal("New PNG texture in /" + (currentPath || ""), "Create", {
      showInput: true,
      inputValue: suggestedName || "texture.png",
      inputPlaceholder: "name.png",
      pngSize: size
    }).then(function (input) {
      if (input === false || input === undefined) return;
      var name = validEntryName(input);
      if (!name) return showToast("Enter a file name without slashes.");
      if (!/\.png$/i.test(name)) name += ".png";
      var path = currentPath ? currentPath + "/" + name : name;
      if (size.width * size.height > window.CastledPng.MAX_PIXELS) return showToast("Textures can be at most 4096×4096.");
      return loadFiles(currentPath).then(function (data) {
        if (openFiles[path] || (data.files || []).indexOf(name) >= 0 || (data.folders || []).indexOf(name) >= 0) {
          showToast(name + " already exists here. Choose another name, or open it to edit it.");
          return createPng(name);
        }
        var doc = new window.CastledTexture.TextureDocument(size.width, size.height);
        var state = newImageState(path, doc, null, null, null);
        // Unsaved until applied, even before anything is drawn: Apply creates the file.
        state.savedStateId = -1;
        openFiles[path] = state;
        syncImageDirty(path);
        return openImageFile(path);
      });
    }).catch(function (err) {
      showToast("Could not create the texture: " + err.message);
    });
  }

  // ——— File operations (rename / move / delete / duplicate / archive / unarchive / download) ———

  function fullPath(rel) {
    return currentPath ? currentPath + "/" + rel : rel;
  }

  function baseName(rel) {
    return rel.split("/").pop();
  }

  function dirOf(rel) {
    var i = rel.lastIndexOf("/");
    return i >= 0 ? rel.slice(0, i) : "";
  }

  function validEntryName(value) {
    var name = String(value || "").trim();
    if (!name || name === "." || name === ".." || /[\\/\0]/.test(name)) return null;
    return name;
  }

  function newUntitledFile() {
    var temporaryPath = "__untitled__" + (++untitledCounter);
    openFiles[temporaryPath] = {
      content: "",
      baseline: null,
      dirty: true,
      pending: false,
      externalConflict: false,
      untitled: true,
      directory: currentPath
    };
    modifiedPaths.add(temporaryPath);
    hideTextureEditor();
    el("editor-path").textContent = "Untitled";
    el("editor-pane").classList.remove("hidden");
    el("editor-workspace").classList.remove("hidden");
    showEditorContent(temporaryPath, "");
    getActiveEditor()?.focus();
    updateApplyButton();
  }

  function createFolder() {
    return showModal("New folder name:", "Create folder", {
      showInput: true,
      inputPlaceholder: "folder name"
    }).then(function (input) {
      if (input === false || input === undefined) return;
      var name = validEntryName(input);
      if (!name) return showToast("Enter a folder name without slashes.");
      var path = currentPath ? currentPath + "/" + name : name;
      if (isDemo) return showToast("Demo – folder creation is not available in the demo.");
      return apiPostJson("/api/editor/folder", { path: path }).then(function (res) {
        if (!res || !res.success) return showToast((res && res.error) || "Could not create folder.");
        renderFileTree(currentPath, el("file-tree-list"));
        showToast(res.staged ? (res.message || "Folder queued for approval.") : "Folder created.");
      }).catch(function (err) {
        showToast("Could not create folder: " + err.message);
      });
    });
  }

  function createFolderWithItems() {
    var paths = getSelectedPaths();
    if (paths.length === 0) return;
    return showModal("New folder name for " + paths.length + " selected item(s):", "Create and move", {
      showInput: true,
      inputPlaceholder: "folder name"
    }).then(function (input) {
      if (input === false || input === undefined) return;
      var name = validEntryName(input);
      if (!name) return showToast("Enter a folder name without slashes.");
      var folder = currentPath ? currentPath + "/" + name : name;
      return doFileOp("Create folder with items", paths, function () {
        var chain = Promise.resolve({ success: true });
        paths.forEach(function (path) {
          chain = chain.then(function (previous) {
            if (!previous || !previous.success) return previous;
            return apiPostJson("/api/editor/rename", {
              path: path,
              newPath: folder + "/" + baseName(path),
              overwrite: false
            });
          });
        });
        return chain;
      });
    });
  }

  function nameUntitledFiles() {
    var paths = Array.from(modifiedPaths).filter(function (path) {
      return openFiles[path] && openFiles[path].untitled;
    });
    var index = 0;

    function next() {
      if (index >= paths.length) return Promise.resolve(true);
      var temporaryPath = paths[index++];
      var state = openFiles[temporaryPath];
      if (!state) return next();
      return showModal("Name this new file before applying:", "Save file", {
        showInput: true,
        inputValue: "untitled.yml",
        inputPlaceholder: "filename.yml"
      }).then(function (input) {
        if (input === false || input === undefined) return false;
        var name = validEntryName(input);
        if (!name) {
          showToast("Enter a file name without slashes.");
          index--;
          return next();
        }
        var path = state.directory ? state.directory + "/" + name : name;
        if (openFiles[path]) {
          showToast("That file is already open. Choose another name.");
          index--;
          return next();
        }

        return (isDemo ? Promise.resolve({ exists: false }) : loadDiskState(path)).then(function (disk) {
          if (disk && disk.exists) {
            showToast("That file already exists. Choose another name.");
            index--;
            return next();
          }
          delete openFiles[temporaryPath];
          modifiedPaths.delete(temporaryPath);
          state.untitled = false;
          openFiles[path] = state;
          modifiedPaths.add(path);
          var ta = el("editor-content");
          if (ta && ta.dataset.path === temporaryPath) {
            ta.dataset.path = path;
            el("editor-path").textContent = path;
          }
          return next();
        });
      });
    }
    return next();
  }

  function apiPostJson(path, body) {
    return apiPost(path, body);
  }

  function invalidateOpenPaths(paths) {
    paths.forEach(function (p) {
      if (modifiedPaths.has(p)) modifiedPaths.delete(p);
      if (openFiles[p]) delete openFiles[p];
      Object.keys(openFiles).forEach(function (op) {
        if (op.indexOf(p + "/") === 0) {
          if (modifiedPaths.has(op)) modifiedPaths.delete(op);
          delete openFiles[op];
        }
      });
    });
    updateApplyButton();
    var currentOpen = getCurrentOpenFilePath();
    if (currentOpen && paths.some(function (p) { return currentOpen === p || currentOpen.indexOf(p + "/") === 0; })) {
      el("editor-pane").classList.add("hidden");
      hideTextureEditor();
    }
  }

  function isSelectedSet() {
    return selectedPaths.size > 0;
  }

  function effectivePaths(explicit) {
    if (explicit && explicit.length > 0) return explicit;
    return getSelectedPaths();
  }

  function doFileOp(label, paths, opFn) {
    if (isDemo) {
      showToast("Demo – " + label + " is not available in the demo.");
      return Promise.resolve();
    }
    var pathsSafe = effectivePaths(paths);
    if (pathsSafe.length === 0) {
      showToast("Select at least one item first.");
      return Promise.resolve();
    }
    hideContextMenu();
    return opFn(pathsSafe).then(function (res) {
      if (res && res.success) {
        clearSelection();
        renderFileTree(currentPath, el("file-tree-list"));
        invalidateOpenPaths(pathsSafe);
        showToast(label + " done.");
      } else {
        showToast((res && res.error) || label + " failed.");
      }
    }).catch(function (err) {
      showToast(label + " failed: " + err.message);
    });
  }

  function renamePaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length !== 1) {
      showToast("Rename works on a single item.");
      return;
    }
    var rel = paths[0];
    var dir = dirOf(rel);
    return showModal("Rename \u201C" + baseName(rel) + "\u201D to:", "Rename", {
      showInput: true,
      inputValue: baseName(rel),
      inputPlaceholder: "new name"
    }).then(function (newName) {
      if (!newName || typeof newName !== "string") return;
      var name = newName.trim();
      if (!name) return;
      var newPath = dir ? dir + "/" + name : name;
      if (newPath === rel) return;
      doFileOp("Rename", [rel], function () {
        return apiPostJson("/api/editor/rename", { path: rel, newPath: newPath });
      });
    });
  }

  /** Resolve a user-typed relative path (with ../) against a base dir (both plugins-relative). Returns "" for empty, null if it escapes the plugins root. */
  function resolveRelativePath(baseDir, input) {
    var raw = String(input).replace(/\\/g, "/").trim();
    if (!raw) return "";
    var segs = raw.split("/");
    var parts = baseDir ? baseDir.split("/") : [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (!s || s === ".") continue;
      if (s === "..") {
        if (parts.length) parts.pop();
        else return null;
      } else {
        parts.push(s);
      }
    }
    return parts.join("/");
  }

  function movePaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length === 0) return;
    if (paths.length === 1) return moveSinglePath(paths[0]);
    return showModal("Move " + paths.length + " item(s) to folder (path relative to plugins):", "Move", {
      showInput: true,
      inputPlaceholder: "e.g. backups or Skript/scripts"
    }).then(function (dest) {
      if (!dest || typeof dest !== "string") return;
      var folder = dest.trim().replace(/\/+$/, "");
      if (!folder) return;
      doFileOp("Move", paths, function () {
        var moves = paths.map(function (p) {
          return { path: p, newPath: folder + "/" + baseName(p), overwrite: true };
        });
        var chain = Promise.resolve();
        moves.forEach(function (m) {
          chain = chain.then(function () { return apiPostJson("/api/editor/rename", m); });
        });
        return chain.then(function () { return { success: true }; });
      });
    });
  }

  function moveDisplayPrefix() {
    var p = sessionRootPath || sessionBasePath;
    return p ? p.replace(/\/+$/, "") + "/" : "";
  }

  function moveSinglePath(rel) {
    var dir = dirOf(rel);
    var displayPath = moveDisplayPrefix() + rel;
    var locationEl = el("editor-modal-location");
    var previewTarget = function (val) {
      if (!locationEl) return;
      var raw = String(val || "").trim();
      if (!raw) {
        locationEl.classList.add("hidden");
        return;
      }
      var newRel = resolveRelativePath(dir, raw);
      if (newRel === null) {
        locationEl.textContent = "Escapes the plugins folder — not allowed.";
        locationEl.classList.add("editor-modal-location-error");
      } else if (!newRel) {
        locationEl.textContent = "Path is the current folder itself — no move.";
        locationEl.classList.add("editor-modal-location-error");
      } else {
        locationEl.textContent = "New location: " + moveDisplayPrefix() + newRel;
        locationEl.classList.remove("editor-modal-location-error");
      }
      locationEl.classList.remove("hidden");
    };
    return showModal(
      "Enter the new name and directory of this file or folder, relative to the current directory.\nCurrent location: " + displayPath,
      "Move", {
      showInput: true,
      inputValue: baseName(rel),
      inputPlaceholder: "e.g. backups/" + baseName(rel) + " or ../" + baseName(rel),
      onInput: previewTarget
    }).then(function (input) {
      if (!input || typeof input !== "string") return;
      var val = input.trim();
      if (!val) return;
      var newRel = resolveRelativePath(dir, val);
      if (newRel === null) {
        showToast("Path escapes the plugins folder.");
        return;
      }
      if (!newRel || newRel === rel) return;
      doFileOp("Move", [rel], function () {
        return apiPostJson("/api/editor/rename", { path: rel, newPath: newRel, overwrite: true });
      });
    });
  }

  function deletePaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length === 0) return;
    if (isDemo) {
      showToast("Demo – Delete is not available in the demo.");
      return Promise.resolve();
    }
    return showModal("Delete " + paths.length + " item(s)? This cannot be undone.", "Delete").then(function (ok) {
      if (!ok) return;
      hideContextMenu();
      return apiPostJson("/api/editor/delete", { paths: paths }).then(function (res) {
        if (res && res.success) {
          afterFileOp(paths, "Delete done.");
          return;
        }
        // Some items may still have been removed before the failure.
        refreshAfterPartialDelete(paths, res);

        var locked = (res && res.canDisable) || [];
        if (locked.length === 0) {
          showToast((res && res.error) || "Delete failed.");
          return;
        }
        return offerDisable(locked, res);
      });
    }).catch(function (err) {
      showToast("Delete failed: " + err.message);
    });
  }

  /**
   * Renaming a locked file to .disabled stops the server loading it next start, which
   * is usually the real goal. It only works when the lock is OneDrive's or the JAR is
   * not loaded — a JAR held open by the running JVM refuses the rename too, so lead
   * with the steps that always work and offer the rename as a long shot.
   */
  function offerDisable(locked, res) {
    var names = locked.join(", ");
    var message = ((res && res.error) || "The file is locked.") + "\n\n" +
      formatSteps(res && res.nextSteps) +
      "\nYou can also try renaming it to .disabled now — that works if the lock is OneDrive's " +
      "rather than the server's.";

    return showModal(message, "Try rename").then(function (ok) {
      if (!ok) return;
      return apiPostJson("/api/editor/delete", { paths: locked, mode: "disable" }).then(function (out) {
        if (out && out.success) {
          var renamed = (out.disabled || []).map(function (d) { return d.to; }).join(", ");
          afterFileOp(locked, "Disabled: " + (renamed || names) + " — delete it after the next restart.");
        } else {
          showModal(
            ((out && out.error) || "Could not rename the file either.") + "\n\n" + formatSteps(out && out.nextSteps),
            "OK"
          );
        }
      });
    });
  }

  function formatSteps(steps) {
    if (!steps || steps.length === 0) return "";
    return steps.map(function (s, i) { return (i + 1) + ". " + s; }).join("\n") + "\n";
  }

  function afterFileOp(paths, message) {
    clearSelection();
    renderFileTree(currentPath, el("file-tree-list"));
    invalidateOpenPaths(paths);
    showToast(message);
  }

  function refreshAfterPartialDelete(requested, res) {
    if (!res || !res.deleted) return;
    var stillThere = {};
    (res.canDisable || []).forEach(function (p) { stillThere[p] = true; });
    var gone = requested.filter(function (p) { return !stillThere[p]; });
    if (gone.length === 0) return;
    clearSelection();
    renderFileTree(currentPath, el("file-tree-list"));
    invalidateOpenPaths(gone);
  }

  function duplicatePaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length === 0) return;
    doFileOp("Duplicate", paths, function () {
      return apiPostJson("/api/editor/duplicate", { paths: paths });
    });
  }

  function archivePaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length === 0) return;
    var dest = (currentPath ? currentPath + "/" : "") + "archive.tar.gz";
    doFileOp("Archive", paths, function () {
      return apiPostJson("/api/editor/archive", { paths: paths, destination: dest });
    });
  }

  function unarchivePath(path) {
    doFileOp("Unarchive", [path], function () {
      return apiPostJson("/api/editor/unarchive", { path: path });
    });
  }

  function downloadPaths(explicit) {
    var paths = effectivePaths(explicit);
    if (paths.length === 0) return;
    if (isDemo) {
      showToast("Demo – download is not available in the demo.");
      return;
    }
    hideContextMenu();
    showToast("Preparing download…");
    fetch(apiBase + "/api/editor/download?token=" + encodeURIComponent(token), {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: paths })
    }).then(function (res) {
      var apiError = function () {
        return res.json().catch(function () { return null; }).then(function (err) {
          throw new Error((err && err.error) || ("Download failed (" + res.status + ")"));
        });
      };
      var contentType = res.headers.get("content-type") || "";
      if (!res.ok) {
        return apiError().then(function () { return null; });
      }
      var disposition = res.headers.get("content-disposition") || "";
      var match = /filename="?([^";]+)"?/i.exec(disposition);
      var filename = match ? decodeURIComponent(match[1]) : (paths.length === 1 ? baseName(paths[0]) : "archive.tar.gz");
      var asBlob = function (parts, type) {
        return new Blob(parts, { type: type });
      };
      if (contentType.indexOf("application/json") < 0) {
        // Streamed binary download.
        return res.blob().then(function (blob) {
          saveDownload(blob, filename);
          return { ok: true };
        });
      }
      // Legacy plugin: single base64 JSON blob.
      return res.json().then(function (data) {
        if (!data || !data.success || !data.data) {
          throw new Error((data && data.error) || "Download failed.");
        }
        var bytes = atob(data.data);
        var arr = new Uint8Array(bytes.length);
        for (var i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
        saveDownload(asBlob([arr], data.archive ? "application/gzip" : "application/octet-stream"), data.filename || filename);
        return { ok: true };
      });
    }).then(function (done) {
      if (done) showToast("Download complete.");
    }).catch(function (err) {
      if (err && err.message === "The user aborted a request.") return;
      showToast("Download failed: " + err.message);
    });
  }

  function saveDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function initDropUpload() {
    var overlay = el("editor-drop-overlay");
    var dragDepth = 0;
    var updateOverlay = function () {
      if (!overlay) return;
      var targetEl = el("editor-drop-target");
      if (targetEl) targetEl.textContent = "/" + (currentPath ? currentPath : "") || "/";
      overlay.classList.toggle("hidden", dragDepth === 0);
      overlay.classList.toggle("dragging-file", dragDepth > 0);
    };
    var hasFiles = function (e) {
      return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0;
    };
    document.addEventListener("dragenter", function (e) {
      if (!hasFiles(e)) return;
      dragDepth++;
      updateOverlay();
    });
    document.addEventListener("dragover", function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
    });
    document.addEventListener("dragleave", function (e) {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      updateOverlay();
    });
    document.addEventListener("drop", function (e) {
      if (isDemo) {
        if (hasFiles(e)) {
          e.preventDefault();
          showToast("Demo – upload is not available in the demo.");
          dragDepth = 0;
          updateOverlay();
        }
        return;
      }
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      updateOverlay();
      var files = Array.from(e.dataTransfer.files || []);
      if (files.length === 0) return;
      uploadFiles(files);
    });
    window.addEventListener("blur", function () {
      dragDepth = 0;
      updateOverlay();
    });
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || "");
        var idx = result.indexOf("base64,");
        resolve(idx >= 0 ? result.slice(idx + "base64,".length) : result);
      };
      reader.onerror = function () { reject(reader.error || new Error("Failed to read " + file.name)); };
      reader.readAsDataURL(file);
    });
  }

  function uploadFiles(files) {
    if (isDemo) {
      showToast("Demo – upload is not available in the demo.");
      return Promise.resolve();
    }
    showToast("Uploading " + files.length + " file(s) to /" + (currentPath || "") + "…");
    return Promise.all(files.map(function (file) {
      return readFileAsBase64(file).then(function (data) {
        return { name: file.name, data: data };
      });
    })).then(function (payload) {
      return apiPostJson("/api/editor/upload", { dir: currentPath, files: payload });
    }).then(function (res) {
      if (res && res.success) {
        var uploaded = 0, extracted = 0, errors = 0;
        (res.results || []).forEach(function (r) {
          if (r.error) errors++;
          else if (r.extracted) extracted++;
          else uploaded++;
        });
        var parts = [];
        if (uploaded) parts.push(uploaded + " uploaded");
        if (extracted) parts.push(extracted + " extracted");
        if (errors) parts.push(errors + " failed");
        showToast("Upload done – " + parts.join(", ") + ".");
        renderFileTree(currentPath, el("file-tree-list"));
        // The visible directory has already been refreshed. Defer the recursive
        // autocomplete index until the folder-jump control is actually used.
      } else {
        showToast((res && res.error) || "Upload failed.");
      }
    }).catch(function (err) {
      showToast("Upload failed: " + err.message);
    });
  }

  function initSelectionToolbar() {
    var selAll = el("editor-select-all");
    if (selAll) selAll.addEventListener("change", toggleSelectAll);
    function wire(id, fn) {
      var btn = el(id);
      if (btn) btn.addEventListener("click", fn);
    }
    wire("editor-toolbar-new-file", newUntitledFile);
    wire("editor-toolbar-new-folder", createFolder);
    wire("editor-toolbar-new-png", function () { createPng(); });
    wire("editor-toolbar-new-folder-with-items", createFolderWithItems);
    wire("editor-toolbar-archive", function () { archivePaths(); });
    wire("editor-toolbar-download", function () { downloadPaths(); });
    wire("editor-toolbar-move", function () { movePaths(); });
    wire("editor-toolbar-rename", function () { renamePaths(); });
    wire("editor-toolbar-duplicate", function () { duplicatePaths(); });
    wire("editor-toolbar-delete", function () { deletePaths(); });
    updateSelectionUI();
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
    // This includes naming/confirmation: repeated shortcuts must not replace the
    // active modal's resolver or start overlapping writes.
    if (applyInProgress || modalResolve || sessionEnded || closingSession) return;
    applyInProgress = true;
    updateApplyButton();
    return nameUntitledFiles().then(function (ready) {
      if (ready) return applyNamedChanges();
    }).catch(function (err) {
      showToast("Could not apply changes: " + err.message);
    }).finally(function () {
      applyInProgress = false;
      updateApplyButton();
    });
  }

  function captureNodeChanges() {
    if (nodeEditorActive && nodeSkriptPath && modifiedPaths.has(nodeSkriptPath)) {
      if (!openFiles[nodeSkriptPath]) openFiles[nodeSkriptPath] = { content: "", baseline: null, dirty: false, pending: false, externalConflict: false };
      openFiles[nodeSkriptPath].content = nodeGraphToSkriptText();
      openFiles[nodeSkriptPath].dirty = true;
    }
  }

  function applyNamedChanges() {
    captureNodeChanges();
    if (textureEditor) textureEditor.commitPending();
    var edits = [];
    modifiedPaths.forEach(function (path) {
      var state = openFiles[path];
      if (!state || !state.dirty) return;
      if (state.kind === "image") edits.push(imageEdit(path, state));
      else edits.push({ path: path, content: state.content });
    });
    if (edits.length === 0) return;
    var confirmed = edits.length > 1
      ? showModal("Apply changes to these " + edits.length + " files?", "Apply " + edits.length + " files", {
        files: edits.map(function (edit) { return edit.path; })
      })
      : Promise.resolve(true);
    return confirmed.then(function (ok) {
      if (!ok) return;
      return saveEdits(edits);
    });
  }

  /** A save request for a PNG: the flattened pixels as they are right now. */
  function imageEdit(path, state) {
    var doc = state.doc;
    return { path: path, kind: "image", stateId: doc.stateId, width: doc.width, height: doc.height, rgba: doc.composite() };
  }

  function acknowledgeImageEdit(edit, state, staged) {
    state.pending = !!staged;
    state.pendingBytes = staged ? edit.bytes : null;
    if (!staged) {
      state.baselineBytes = edit.bytes || null;
      state.isNew = false;
      state.session.baseline = { width: edit.width, height: edit.height, data: edit.rgba };
      if (textureEditor && textureEditor.currentSession() === state.session) textureEditor.setBaseline(state.session.baseline);
    }
    // Pixels painted after the snapshot was taken are still unsaved.
    state.savedStateId = edit.stateId;
    state.externalConflict = false;
    syncImageDirty(edit.path);
  }

  function acknowledgeEdits(edits, staged) {
    // The request owns a snapshot. Text entered after that snapshot is still
    // unsaved, even when its older version was successfully written or queued.
    captureNodeChanges();
    edits.forEach(function (edit) {
      var state = openFiles[edit.path];
      if (!state) return;
      if (isImageEdit(edit)) return acknowledgeImageEdit(edit, state, staged);
      if (!staged) state.baseline = edit.content;
      state.pending = !!staged;
      state.pendingContent = staged ? edit.content : null;
      state.externalConflict = false;
      state.dirty = state.content !== edit.content;
      if (state.dirty) modifiedPaths.add(edit.path);
      else modifiedPaths.delete(edit.path);
    });
    updateApplyButton();
  }

  function saveEdits(edits) {
    if (isDemo) {
      acknowledgeEdits(edits, false);
      // The active CodeMirror document already contains the saved text. Replacing
      // it with setValue() here would reset the cursor and scroll position.
      showToast("Changes applied (demo – not saved to server).");
      return;
    }
    var created = edits.some(function (edit) {
      var state = openFiles[edit.path];
      return state && (state.kind === "image" ? state.isNew : state.baseline === null);
    });
    return applyEdits(edits).then(function (res) {
      if (res.success) {
        acknowledgeEdits(edits, res.staged);
        if (created && !res.staged) renderFileTree(currentPath, el("file-tree-list"));
        // Keep the active CodeMirror document untouched so Ctrl+S / Apply Changes
        // preserves the user's cursor, selection, and viewport.
        // The plugin decides whether the write landed or is waiting on approval, so
        // prefer its message over the session's `trusted` flag, which may be stale.
        if (res.staged) showToast(res.message || "Edits queued. Run /sm applyedits in-game to apply (or /sm trusteditor to auto-apply).");
        else showToast(res.message || "Changes applied.");
      } else {
        showToast("Error: " + (res.message || "Unknown"));
      }
    }).catch(function (err) {
      showToast("Error: " + err.message);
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
        openFiles[newPath] = { content: defaultContent, baseline: null, dirty: true, pending: false, externalConflict: false };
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
      openFiles[newPath] = { content: defaultContent, baseline: null, dirty: true, pending: false, externalConflict: false };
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
        snapshotNote.textContent = "This session opened a specific file. Clean files automatically reload changes made outside the editor; local edits are protected from being overwritten.";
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
    initSelectionToolbar();
    initDropUpload();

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
    var modalInput = el("editor-modal-input");
    if (modalInput) modalInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.isComposing && modalConfirm) {
        e.preventDefault();
        modalConfirm.click();
      }
    });

    var initialPath = getPathFromHash();
    if (!isDemo && !initialPath && sessionBasePath && sessionBasePath.trim()) {
      initialPath = sessionBasePath.replace(/\\/g, "/").trim().replace(/\/+$/, "");
    }
    navigateTo(initialPath);
    el("editor-pane").classList.add("hidden");
    document.addEventListener("click", hideContextMenu);
    window.addEventListener("hashchange", function () {
      var p = getPathFromHash();
      if (p !== currentPath) navigateTo(p);
    });
  }

  // ——— Search in files (Ctrl+Shift+F) ———

  var globalFindState = null;

  function initGlobalFind() {
    var queryInput = el("editor-global-find-input");
    var replaceInput = el("editor-global-replace-input");
    if (queryInput) {
      queryInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          runGlobalFind();
        }
      });
    }
    if (replaceInput) {
      replaceInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey) e.preventDefault();
      });
    }
    var wire = function (id, fn) {
      var btn = el(id);
      if (btn) btn.addEventListener("click", fn);
    };
    wire("editor-global-find-go", runGlobalFind);
    wire("editor-global-find-case", toggleGlobalFindCase);
    wire("editor-global-replace-all", replaceGlobalAll);
    wire("editor-global-find-close", closeGlobalFind);
  }

  function openGlobalFind() {
    var panel = el("editor-global-find");
    if (!panel) return;
    globalFindState = {
      query: "",
      caseSensitive: false,
      files: [],
      resultCount: 0,
      truncated: false
    };
    panel.classList.remove("hidden");
    updateGlobalFindScope();
    var input = el("editor-global-find-input");
    // Pre-fill from the in-file find bar or the editor's current selection.
    if (input && !input.value) {
      var cm = getActiveEditor();
      var selection = cm ? cm.getSelection() : "";
      var existing = el("editor-find-input") ? el("editor-find-input").value : "";
      if (selection && selection.length <= 300 && selection.indexOf("\n") === -1) input.value = selection;
      else if (existing) input.value = existing;
    }
    if (input) { input.focus(); input.select(); }
    if (input && input.value) runGlobalFind();
  }

  function closeGlobalFind() {
    var panel = el("editor-global-find");
    if (panel) panel.classList.add("hidden");
    globalFindState = null;
  }

  function toggleGlobalFind() {
    if (globalFindState) {
      closeGlobalFind();
      return;
    }
    openGlobalFind();
  }

  function toggleGlobalFindCase() {
    if (!globalFindState) return;
    globalFindState.caseSensitive = !globalFindState.caseSensitive;
    var btn = el("editor-global-find-case");
    if (btn) {
      btn.classList.toggle("active", globalFindState.caseSensitive);
      btn.setAttribute("aria-pressed", globalFindState.caseSensitive ? "true" : "false");
    }
    if (globalFindState.query) runGlobalFind();
  }

  function updateGlobalFindScope() {
    var scope = el("editor-global-find-scope");
    if (scope) scope.textContent = "/" + (currentPath || "");
  }

  function setGlobalFindStatus(text, isError) {
    var status = el("editor-global-find-status");
    if (!status) return;
    status.textContent = text || "";
    status.classList.toggle("error", !!isError);
  }

  function runGlobalFind() {
    if (!globalFindState) return;
    var query = (el("editor-global-find-input") || {}).value || "";
    if (!query) {
      setGlobalFindStatus("Type something to search.");
      var results = el("editor-global-find-results");
      if (results) results.innerHTML = "";
      return;
    }
    if (isDemo) {
      setGlobalFindStatus("Demo – search is not available in the demo.", true);
      return;
    }
    globalFindState.query = query;
    updateGlobalFindScope();
    setGlobalFindStatus("Searching /" + (currentPath || "") + " …");
    apiPostJson("/api/editor/find", {
      dir: currentPath,
      query: query,
      caseSensitive: globalFindState.caseSensitive
    }).then(function (res) {
      if (!globalFindState) return;
      if (!res || res.success === false) {
        setGlobalFindStatus((res && res.error) || "Search failed.", true);
        return;
      }
      globalFindState.files = (res.files || []).filter(function (f) { return f.hits; });
      globalFindState.resultCount = res.count | 0;
      globalFindState.truncated = !!res.truncated;
      renderGlobalFindResults();
    }).catch(function (err) {
      setGlobalFindStatus("Search failed: " + err.message, true);
    });
  }

  /** Builds the flagged search row markup (used by the render step below). */
  function globalFindHitRow(fileRel, hit) {
    var lineText = hit.text || "";
    var col = hit.col | 0;
    var len = hit.len | 0;
    var before = lineText.slice(0, col);
    var match = lineText.substring(col, Math.min(col + len, lineText.length));
    var after = lineText.slice(col + match.length);
    var row = document.createElement("div");
    row.className = "editor-global-hit";
    var open = document.createElement("button");
    open.type = "button";
    open.className = "editor-global-hit-open";
    open.innerHTML =
      '<span class="editor-global-hit-line">' + (hit.line + 1) + "</span>" +
      '<span class="editor-global-hit-text">' +
      escapeHtml(before) + '<mark class="editor-global-mark">' + escapeHtml(match) + "</mark>" + escapeHtml(after) +
      "</span>";
    open.title = "Open this file at the match";
    open.addEventListener("click", function () {
      openGlobalHit(fileRel, hit);
    });
    var replace = document.createElement("button");
    replace.type = "button";
    replace.className = "editor-find-btn editor-find-action editor-global-hit-replace";
    replace.textContent = "Replace";
    replace.title = "Replace just this occurrence";
    replace.addEventListener("click", function () {
      replaceGlobalHit(fileRel, hit);
    });
    row.appendChild(open);
    row.appendChild(replace);
    return row;
  }

  function renderGlobalFindResults() {
    var container = el("editor-global-find-results");
    if (!container || !globalFindState) return;
    container.innerHTML = "";
    var summary = globalFindState.resultCount + " result" + (globalFindState.resultCount === 1 ? "" : "s") +
      " in " + globalFindState.files.length + " file" + (globalFindState.files.length === 1 ? "" : "s");
    if (globalFindState.truncated) summary += " (showing the first hits)";
    setGlobalFindStatus(summary, false);

    globalFindState.files.forEach(function (file) {
      var group = document.createElement("div");
      group.className = "editor-global-file";
      var head = document.createElement("div");
      head.className = "editor-global-file-head";
      var name = document.createElement("button");
      name.type = "button";
      name.className = "editor-global-file-name";
      name.textContent = file.path + "  (" + file.count + ")";
      name.title = "Open " + file.path;
      name.addEventListener("click", function () { openGlobalHit(file.path, file.hits[0]); });
      head.appendChild(name);
      var replaceFileBtn = document.createElement("button");
      replaceFileBtn.type = "button";
      replaceFileBtn.className = "editor-find-btn editor-find-action";
      replaceFileBtn.textContent = "Replace file";
      replaceFileBtn.title = "Replace every occurrence in this file";
      replaceFileBtn.addEventListener("click", function () { replaceGlobalFile(file.path); });
      head.appendChild(replaceFileBtn);
      group.appendChild(head);
      (file.hits || []).forEach(function (hit) {
        group.appendChild(globalFindHitRow(file.path, hit));
      });
      container.appendChild(group);
    });
  }

  function jumpToGlobalHit(relPath, hit) {
    var attempts = 0;
    var tryJump = function () {
      var ta = el("editor-content");
      var cm = getActiveEditor();
      if (cm && ta.dataset.path === relPath) {
        var at = function (ch) { return { line: hit.line, ch: ch }; };
        var from = at(hit.col | 0);
        var to = at((hit.col | 0) + (hit.len | 0));
        cm.setCursor(from);
        cm.setSelection(from, to);
        cm.scrollIntoView({ from: from, to: to }, 100);
        cm.focus();
        return;
      }
      if (attempts++ < 25) setTimeout(tryJump, 80);
    };
    openFile(relPath);
    tryJump();
  }

  function openGlobalHit(relPath, hit) {
    if (!hit) return;
    jumpToGlobalHit(relPath, hit);
  }

  function globalReplaceWith() {
    var input = el("editor-global-replace-input");
    return input ? input.value : "";
  }

  function replaceGlobalHit(relPath, hit) {
    if (!globalFindState) return;
    if (isDemo) {
      showToast("Demo – replace is not available in the demo.");
      return;
    }
    var full = (hit.text || "").substring(hit.col | 0, (hit.col | 0) + (hit.len | 0));
    if (full.length < (hit.len | 0)) full = globalFindState.query;
    apiPostJson("/api/editor/replace-one", {
      path: relPath,
      line: hit.line,
      start: hit.col | 0,
      end: (hit.col | 0) + (hit.len | 0),
      expect: full,
      replaceWith: globalReplaceWith()
    }).then(function (res) {
      if (!res || res.success === false) {
        showToast((res && res.error) || "Replace failed.");
      } else {
        showToast("Replaced 1 occurrence.");
        invalidateOpenPaths([relPath]);
        runGlobalFind();
      }
    }).catch(function (err) {
      showToast("Replace failed: " + err.message);
    });
  }

  function replaceGlobalFile(relPath) {
    if (!globalFindState) return;
    if (isDemo) {
      showToast("Demo – replace is not available in the demo.");
      return;
    }
    apiPostJson("/api/editor/replace-all", {
      path: relPath,
      query: globalFindState.query,
      replaceWith: globalReplaceWith()
    }).then(function (res) {
      var count = res && res.count ? res.count : 0;
      if (!res || res.success === false) {
        showToast((res && res.error) || "Replace failed.");
      } else if (count === 0) {
        showToast("No occurrences left in " + baseName(relPath) + ".");
      } else {
        showToast("Replaced " + count + " occurrence(s) in " + baseName(relPath) + ".");
      }
      invalidateOpenPaths([relPath]);
      runGlobalFind();
    }).catch(function (err) {
      showToast("Replace failed: " + err.message);
    });
  }

  function replaceGlobalAll() {
    if (!globalFindState) return;
    if (isDemo) {
      showToast("Demo – replace is not available in the demo.");
      return;
    }
    var files = globalFindState.files.filter(function (f) { return (f.count | 0) > 0; });
    if (files.length === 0) {
      showToast("Nothing to replace.");
      return;
    }
    var replaceWith = globalReplaceWith();
    var totalHits = 0;
    files.forEach(function (f) { totalHits += f.count | 0; });
    showModal(
      "Replace " + totalHits + " occurrence(s) of \u201C" + globalFindState.query + "\u201D with \u201C" +
      (replaceWith || "(nothing)") + "\u201D in " + files.length + " file(s)?",
      "Replace"
    ).then(function (confirmed) {
      if (!confirmed) return;
      var pathsChanged = [];
      var index = 0;
      var failures = 0;
      setGlobalFindStatus("Replacing …");
      var next = function () {
        if (index >= files.length) {
          updateGlobalFindScope();
          if (failures) showToast(files.length - failures + " file(s) updated, " + failures + " failed.");
          else showToast("Replaced in " + pathsChanged.length + " file(s).");
          invalidateOpenPaths(pathsChanged);
          runGlobalFind();
          return;
        }
        var file = files[index++];
        apiPostJson("/api/editor/replace-all", {
          path: file.path,
          query: globalFindState.query,
          replaceWith: replaceWith
        }).then(function (res) {
          if (!res || res.success === false) { failures++; }
          else if ((res.count | 0) > 0) { pathsChanged.push(file.path); }
        }).catch(function () { failures++; }).then(next);
      };
      next();
    });
  }

  function init() {
    if (!parseUrl()) return;
    var sessionBlock = el("editor-session");
    var workspace = el("editor-workspace");
    var landing = el("editor-landing");
    if (!sessionBlock && !workspace) return;

    landing && landing.classList.add("hidden");

    var applyBtn = el("editor-apply-btn");
    if (applyBtn) applyBtn.addEventListener("click", doApply);
    var closeBtn = el("editor-close-session");
    if (closeBtn) closeBtn.addEventListener("click", closeEditorSession);
    initFindBar();
    initGlobalFind();
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        if (modalResolve) {
          e.preventDefault();
          var resolve = modalResolve;
          hideModal();
          resolve(false);
          return;
        }
        if (globalFindState) {
          e.preventDefault();
          closeGlobalFind();
          return;
        }
        if (findState) {
          e.preventDefault();
          closeFind();
          return;
        }
      }
      // Drawing shortcuts while a texture is open (never while a dialog is waiting for an answer).
      if (!modalResolve && textureEditor && textureEditor.isOpen() && textureEditor.handleKeydown(e)) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        toggleGlobalFind();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "f") {
        var cm = getActiveEditor();
        if (cm && cm.hasFocus()) {
          e.preventDefault();
          openFind("find");
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "h") {
        var cm2 = getActiveEditor();
        if (cm2 && cm2.hasFocus()) {
          e.preventDefault();
          openFind("replace");
          return;
        }
      }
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
    document.addEventListener("keyup", function (e) {
      if (textureEditor) textureEditor.handleKeyup(e);
    });
    document.addEventListener("paste", function (e) {
      if (!modalResolve && textureEditor && textureEditor.isOpen()) textureEditor.handlePaste(e);
    });
    window.addEventListener("blur", function () {
      if (textureEditor) textureEditor.resetKeys();
    });
    // Unsaved work lives only in this tab; ask before a reload or close throws it away.
    window.addEventListener("beforeunload", function (e) {
      if (!modifiedPaths.size) return;
      e.preventDefault();
      e.returnValue = "";
    });
    window.addEventListener("focus", function () { if (!sessionEnded) { refreshCurrentFile(true); checkSessionStatus(); } });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && !sessionEnded) { refreshCurrentFile(true); checkSessionStatus(); }
    });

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

    try {
      if (window.sessionStorage.getItem("sm.closed." + token) === "1") { showSessionEnded(true); return; }
    } catch (_) {}
    loadSession().then(function (data) {
      if (sessionEnded) return;
      sessionOpenPath = data.openPath || null;
      initWorkspace();
      if (data.openPath) openFile(data.openPath);
      if (typeof window.setInterval === "function") sessionStatusTimer = window.setInterval(function () {
        if (!document.hidden) checkSessionStatus();
      }, 15000);
    }).catch(function (err) {
      if (sessionEnded) return;
      if (sessionBlock) {
        sessionBlock.classList.remove("hidden");
        var tokenEl = sessionBlock.querySelector("#session-token, .token-badge");
        if (tokenEl) tokenEl.textContent = token;
        var help = sessionBlock.querySelector(".help-text:not(.hidden)");
        if (help) help.innerHTML = "Session invalid or expired. Run <code>/sm editor</code> in-game to get a new link. <br><small>" + escapeHtml(err.message) + "</small>";
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
