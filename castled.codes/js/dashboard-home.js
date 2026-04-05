(function () {
  "use strict";

  if (document.body.getAttribute("data-dashboard-route") !== "home") return;

  var STORAGE_KEY = "castled.dashboard.home.v1";
  var DEFAULT_STATE = {
    showClock: true,
    groups: [
      {
        id: "group-core",
        name: "Core",
        color: "#173a56",
        opacity: 0.84,
        image: "",
        links: [
          { id: "link-github", name: "GitHub", url: "https://github.com/" },
          { id: "link-discord", name: "Discord", url: "https://discord.com/channels/@me" },
          { id: "link-panel", name: "Panel", url: "https://panel.survivalfun.net/" },
        ],
      },
      {
        id: "group-publish",
        name: "Publish",
        color: "#4d2b57",
        opacity: 0.8,
        image: "",
        links: [
          { id: "link-castled", name: "castled.codes", url: "https://castled.codes/" },
          { id: "link-audio", name: "Audio", url: "https://audio.castled.codes/" },
          { id: "link-video", name: "Video", url: "https://video.castled.codes/" },
          { id: "link-banner", name: "Banner", url: "https://banner.castled.codes/" },
        ],
      },
    ],
  };

  var alertEl = document.getElementById("dashboard-alert");
  var groupsEl = document.getElementById("dashboard-home-groups");
  var addGroupBtn = document.getElementById("dashboard-home-add-group-btn");
  var clockToggleBtn = document.getElementById("dashboard-clock-toggle-btn");
  var clockCard = document.getElementById("dashboard-home-clock-card");
  var clockTimeEl = document.getElementById("dashboard-home-clock");
  var clockDateEl = document.getElementById("dashboard-home-date");
  var linkMenu = document.getElementById("dashboard-link-menu");
  var groupMenu = document.getElementById("dashboard-group-menu");
  var modalEl = document.getElementById("dashboard-home-modal");
  var modalForm = document.getElementById("dashboard-home-form");
  var modalKicker = document.getElementById("dashboard-home-modal-kicker");
  var modalTitle = document.getElementById("dashboard-home-modal-title");
  var modeInput = document.getElementById("dashboard-home-form-mode");
  var groupIdInput = document.getElementById("dashboard-home-form-group-id");
  var linkIdInput = document.getElementById("dashboard-home-form-link-id");
  var cancelBtn = document.getElementById("dashboard-home-cancel-btn");
  var groupFields = document.getElementById("dashboard-home-group-fields");
  var linkFields = document.getElementById("dashboard-home-link-fields");
  var groupNameInput = document.getElementById("dashboard-home-group-name");
  var groupColorInput = document.getElementById("dashboard-home-group-color");
  var groupOpacityInput = document.getElementById("dashboard-home-group-opacity");
  var groupOpacityValue = document.getElementById("dashboard-home-group-opacity-value");
  var groupImageInput = document.getElementById("dashboard-home-group-image");
  var linkNameInput = document.getElementById("dashboard-home-link-name");
  var linkUrlInput = document.getElementById("dashboard-home-link-url");
  var linkIconFileInput = document.getElementById("dashboard-home-link-icon-file");
  var linkIconRemoveBtn = document.getElementById("dashboard-home-link-icon-remove-btn");
  var linkIconFallback = document.getElementById("dashboard-home-link-icon-fallback");
  var linkIconImage = document.getElementById("dashboard-home-link-icon-image");

  var state = loadState();
  var activeLinkMenu = null;
  var activeGroupMenu = null;
  var draggedGroupId = null;
  var draggedGroupOriginIndex = null;
  var dropInsertionIndex = null;
  var dropMarker = null;
  var draggedLinkId = null;
  var draggedLinkGroupId = null;
  var draggedLinkOriginIndex = null;
  var linkDropTarget = null;
  var linkDropMarker = null;
  var pendingLinkIcon = "";

  function showAlert(message, tone) {
    if (!alertEl) return;
    if (!message) {
      alertEl.hidden = true;
      alertEl.textContent = "";
      alertEl.className = "dashboard-alert";
      return;
    }

    alertEl.hidden = false;
    alertEl.textContent = message;
    alertEl.className = "dashboard-alert" + (tone ? " is-" + tone : "");
  }

  function uid(prefix) {
    return prefix + "-" + Math.random().toString(36).slice(2, 10);
  }

  function cloneDefaultState() {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }

  function normalizeUrl(value) {
    var url = String(value || "").trim();
    if (!url) return "";
    if (/^(https?:|mailto:)/i.test(url)) return url;
    if (url.charAt(0) === "/") return url;
    return "https://" + url.replace(/^\/+/, "");
  }

  function shouldOpenInSameTab(linkUrl) {
    try {
      var normalized = normalizeUrl(linkUrl);
      if (!normalized || /^mailto:/i.test(normalized)) return false;

      var resolved = new URL(normalized, window.location.origin);
      return (
        resolved.origin === window.location.origin &&
        /^\/dashboard(?:\/|$)/.test(resolved.pathname)
      );
    } catch (_error) {
      return false;
    }
  }

  function sanitizeText(value, fallback) {
    var trimmed = String(value || "").trim();
    return trimmed || fallback;
  }

  function normalizeState(raw) {
    var fallback = cloneDefaultState();
    if (!raw || typeof raw !== "object") return fallback;

    return {
      showClock: raw.showClock !== false,
      groups: Array.isArray(raw.groups) && raw.groups.length ? raw.groups.map(function (group, index) {
        var fallbackGroup = fallback.groups[index % fallback.groups.length];
        var links = Array.isArray(group.links) ? group.links.map(function (link) {
          return {
            id: sanitizeText(link.id, uid("link")),
            name: sanitizeText(link.name, "Untitled"),
            url: normalizeUrl(link.url),
            icon: String(link.icon || "").trim(),
          };
        }).filter(function (link) {
          return link.url;
        }) : [];

        return {
          id: sanitizeText(group.id, uid("group")),
          name: sanitizeText(group.name, fallbackGroup ? fallbackGroup.name : "New group"),
          color: /^#[0-9a-f]{6}$/i.test(String(group.color || "")) ? group.color : (fallbackGroup ? fallbackGroup.color : "#173a56"),
          opacity: Math.min(1, Math.max(0.2, Number(group.opacity || 0.82))),
          image: String(group.image || "").trim(),
          links: links,
        };
      }) : fallback.groups,
    };
  }

  function loadState() {
    try {
      return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY)));
    } catch (_error) {
      return cloneDefaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function hexToRgba(hex, alpha) {
    var normalized = String(hex || "").replace("#", "");
    if (normalized.length !== 6) return "rgba(23, 58, 86, " + alpha + ")";
    var r = parseInt(normalized.slice(0, 2), 16);
    var g = parseInt(normalized.slice(2, 4), 16);
    var b = parseInt(normalized.slice(4, 6), 16);
    return "rgba(" + r + ", " + g + ", " + b + ", " + alpha + ")";
  }

  function getGroup(groupId) {
    return state.groups.find(function (group) {
      return group.id === groupId;
    }) || null;
  }

  function getLink(group, linkId) {
    if (!group) return null;
    return group.links.find(function (link) {
      return link.id === linkId;
    }) || null;
  }

  function hideMenu(menu) {
    if (!menu) return;
    menu.hidden = true;
    menu.style.left = "";
    menu.style.top = "";
  }

  function hideMenus() {
    activeLinkMenu = null;
    activeGroupMenu = null;
    hideMenu(linkMenu);
    hideMenu(groupMenu);
  }

  function placeMenu(menu, x, y) {
    if (!menu) return;
    menu.hidden = false;
    var width = menu.offsetWidth || 180;
    var height = menu.offsetHeight || 160;
    var clampedX = Math.min(x, window.scrollX + window.innerWidth - width - 16);
    var clampedY = Math.min(y, window.scrollY + window.innerHeight - height - 16);
    menu.style.left = Math.max(window.scrollX + 12, clampedX) + "px";
    menu.style.top = Math.max(window.scrollY + 12, clampedY) + "px";
  }

  function iconLabelFor(link) {
    var text = sanitizeText(link.name, "Link");
    var hostname = "";
    try {
      hostname = new URL(normalizeUrl(link.url)).hostname.replace(/^www\./, "");
    } catch (_error) {
      hostname = "";
    }

    if (hostname) {
      return hostname.split(".")[0].slice(0, 2).toUpperCase();
    }
    return text.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "GO";
  }

  function faviconUrlFor(linkUrl) {
    try {
      var url = new URL(normalizeUrl(linkUrl));
      return "https://www.google.com/s2/favicons?domain=" + encodeURIComponent(url.hostname) + "&sz=64";
    } catch (_error) {
      return "";
    }
  }

  function renderLinkIconPreview(name) {
    if (!linkIconFallback || !linkIconImage) return;

    linkIconFallback.textContent = iconLabelFor({ name: name || "GO", url: "" });
    if (pendingLinkIcon) {
      linkIconImage.src = pendingLinkIcon;
      linkIconImage.hidden = false;
      linkIconFallback.hidden = true;
    } else {
      linkIconImage.src = "";
      linkIconImage.hidden = true;
      linkIconFallback.hidden = false;
    }
  }

  function renderClock() {
    if (!clockToggleBtn || !clockCard) return;
    clockCard.hidden = !state.showClock;
    clockToggleBtn.textContent = state.showClock ? "Hide clock" : "Show clock";
  }

  function updateClock() {
    if (!clockTimeEl || !clockDateEl || !state.showClock) return;

    var now = new Date();
    clockTimeEl.textContent = new Intl.DateTimeFormat([], {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    }).format(now);
    clockDateEl.textContent = new Intl.DateTimeFormat([], {
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(now);
  }

  function buildEmptyState() {
    var empty = document.createElement("section");
    empty.className = "dashboard-home-empty";

    var title = document.createElement("h2");
    title.textContent = "No groups yet";
    empty.appendChild(title);

    var copy = document.createElement("p");
    copy.textContent = "Create your first dock group and start pinning links for quick jumps.";
    empty.appendChild(copy);

    var button = document.createElement("button");
    button.type = "button";
    button.className = "dashboard-tool-btn";
    button.textContent = "Create first group";
    button.addEventListener("click", function () {
      openGroupModal(null);
    });
    empty.appendChild(button);

    return empty;
  }

  function buildLinkButton(group, link) {
    var anchor = document.createElement("a");
    anchor.className = "dashboard-home-link";
    anchor.href = normalizeUrl(link.url);
    if (shouldOpenInSameTab(link.url)) {
      anchor.removeAttribute("target");
      anchor.removeAttribute("rel");
    } else {
      anchor.target = "_blank";
      anchor.rel = "noopener";
    }
    anchor.draggable = true;
    anchor.dataset.groupId = group.id;
    anchor.dataset.linkId = link.id;
    anchor.title = link.name;

    var icon = document.createElement("span");
    icon.className = "dashboard-home-link-icon";
    var iconSource = link.icon || faviconUrlFor(link.url);
    if (iconSource) {
      var image = document.createElement("img");
      image.className = "dashboard-home-link-icon-image";
      image.src = iconSource;
      image.alt = "";
      image.addEventListener("error", function () {
        image.remove();
        icon.textContent = iconLabelFor(link);
      }, { once: true });
      icon.appendChild(image);
    } else {
      icon.textContent = iconLabelFor(link);
    }
    anchor.appendChild(icon);

    var label = document.createElement("span");
    label.className = "dashboard-home-link-label";
    label.textContent = link.name;
    anchor.appendChild(label);

    return anchor;
  }

  function buildGroupCard(group) {
    var itemCount = Math.max(group.links.length, 1);
    var columns = Math.max(1, Math.min(itemCount, 6));
    var card = document.createElement("section");
    card.className = "dashboard-home-group";
    card.dataset.groupId = group.id;
    card.style.setProperty("--group-columns", String(columns));
    card.style.setProperty("--group-tint", hexToRgba(group.color, group.opacity));
    card.style.setProperty("--group-accent", group.color);
    if (group.image) {
      card.style.setProperty("--group-image", 'url("' + group.image.replace(/"/g, "%22") + '")');
      card.classList.add("has-image");
    } else {
      card.style.removeProperty("--group-image");
    }

    var head = document.createElement("header");
    head.className = "dashboard-home-group-head";

    var titleWrap = document.createElement("div");
    var title = document.createElement("h2");
    title.textContent = group.name;
    titleWrap.appendChild(title);

    var meta = document.createElement("p");
    meta.className = "dashboard-home-group-meta";
    meta.textContent = group.links.length + (group.links.length === 1 ? " link" : " links");
    titleWrap.appendChild(meta);
    head.appendChild(titleWrap);

    var controls = document.createElement("div");
    controls.className = "dashboard-home-group-controls";

    var dragBtn = document.createElement("button");
    dragBtn.type = "button";
    dragBtn.className = "dashboard-home-group-drag";
    dragBtn.dataset.groupDrag = group.id;
    dragBtn.draggable = true;
    dragBtn.setAttribute("aria-label", "Drag to rearrange " + group.name);

    for (var dotIndex = 0; dotIndex < 6; dotIndex += 1) {
      var dot = document.createElement("span");
      dot.className = "dashboard-home-group-drag-dot";
      dragBtn.appendChild(dot);
    }

    controls.appendChild(dragBtn);

    var manageBtn = document.createElement("button");
    manageBtn.type = "button";
    manageBtn.className = "dashboard-home-group-manage";
    manageBtn.dataset.groupMenuTrigger = group.id;
    manageBtn.setAttribute("aria-label", "Manage " + group.name);
    manageBtn.textContent = "✎";
    controls.appendChild(manageBtn);

    var addLinkBtn = document.createElement("button");
    addLinkBtn.type = "button";
    addLinkBtn.className = "dashboard-home-group-add";
    addLinkBtn.dataset.addLink = group.id;
    addLinkBtn.setAttribute("aria-label", "Add link to " + group.name);
    addLinkBtn.textContent = "+";
    controls.appendChild(addLinkBtn);
    head.appendChild(controls);

    card.appendChild(head);

    var dock = document.createElement("div");
    dock.className = "dashboard-home-dock";
    dock.dataset.groupId = group.id;
    group.links.forEach(function (link) {
      dock.appendChild(buildLinkButton(group, link));
    });
    card.appendChild(dock);

    return card;
  }

  function renderGroups() {
    if (!groupsEl) return;

    groupsEl.innerHTML = "";

    if (!state.groups.length) {
      groupsEl.appendChild(buildEmptyState());
      return;
    }

    state.groups.forEach(function (group) {
      groupsEl.appendChild(buildGroupCard(group));
    });
  }

  function render() {
    renderClock();
    renderGroups();
  }

  function getGroupCards() {
    if (!groupsEl) return [];
    return Array.prototype.slice.call(groupsEl.querySelectorAll(".dashboard-home-group"));
  }

  function getDockLinks(dock) {
    if (!dock) return [];
    return Array.prototype.slice.call(dock.querySelectorAll(".dashboard-home-link"));
  }

  function getNextDockLink(linkNode) {
    var sibling = linkNode ? linkNode.nextElementSibling : null;
    while (sibling && !sibling.classList.contains("dashboard-home-link")) {
      sibling = sibling.nextElementSibling;
    }
    return sibling;
  }

  function getNextGroupCard(card) {
    var sibling = card ? card.nextElementSibling : null;
    while (sibling && !sibling.classList.contains("dashboard-home-group")) {
      sibling = sibling.nextElementSibling;
    }
    return sibling;
  }

  function removeDropMarker() {
    if (dropMarker && dropMarker.parentNode) {
      dropMarker.parentNode.removeChild(dropMarker);
    }
    dropInsertionIndex = null;
  }

  function clearDockDropHighlights() {
    Array.prototype.forEach.call(document.querySelectorAll(".dashboard-home-dock.is-link-drop-active"), function (dock) {
      dock.classList.remove("is-link-drop-active");
    });
  }

  function removeLinkDropMarker() {
    if (linkDropMarker && linkDropMarker.parentNode) {
      linkDropMarker.parentNode.removeChild(linkDropMarker);
    }
    clearDockDropHighlights();
    linkDropTarget = null;
  }

  function ensureDropMarker(width, height) {
    if (!dropMarker) {
      dropMarker = document.createElement("div");
      dropMarker.className = "dashboard-home-drop-marker";
      dropMarker.innerHTML = '<span class="dashboard-home-drop-marker-copy">Drop here</span>';
    }

    if (width) dropMarker.style.width = Math.round(width) + "px";
    if (height) dropMarker.style.minHeight = Math.round(height) + "px";
    return dropMarker;
  }

  function ensureLinkDropMarker(width, height) {
    if (!linkDropMarker) {
      linkDropMarker = document.createElement("div");
      linkDropMarker.className = "dashboard-home-link-drop-marker";
      linkDropMarker.innerHTML = '<span class="dashboard-home-link-drop-marker-copy">Drop link here</span>';
    }

    if (width) linkDropMarker.style.width = Math.round(width) + "px";
    if (height) linkDropMarker.style.minHeight = Math.round(height) + "px";
    return linkDropMarker;
  }

  function computeInsertionIndex(referenceNode) {
    var cards = getGroupCards();
    var sourceIndex = state.groups.findIndex(function (group) {
      return group.id === draggedGroupId;
    });

    if (sourceIndex < 0) return null;

    var insertionIndex = referenceNode ? cards.indexOf(referenceNode) : cards.length;
    if (insertionIndex < 0) return null;
    if (sourceIndex < insertionIndex) insertionIndex -= 1;
    return insertionIndex;
  }

  function placeDropMarker(referenceNode) {
    if (!groupsEl || !draggedGroupId) return;

    var insertionIndex = computeInsertionIndex(referenceNode);
    if (insertionIndex === null || insertionIndex === draggedGroupOriginIndex) {
      removeDropMarker();
      return;
    }

    var sourceCard = groupsEl.querySelector('.dashboard-home-group[data-group-id="' + draggedGroupId + '"]');
    var marker = ensureDropMarker(sourceCard ? sourceCard.offsetWidth : 280, sourceCard ? sourceCard.offsetHeight : 180);

    if (referenceNode) {
      groupsEl.insertBefore(marker, referenceNode);
    } else {
      groupsEl.appendChild(marker);
    }

    dropInsertionIndex = insertionIndex;
  }

  function computeLinkInsertionIndex(dock, referenceNode) {
    if (!dock) return null;

    var targetGroupId = dock.getAttribute("data-group-id");
    var targetGroup = getGroup(targetGroupId);
    if (!targetGroup) return null;

    var linkNodes = getDockLinks(dock);
    var insertionIndex = referenceNode ? linkNodes.indexOf(referenceNode) : linkNodes.length;
    if (insertionIndex < 0) return null;

    if (targetGroupId === draggedLinkGroupId && draggedLinkOriginIndex !== null && draggedLinkOriginIndex < insertionIndex) {
      insertionIndex -= 1;
    }

    return Math.max(0, insertionIndex);
  }

  function placeLinkDropMarker(dock, referenceNode) {
    if (!dock || !draggedLinkId) return;

    var targetGroupId = dock.getAttribute("data-group-id");
    var insertionIndex = computeLinkInsertionIndex(dock, referenceNode);

    if (
      !targetGroupId ||
      insertionIndex === null ||
      (targetGroupId === draggedLinkGroupId && insertionIndex === draggedLinkOriginIndex)
    ) {
      removeLinkDropMarker();
      return;
    }

    clearDockDropHighlights();
    dock.classList.add("is-link-drop-active");

    var sourceLink = groupsEl.querySelector('.dashboard-home-link[data-link-id="' + draggedLinkId + '"]');
    var marker = ensureLinkDropMarker(sourceLink ? sourceLink.offsetWidth : 98, sourceLink ? sourceLink.offsetHeight : 112);

    if (referenceNode) {
      dock.insertBefore(marker, referenceNode);
    } else {
      dock.appendChild(marker);
    }

    linkDropTarget = {
      groupId: targetGroupId,
      insertionIndex: insertionIndex,
    };
  }

  function resolveReferenceNodeFromPointer(clientX, clientY) {
    var cards = getGroupCards();
    var targetCard = document.elementFromPoint(clientX, clientY);
    targetCard = targetCard && targetCard.closest(".dashboard-home-group");

    if (targetCard && targetCard.getAttribute("data-group-id") !== draggedGroupId) {
      var rect = targetCard.getBoundingClientRect();
      return clientX < rect.left + rect.width / 2 ? targetCard : getNextGroupCard(targetCard);
    }

    var nearestCard = null;
    var nearestDistance = Infinity;
    cards.forEach(function (card) {
      if (card.getAttribute("data-group-id") === draggedGroupId) return;
      var rect = card.getBoundingClientRect();
      var centerX = rect.left + rect.width / 2;
      var centerY = rect.top + rect.height / 2;
      var distance = Math.abs(clientX - centerX) + Math.abs(clientY - centerY) * 0.4;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestCard = card;
      }
    });

    if (!nearestCard) return null;

    var nearestRect = nearestCard.getBoundingClientRect();
    return clientX < nearestRect.left + nearestRect.width / 2 ? nearestCard : getNextGroupCard(nearestCard);
  }

  function resolveDockFromPointer(clientX, clientY) {
    var target = document.elementFromPoint(clientX, clientY);
    if (!target) return null;

    var dock = target.closest(".dashboard-home-dock");
    if (dock) return dock;

    var card = target.closest(".dashboard-home-group");
    if (!card) return null;
    return card.querySelector(".dashboard-home-dock");
  }

  function resolveLinkReferenceNodeFromPointer(dock, clientX, clientY) {
    if (!dock) return null;

    var links = getDockLinks(dock).filter(function (linkNode) {
      return linkNode.getAttribute("data-link-id") !== draggedLinkId;
    });
    if (!links.length) return null;

    var dockRect = dock.getBoundingClientRect();
    var firstRect = links[0].getBoundingClientRect();
    var lastRect = links[links.length - 1].getBoundingClientRect();
    var edgePadding = Math.min(28, Math.max(14, firstRect.width * 0.22));

    if (clientX <= firstRect.left + edgePadding) {
      return links[0];
    }

    if (clientX >= lastRect.right - edgePadding) {
      return null;
    }

    var target = document.elementFromPoint(clientX, clientY);
    var targetLink = target && target.closest(".dashboard-home-link");
    if (targetLink && targetLink.closest(".dashboard-home-dock") === dock && targetLink.getAttribute("data-link-id") !== draggedLinkId) {
      var targetRect = targetLink.getBoundingClientRect();
      return clientX < targetRect.left + targetRect.width / 2 ? targetLink : getNextDockLink(targetLink);
    }

    var nearestLink = null;
    var nearestDistance = Infinity;
    links.forEach(function (linkNode) {
      var rect = linkNode.getBoundingClientRect();
      var centerX = rect.left + rect.width / 2;
      var centerY = rect.top + rect.height / 2;
      var distance = Math.abs(clientX - centerX) + Math.abs(clientY - centerY) * 0.35;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestLink = linkNode;
      }
    });

    if (!nearestLink) return null;

    var nearestRect = nearestLink.getBoundingClientRect();
    if (clientX <= dockRect.left + edgePadding) {
      return links[0];
    }
    if (clientX >= dockRect.right - edgePadding) {
      return null;
    }
    return clientX < nearestRect.left + nearestRect.width / 2 ? nearestLink : getNextDockLink(nearestLink);
  }

  function clearDragState() {
    removeDropMarker();
    Array.prototype.forEach.call(document.querySelectorAll(".dashboard-home-group.is-drag-origin"), function (card) {
      card.classList.remove("is-drag-origin");
    });
    draggedGroupId = null;
    draggedGroupOriginIndex = null;
  }

  function clearLinkDragState() {
    removeLinkDropMarker();
    Array.prototype.forEach.call(document.querySelectorAll(".dashboard-home-link.is-drag-origin"), function (linkNode) {
      linkNode.classList.remove("is-drag-origin");
    });
    draggedLinkId = null;
    draggedLinkGroupId = null;
    draggedLinkOriginIndex = null;
  }

  function moveGroupToIndex(sourceId, insertionIndex) {
    if (!sourceId || insertionIndex === null || insertionIndex === undefined) return false;

    var sourceIndex = state.groups.findIndex(function (group) {
      return group.id === sourceId;
    });

    if (sourceIndex < 0 || sourceIndex === insertionIndex) return false;

    var moved = state.groups.splice(sourceIndex, 1)[0];
    insertionIndex = Math.max(0, Math.min(insertionIndex, state.groups.length));
    state.groups.splice(insertionIndex, 0, moved);
    return true;
  }

  function moveLinkToPosition(sourceGroupId, linkId, targetGroupId, insertionIndex) {
    var sourceGroup = getGroup(sourceGroupId);
    var targetGroup = getGroup(targetGroupId);
    if (!sourceGroup || !targetGroup || insertionIndex === null || insertionIndex === undefined) return false;

    var sourceIndex = sourceGroup.links.findIndex(function (link) {
      return link.id === linkId;
    });
    if (sourceIndex < 0) return false;

    if (sourceGroupId === targetGroupId && sourceIndex === insertionIndex) return false;

    var movedLink = sourceGroup.links.splice(sourceIndex, 1)[0];
    insertionIndex = Math.max(0, Math.min(insertionIndex, targetGroup.links.length));
    targetGroup.links.splice(insertionIndex, 0, movedLink);
    return true;
  }

  function openGroupMenu(groupId, trigger) {
    hideMenus();
    activeGroupMenu = { groupId: groupId };
    if (trigger) {
      var rect = trigger.getBoundingClientRect();
      placeMenu(groupMenu, rect.left + window.scrollX, rect.bottom + window.scrollY + 8);
    }
  }

  function openLinkMenu(groupId, linkId, x, y) {
    hideMenus();
    activeLinkMenu = { groupId: groupId, linkId: linkId };
    placeMenu(linkMenu, x, y);
  }

  function syncOpacityText() {
    if (!groupOpacityInput || !groupOpacityValue) return;
    groupOpacityValue.textContent = Math.round(Number(groupOpacityInput.value || 0) * 100) + "%";
  }

  function openModal() {
    if (!modalEl) return;
    modalEl.hidden = false;
    document.body.classList.add("auth-open");
  }

  function closeModal() {
    if (!modalEl) return;
    modalEl.hidden = true;
    document.body.classList.remove("auth-open");
  }

  function openGroupModal(group) {
    if (!modalForm || !groupFields || !linkFields) return;

    modeInput.value = group ? "edit-group" : "create-group";
    groupIdInput.value = group ? group.id : "";
    linkIdInput.value = "";
    modalKicker.textContent = group ? "Edit group" : "Create group";
    modalTitle.textContent = group ? "Refine this dock group" : "Create a new dock group";
    groupFields.hidden = false;
    linkFields.hidden = true;
    groupNameInput.required = true;
    linkNameInput.required = false;
    linkUrlInput.required = false;

    groupNameInput.value = group ? group.name : "";
    groupColorInput.value = group ? group.color : "#183a55";
    groupOpacityInput.value = group ? String(group.opacity) : "0.82";
    groupImageInput.value = group ? group.image : "";
    syncOpacityText();
    openModal();
    groupNameInput.focus();
  }

  function openLinkModal(groupId, link) {
    var group = getGroup(groupId);
    if (!group || !modalForm || !groupFields || !linkFields) return;

    modeInput.value = link ? "edit-link" : "create-link";
    groupIdInput.value = groupId;
    linkIdInput.value = link ? link.id : "";
    modalKicker.textContent = link ? group.name : "Add link";
    modalTitle.textContent = link ? "Edit link details" : "Add a link to " + group.name;
    groupFields.hidden = true;
    linkFields.hidden = false;
    groupNameInput.required = false;
    linkNameInput.required = true;
    linkUrlInput.required = true;

    linkNameInput.value = link ? link.name : "";
    linkUrlInput.value = link ? link.url : "";
    pendingLinkIcon = link && link.icon ? link.icon : "";
    if (linkIconFileInput) linkIconFileInput.value = "";
    renderLinkIconPreview(linkNameInput.value);
    openModal();
    linkNameInput.focus();
  }

  function persist() {
    saveState();
    render();
    showAlert("", "");
  }

  function deleteGroup(groupId) {
    var group = getGroup(groupId);
    if (!group) return;
    if (!window.confirm('Delete group "' + group.name + '" and all of its links?')) return;
    state.groups = state.groups.filter(function (item) {
      return item.id !== groupId;
    });
    hideMenus();
    persist();
  }

  function deleteLink(groupId, linkId) {
    var group = getGroup(groupId);
    var link = getLink(group, linkId);
    if (!group || !link) return;
    if (!window.confirm('Delete link "' + link.name + '"?')) return;
    group.links = group.links.filter(function (item) {
      return item.id !== linkId;
    });
    hideMenus();
    persist();
  }

  function handleGroupAction(action) {
    if (!activeGroupMenu) return;
    var groupId = activeGroupMenu.groupId;
    var group = getGroup(groupId);
    if (!group) return;

    if (action === "add-link") openLinkModal(groupId, null);
    if (action === "edit") openGroupModal(group);
    if (action === "delete") deleteGroup(groupId);
    hideMenus();
  }

  function handleLinkAction(action) {
    if (!activeLinkMenu) return;
    var group = getGroup(activeLinkMenu.groupId);
    var link = getLink(group, activeLinkMenu.linkId);
    if (!group || !link) return;

    if (action === "edit") {
      openLinkModal(group.id, link);
    }
    if (action === "delete") {
      deleteLink(group.id, link.id);
    }
    hideMenus();
  }

  function handleSubmit(event) {
    event.preventDefault();

    var mode = modeInput.value;

    if (mode === "create-group" || mode === "edit-group") {
      var name = sanitizeText(groupNameInput.value, "");
      if (!name) {
        showAlert("Group name is required.", "error");
        groupNameInput.focus();
        return;
      }

      var payload = {
        name: name,
        color: groupColorInput.value,
        opacity: Math.min(1, Math.max(0.2, Number(groupOpacityInput.value || 0.82))),
        image: String(groupImageInput.value || "").trim(),
      };

      if (mode === "create-group") {
        state.groups.unshift({
          id: uid("group"),
          name: payload.name,
          color: payload.color,
          opacity: payload.opacity,
          image: payload.image,
          links: [],
        });
        persist();
      } else {
        var existingGroup = getGroup(groupIdInput.value);
        if (!existingGroup) return;
        existingGroup.name = payload.name;
        existingGroup.color = payload.color;
        existingGroup.opacity = payload.opacity;
        existingGroup.image = payload.image;
        persist();
      }

      closeModal();
      return;
    }

    if (mode === "create-link" || mode === "edit-link") {
      var group = getGroup(groupIdInput.value);
      var linkName = sanitizeText(linkNameInput.value, "");
      var linkUrl = normalizeUrl(linkUrlInput.value);

      if (!group || !linkName || !linkUrl) {
        showAlert("Link name and URL are required.", "error");
        if (!linkName) linkNameInput.focus();
        if (linkName && !linkUrl) linkUrlInput.focus();
        return;
      }

      if (mode === "create-link") {
        group.links.push({
          id: uid("link"),
          name: linkName,
          url: linkUrl,
          icon: pendingLinkIcon,
        });
        persist();
      } else {
        var existingLink = getLink(group, linkIdInput.value);
        if (!existingLink) return;
        existingLink.name = linkName;
        existingLink.url = linkUrl;
        existingLink.icon = pendingLinkIcon;
        persist();
      }

      closeModal();
    }
  }

  if (addGroupBtn) {
    addGroupBtn.addEventListener("click", function () {
      openGroupModal(null);
    });
  }

  if (clockToggleBtn) {
    clockToggleBtn.addEventListener("click", function () {
      state.showClock = !state.showClock;
      saveState();
      renderClock();
      updateClock();
    });
  }

  if (groupOpacityInput) {
    groupOpacityInput.addEventListener("input", syncOpacityText);
    syncOpacityText();
  }

  if (linkNameInput) {
    linkNameInput.addEventListener("input", function () {
      renderLinkIconPreview(linkNameInput.value);
    });
  }

  if (linkIconFileInput) {
    linkIconFileInput.addEventListener("change", function () {
      var file = linkIconFileInput.files && linkIconFileInput.files[0];
      if (!file) return;

      var reader = new FileReader();
      reader.onload = function () {
        pendingLinkIcon = typeof reader.result === "string" ? reader.result : "";
        renderLinkIconPreview(linkNameInput ? linkNameInput.value : "");
      };
      reader.readAsDataURL(file);
    });
  }

  if (linkIconRemoveBtn) {
    linkIconRemoveBtn.addEventListener("click", function () {
      pendingLinkIcon = "";
      if (linkIconFileInput) linkIconFileInput.value = "";
      renderLinkIconPreview(linkNameInput ? linkNameInput.value : "");
    });
  }

  if (groupsEl) {
    groupsEl.addEventListener("click", function (event) {
      var addLinkTrigger = event.target.closest("[data-add-link]");
      if (addLinkTrigger) {
        openLinkModal(addLinkTrigger.getAttribute("data-add-link"), null);
        return;
      }

      var groupMenuTrigger = event.target.closest("[data-group-menu-trigger]");
      if (groupMenuTrigger) {
        event.preventDefault();
        openGroupMenu(groupMenuTrigger.getAttribute("data-group-menu-trigger"), groupMenuTrigger);
      }
    });

    groupsEl.addEventListener("contextmenu", function (event) {
      var linkTrigger = event.target.closest("[data-link-id]");
      if (!linkTrigger) return;
      event.preventDefault();
      openLinkMenu(
        linkTrigger.getAttribute("data-group-id"),
        linkTrigger.getAttribute("data-link-id"),
        event.pageX,
        event.pageY
      );
    });

    groupsEl.addEventListener("dragstart", function (event) {
      var dragHandle = event.target.closest("[data-group-drag]");
      if (dragHandle) {
        draggedGroupId = dragHandle.getAttribute("data-group-drag");
        var card = dragHandle.closest(".dashboard-home-group");
        draggedGroupOriginIndex = state.groups.findIndex(function (group) {
          return group.id === draggedGroupId;
        });
        if (card) card.classList.add("is-drag-origin");

        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", draggedGroupId);
        }
        return;
      }

      var linkNode = event.target.closest("[data-link-id]");
      if (!linkNode) return;

      draggedLinkId = linkNode.getAttribute("data-link-id");
      draggedLinkGroupId = linkNode.getAttribute("data-group-id");
      var sourceGroup = getGroup(draggedLinkGroupId);
      draggedLinkOriginIndex = sourceGroup ? sourceGroup.links.findIndex(function (link) {
        return link.id === draggedLinkId;
      }) : null;
      linkNode.classList.add("is-drag-origin");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedLinkId);
      }
    });

    groupsEl.addEventListener("dragend", function () {
      clearLinkDragState();
      clearDragState();
    });

    groupsEl.addEventListener("dragover", function (event) {
      if (draggedLinkId) {
        event.preventDefault();
        var dock = resolveDockFromPointer(event.clientX, event.clientY);
        if (!dock) return;
        placeLinkDropMarker(dock, resolveLinkReferenceNodeFromPointer(dock, event.clientX, event.clientY));
        return;
      }

      if (!draggedGroupId) return;
      event.preventDefault();

      placeDropMarker(resolveReferenceNodeFromPointer(event.clientX, event.clientY));
    });

    groupsEl.addEventListener("drop", function (event) {
      if (draggedLinkId) {
        event.preventDefault();

        var sourceGroupId = draggedLinkGroupId;
        var sourceLinkId = draggedLinkId;
        var target = linkDropTarget;
        clearLinkDragState();
        if (!target || !moveLinkToPosition(sourceGroupId, sourceLinkId, target.groupId, target.insertionIndex)) return;
        saveState();
        render();
        return;
      }

      if (!draggedGroupId) return;
      event.preventDefault();

      var sourceId = draggedGroupId;
      var insertionIndex = dropInsertionIndex;
      clearDragState();
      if (!moveGroupToIndex(sourceId, insertionIndex)) return;
      saveState();
      render();
    });
  }

  if (linkMenu) {
    linkMenu.addEventListener("click", function (event) {
      var actionButton = event.target.closest("[data-link-action]");
      if (!actionButton) return;
      handleLinkAction(actionButton.getAttribute("data-link-action"));
    });
  }

  if (groupMenu) {
    groupMenu.addEventListener("click", function (event) {
      var actionButton = event.target.closest("[data-group-action]");
      if (!actionButton) return;
      handleGroupAction(actionButton.getAttribute("data-group-action"));
    });
  }

  if (modalForm) {
    modalForm.addEventListener("submit", handleSubmit);
  }

  if (cancelBtn) {
    cancelBtn.addEventListener("click", closeModal);
  }

  if (modalEl) {
    modalEl.addEventListener("click", function (event) {
      if (event.target.closest("[data-home-modal-close]")) {
        closeModal();
      }
    });
  }

  document.addEventListener("click", function (event) {
    if (modalEl && !modalEl.hidden) return;

    if (linkMenu && !linkMenu.hidden && !event.target.closest("#dashboard-link-menu")) {
      hideMenu(linkMenu);
      activeLinkMenu = null;
    }

    if (
      groupMenu &&
      !groupMenu.hidden &&
      !event.target.closest("#dashboard-group-menu") &&
      !event.target.closest("[data-group-menu-trigger]")
    ) {
      hideMenu(groupMenu);
      activeGroupMenu = null;
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      hideMenus();
      if (modalEl && !modalEl.hidden) {
        closeModal();
      }
    }
  });

  window.addEventListener("resize", hideMenus);
  window.addEventListener("scroll", hideMenus, true);

  render();
  updateClock();
  window.setInterval(updateClock, 1000);
})();
