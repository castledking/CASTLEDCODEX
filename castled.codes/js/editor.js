/**
 * ServerManager web editor – file tree, text editor, apply changes.
 * Real session: /editor/<token>?server=host:port
 * Demo: /editor/demo – loads tree from /demo/manifest.json (your demo/ folder); Apply is visual-only.
 */
(function () {
  "use strict";

  var token = null;
  var server = null;
  var apiBase = null;
  var trusted = false;
  var isDemo = false;
  var demoManifest = null;  // { tree: { "": { folders, files }, ... }, content: { "path": "..." } }
  var currentPath = "";
  var openFiles = {};
  var modifiedPaths = new Set();

  var FALLBACK_TREE = { "": { folders: ["GriefPreventionData", "LuckPerms", "Skript"], files: [] }, "GriefPreventionData": { folders: ["ClaimData"], files: ["config.yml", "messages.yml"] }, "GriefPreventionData/ClaimData": { folders: [], files: [] }, "LuckPerms": { folders: [], files: ["config.yml"] }, "Skript": { folders: ["scripts"], files: ["config.yml"] }, "Skript/scripts": { folders: [], files: ["example.sk"] } };
  var FALLBACK_CONTENT = { "GriefPreventionData/config.yml": "# GriefPrevention config (demo)\n# Add your own files under demo/plugins/ and run npm run build-demo\n", "LuckPerms/config.yml": "# LuckPerms (demo)\n", "Skript/config.yml": "# Skript (demo)\n", "Skript/scripts/example.sk": "on join:\n    send \"Welcome!\" to player\n" };

  var el = function (id) { return document.getElementById(id); };
  var $$ = function (sel, root) { return Array.from((root || document).querySelectorAll(sel)); };

  function parseUrl() {
    var path = window.location.pathname.replace(/\/$/, "");
    var match = path.match(/^\/editor\/([a-zA-Z0-9]+)$/);
    if (!match) return false;
    token = match[1];
    if (token === "demo") {
      isDemo = true;
      trusted = true;
      return true;
    }
    var params = new URLSearchParams(window.location.search);
    server = params.get("server") || "";
    if (!server) return false;
    apiBase = "http://" + server.replace(/^https?:\/\//, "");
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
    var fallback = FALLBACK_TREE[key];
    if (fallback) return { folders: fallback.folders || [], files: fallback.files || [] };
    return { folders: [], files: [] };
  }

  function getDemoFileContent(path) {
    if (demoManifest && demoManifest.content && demoManifest.content[path] !== undefined)
      return demoManifest.content[path];
    if (FALLBACK_CONTENT[path]) return FALLBACK_CONTENT[path];
    return "# Demo – no content for " + path + "\n# Add files under demo/plugins/ and run npm run build-demo to refresh.";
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
      return data;
    });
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

  function renderFileTree(path, container) {
    container.innerHTML = "<span class=\"file-tree-loading\">Loading…</span>";
    loadFiles(path).then(function (data) {
      container.innerHTML = "";
      var folders = data.folders || [];
      var files = data.files || [];
      folders.forEach(function (name) {
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-folder";
        row.dataset.path = (path ? path + "/" : "") + name;
        row.innerHTML = "<span class=\"file-tree-icon\">📁</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        row.addEventListener("click", function () { navigateTo((path ? path + "/" : "") + name); });
        container.appendChild(row);
      });
      files.forEach(function (name) {
        var row = document.createElement("div");
        row.className = "file-tree-row file-tree-file";
        var relPath = (path ? path + "/" : "") + name;
        row.dataset.path = relPath;
        row.innerHTML = "<span class=\"file-tree-icon\">📄</span><span class=\"file-tree-name\">" + escapeHtml(name) + "</span>";
        row.addEventListener("click", function () { openFile(relPath); });
        row.addEventListener("contextmenu", function (e) { e.preventDefault(); });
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

  function navigateTo(path) {
    currentPath = path;
    var breadcrumb = el("editor-breadcrumb");
    if (breadcrumb) {
      var parts = path ? path.split("/") : [];
      breadcrumb.innerHTML = "<span class=\"breadcrumb-item\" data-path=\"\">plugins</span>";
      parts.forEach(function (p, i) {
        var sub = parts.slice(0, i + 1).join("/");
        breadcrumb.innerHTML += " <span class=\"breadcrumb-sep\">/</span> <span class=\"breadcrumb-item\" data-path=\"" + escapeHtml(sub) + "\">" + escapeHtml(p) + "</span>";
      });
      $$(".breadcrumb-item", breadcrumb).forEach(function (span) {
        span.addEventListener("click", function () { navigateTo(span.dataset.path || ""); });
      });
    }
    renderFileTree(path, el("file-tree-list"));
  }

  function openFile(relPath) {
    if (openFiles[relPath]) {
      showEditorContent(relPath, openFiles[relPath].content);
      el("editor-path").textContent = relPath;
      el("editor-pane").classList.remove("hidden");
      return;
    }
    el("editor-path").textContent = relPath;
    el("editor-content").value = "Loading…";
    el("editor-pane").classList.remove("hidden");
    loadFile(relPath).then(function (content) {
      openFiles[relPath] = { content: content, dirty: false };
      showEditorContent(relPath, content);
    }).catch(function (err) {
      el("editor-content").value = "# Error loading file\n" + err.message;
    });
  }

  function showEditorContent(relPath, content) {
    var ta = el("editor-content");
    ta.value = content;
    ta.dataset.path = relPath;
    ta.oninput = function () {
      if (!openFiles[relPath]) return;
      openFiles[relPath].dirty = true;
      openFiles[relPath].content = ta.value;
      modifiedPaths.add(relPath);
      updateApplyButton();
    };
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

  function hideContextMenu() {
    var menu = el("editor-context-menu");
    if (menu) menu.classList.add("hidden");
  }

  function doApply() {
    var edits = [];
    modifiedPaths.forEach(function (path) {
      var state = openFiles[path];
      if (state && state.dirty) edits.push({ path: path, content: state.content });
    });
    if (edits.length === 0) return;
    if (isDemo) {
      edits.forEach(function (e) {
        var s = openFiles[e.path];
        if (s) s.dirty = false;
        modifiedPaths.delete(e.path);
      });
      updateApplyButton();
      showToast("Demo – edits are visual only; the demo directory is not modified.");
      return;
    }
    var btn = el("editor-apply-btn");
    if (btn) btn.disabled = true;
    apiPost("/api/editor/apply", { edits: edits }).then(function (res) {
      if (res.success) {
        edits.forEach(function (e) {
          var s = openFiles[e.path];
          if (s) s.dirty = false;
          modifiedPaths.delete(e.path);
        });
        updateApplyButton();
        // The plugin decides whether the write landed or is waiting on approval.
        if (res.staged || res.pendingApproval) showToast(res.message || "Edits queued. Run /sm applyedits in-game to apply.");
        else showToast(res.message || "Changes applied.");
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

  function initWorkspace() {
    var sessionBlock = el("editor-session");
    var workspace = el("editor-workspace");
    var trustBanner = el("editor-trust-banner");
    if (!workspace) return;
    if (sessionBlock) sessionBlock.classList.add("hidden");
    workspace.classList.remove("hidden");
    if (trustBanner) {
      if (trusted) trustBanner.classList.add("hidden");
      else {
        trustBanner.classList.remove("hidden");
        var cmd = trustBanner.querySelector(".trust-command");
        if (cmd) cmd.textContent = "/sm trusteditor " + token;
      }
    }
    navigateTo("");
    if (el("editor-pane")) el("editor-pane").classList.add("hidden");
    document.addEventListener("click", hideContextMenu);
    var applyBtn = el("editor-apply-btn");
    if (applyBtn) applyBtn.addEventListener("click", doApply);
  }

  function init() {
    if (!parseUrl()) return;
    var sessionBlock = el("editor-session");
    var workspace = el("editor-workspace");
    var landing = el("editor-landing");
    if (!workspace) return;

    landing && landing.classList.add("hidden");
    if (isDemo) {
      sessionBlock && sessionBlock.classList.add("hidden");
      var trustBanner = el("editor-trust-banner");
      if (trustBanner) {
        trustBanner.classList.remove("hidden");
        trustBanner.innerHTML = "<span>This is a <strong>demo</strong> – file tree from <code>demo/manifest.json</code>. Edits are visual only; Apply does not modify the demo directory.</span>";
      }
      loadDemoManifest().then(function () {
        initWorkspace();
      }).catch(function () {
        initWorkspace();
      });
      return;
    }
    sessionBlock && sessionBlock.classList.remove("hidden");
    if (sessionBlock) {
      var tokenEl = sessionBlock.querySelector("#session-token, .token-badge");
      if (tokenEl) tokenEl.textContent = token;
    }
    loadSession().then(initWorkspace).catch(function (err) {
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
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
