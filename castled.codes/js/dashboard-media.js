(function () {
  "use strict";

  if (document.body.getAttribute("data-dashboard-route") !== "media") return;

  var STORAGE_KEY = "castled.dashboard.media.v1";
  var DEFAULT_STATE = {
    media: [],
  };

  var alertEl = document.getElementById("dashboard-alert");
  var groupsEl = document.getElementById("dashboard-media-groups");
  var addBtn = document.getElementById("dashboard-media-add-btn");
  var mediaMenu = document.getElementById("dashboard-media-menu");
  var modalEl = document.getElementById("dashboard-media-modal");
  var modalForm = document.getElementById("dashboard-media-form");
  var modalKicker = document.getElementById("dashboard-media-modal-kicker");
  var modalTitle = document.getElementById("dashboard-media-modal-title");
  var modeInput = document.getElementById("dashboard-media-form-mode");
  var idInput = document.getElementById("dashboard-media-form-id");
  var cancelBtn = document.getElementById("dashboard-media-cancel-btn");
  var nameInput = document.getElementById("dashboard-media-name");
  var typeInput = document.getElementById("dashboard-media-type");
  var urlInput = document.getElementById("dashboard-media-url");
  var urlField = document.getElementById("dashboard-media-url-field");
  var urlHint = document.getElementById("dashboard-media-url-hint");

  var state = loadState();
  var activeMediaMenu = null;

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

  function sanitizeText(value, fallback) {
    var trimmed = String(value || "").trim();
    return trimmed || fallback;
  }

  function normalizeState(raw) {
    var fallback = cloneDefaultState();
    if (!raw || typeof raw !== "object") return fallback;

    return {
      media: Array.isArray(raw.media) ? raw.media.map(function (item) {
        return {
          id: sanitizeText(item.id, uid("media")),
          name: sanitizeText(item.name, "Untitled"),
          type: sanitizeText(item.type, "mp4"),
          url: normalizeUrl(item.url),
        };
      }).filter(function (item) {
        return item.url;
      }) : [],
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

  function getMedia(id) {
    return state.media.find(function (item) {
      return item.id === id;
    }) || null;
  }

  function hideMenu(menu) {
    if (!menu) return;
    menu.hidden = true;
    menu.style.left = "";
    menu.style.top = "";
  }

  function hideMenus() {
    activeMediaMenu = null;
    hideMenu(mediaMenu);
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

  function buildEmptyState() {
    var empty = document.createElement("section");
    empty.className = "dashboard-home-empty";

    var title = document.createElement("h2");
    title.textContent = "No media yet";
    empty.appendChild(title);

    var copy = document.createElement("p");
    copy.textContent = "Add your first media item to play background audio/video on your site.";
    empty.appendChild(copy);

    var button = document.createElement("button");
    button.type = "button";
    button.className = "dashboard-tool-btn";
    button.textContent = "Add first media";
    button.addEventListener("click", function () {
      openMediaModal(null);
    });
    empty.appendChild(button);

    return empty;
  }

  function buildMediaCard(media) {
    var card = document.createElement("section");
    card.className = "dashboard-home-group";
    card.dataset.mediaId = media.id;

    var head = document.createElement("header");
    head.className = "dashboard-home-group-head";

    var titleWrap = document.createElement("div");
    var title = document.createElement("h2");
    title.textContent = media.name;
    titleWrap.appendChild(title);

    var meta = document.createElement("p");
    meta.className = "dashboard-home-group-meta";
    var typeLabel = media.type === "mp4" ? "MP4 Video" : media.type === "youtube" ? "YouTube" : "SoundCloud";
    meta.textContent = typeLabel;
    titleWrap.appendChild(meta);
    head.appendChild(titleWrap);

    var controls = document.createElement("div");
    controls.className = "dashboard-home-group-controls";

    var playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "dashboard-home-group-add";
    playBtn.dataset.mediaPlay = media.id;
    playBtn.setAttribute("aria-label", "Play " + media.name);
    playBtn.textContent = "▶";
    controls.appendChild(playBtn);

    var manageBtn = document.createElement("button");
    manageBtn.type = "button";
    manageBtn.className = "dashboard-home-group-manage";
    manageBtn.dataset.mediaMenuTrigger = media.id;
    manageBtn.setAttribute("aria-label", "Manage " + media.name);
    manageBtn.textContent = "✎";
    controls.appendChild(manageBtn);
    head.appendChild(controls);

    card.appendChild(head);

    var dock = document.createElement("div");
    dock.className = "dashboard-home-dock";
    dock.dataset.mediaId = media.id;
    
    var preview = document.createElement("div");
    preview.className = "dashboard-media-preview";
    
    if (media.type === "mp4") {
      var videoIcon = document.createElement("div");
      videoIcon.className = "dashboard-media-icon";
      videoIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 4h16v16H4V4zm2 2v12h12V6H6zm3 3l6 3-6 3V9z"/></svg>';
      preview.appendChild(videoIcon);
    } else if (media.type === "youtube") {
      var youtubeIcon = document.createElement("div");
      youtubeIcon.className = "dashboard-media-icon dashboard-media-icon--youtube";
      youtubeIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>';
      preview.appendChild(youtubeIcon);
    } else if (media.type === "soundcloud") {
      var soundcloudIcon = document.createElement("div");
      soundcloudIcon.className = "dashboard-media-icon dashboard-media-icon--soundcloud";
      soundcloudIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M1.175 12.225c-.051 0-.094.046-.101.1l-.233 2.154.233 2.105c.007.058.05.098.101.098.05 0 .09-.04.099-.098l.255-2.105-.27-2.154c-.009-.06-.052-.1-.084-.1zm-.899.828c-.06 0-.091.037-.104.094L0 14.479l.165 1.308c.014.057.045.094.09.094s.089-.037.099-.094l.193-1.308-.21-1.332c-.01-.06-.053-.094-.061-.094zm1.83-1.229c-.061 0-.12.045-.12.104l-.21 2.563.225 2.458c0 .06.045.104.106.104.061 0 .12-.044.12-.104l.24-2.474-.24-2.563c0-.06-.059-.104-.071-.104zm.945-.21c-.075 0-.135.06-.15.135l-.193 2.799.21 2.64c.016.077.075.138.149.138.075 0 .135-.061.15-.138l.24-2.64-.24-2.799c-.015-.075-.06-.135-.166-.135zm.945-.375c-.09 0-.149.075-.165.165l-.18 3.179.195 2.7c.015.09.075.165.165.165.091 0 .165-.075.165-.165l.21-2.7-.21-3.179c0-.09-.074-.165-.18-.165zm.96-.285c-.104 0-.179.09-.194.194l-.165 3.479.18 2.76c.015.104.09.194.194.194.105 0 .18-.09.195-.194l.195-2.76-.195-3.479c-.015-.104-.09-.194-.21-.194zm.945-.195c-.12 0-.209.104-.225.209l-.15 3.674.165 2.79c.016.12.105.209.225.209.12 0 .21-.089.225-.209l.18-2.79-.18-3.674c-.015-.105-.105-.209-.24-.209zm.96-.135c-.135 0-.239.12-.255.255l-.135 3.81.15 2.805c.015.135.12.255.255.255.135 0 .24-.12.255-.255l.165-2.805-.165-3.81c-.015-.135-.12-.255-.27-.255zm.945-.09c-.149 0-.264.135-.279.284l-.12 3.9.135 2.805c.015.149.135.284.284.284.15 0 .269-.135.284-.284l.15-2.805-.15-3.9c-.015-.149-.134-.284-.304-.284zm.99-.045c-.164 0-.299.149-.314.314l-.105 3.945.12 2.775c.015.165.149.314.314.314.165 0 .3-.149.315-.314l.135-2.775-.135-3.945c-.015-.165-.15-.314-.33-.314zm1.005.045c-.179 0-.329.164-.344.344l-.09 3.9.105 2.745c.015.18.165.344.344.344.18 0 .33-.164.345-.344l.12-2.745-.12-3.9c-.015-.18-.165-.344-.36-.344zm1.02.135c-.195 0-.359.179-.374.374l-.075 3.765.09 2.7c.015.195.179.374.374.374.195 0 .359-.179.374-.374l.105-2.7-.105-3.765c-.015-.195-.179-.374-.389-.374zm1.02.24c-.21 0-.389.194-.404.404l-.06 3.6.075 2.64c.015.21.194.404.404.404.21 0 .389-.194.404-.404l.09-2.64-.09-3.6c-.015-.21-.194-.404-.419-.404zm1.02.345c-.225 0-.419.209-.434.449l-.045 3.255.06 2.58c.015.24.209.449.434.449.225 0 .419-.209.434-.449l.075-2.58-.075-3.255c-.015-.24-.209-.449-.449-.449zm1.035.465c-.24 0-.449.224-.464.479l-.03 2.91.045 2.52c.015.255.224.479.464.479.24 0 .449-.224.464-.479l.06-2.52-.06-2.91c-.015-.255-.224-.479-.479-.479zm1.035.585c-.255 0-.479.239-.494.509l-.015 2.34.03 2.46c.015.27.239.509.494.509.255 0 .479-.239.494-.509l.045-2.46-.045-2.34c-.015-.27-.239-.509-.509-.509zm1.05.675c-.27 0-.509.255-.524.539l-.015 1.665.03 2.385c.015.285.255.539.524.539.27 0 .509-.255.524-.539l.045-2.385-.045-1.665c-.015-.285-.254-.539-.539-.539z"/></svg>';
      preview.appendChild(soundcloudIcon);
    }
    
    dock.appendChild(preview);
    card.appendChild(dock);

    return card;
  }

  function renderMedia() {
    if (!groupsEl) return;

    groupsEl.innerHTML = "";

    if (!state.media.length) {
      groupsEl.appendChild(buildEmptyState());
      return;
    }

    state.media.forEach(function (media) {
      groupsEl.appendChild(buildMediaCard(media));
    });
  }

  function render() {
    renderMedia();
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

  function openMediaModal(media) {
    if (!modalForm) return;

    modeInput.value = media ? "edit-media" : "create-media";
    idInput.value = media ? media.id : "";
    modalKicker.textContent = media ? "Edit" : "Add";
    modalTitle.textContent = media ? "Edit media details" : "Add new media";

    nameInput.value = media ? media.name : "";
    typeInput.value = media ? media.type : "mp4";
    urlInput.value = media ? media.url : "";
    
    updateUrlHint();
    openModal();
    nameInput.focus();
  }

  function updateUrlHint() {
    var type = typeInput.value;
    if (type === "mp4") {
      urlHint.textContent = "Enter the URL to your MP4 file";
    } else if (type === "youtube") {
      urlHint.textContent = "Enter the YouTube video URL (e.g., https://www.youtube.com/watch?v=...)";
    } else if (type === "soundcloud") {
      urlHint.textContent = "Enter the SoundCloud track URL";
    }
  }

  function persist() {
    saveState();
    render();
    showAlert("", "");
  }

  function deleteMedia(id) {
    var media = getMedia(id);
    if (!media) return;
    if (!window.confirm('Delete media "' + media.name + '"?')) return;
    state.media = state.media.filter(function (item) {
      return item.id !== id;
    });
    hideMenus();
    persist();
  }

  function handleMediaAction(action) {
    if (!activeMediaMenu) return;
    var media = getMedia(activeMediaMenu.id);
    if (!media) return;

    if (action === "edit") {
      openMediaModal(media);
    }
    if (action === "delete") {
      deleteMedia(media.id);
    }
    hideMenus();
  }

  function handleSubmit(event) {
    event.preventDefault();

    var mode = modeInput.value;

    if (mode === "create-media" || mode === "edit-media") {
      var name = sanitizeText(nameInput.value, "");
      var type = typeInput.value;
      var url = normalizeUrl(urlInput.value);

      if (!name || !url) {
        showAlert("Media name and URL are required.", "error");
        if (!name) nameInput.focus();
        if (name && !url) urlInput.focus();
        return;
      }

      if (mode === "create-media") {
        state.media.push({
          id: uid("media"),
          name: name,
          type: type,
          url: url,
        });
        persist();
      } else {
        var existingMedia = getMedia(idInput.value);
        if (!existingMedia) return;
        existingMedia.name = name;
        existingMedia.type = type;
        existingMedia.url = url;
        persist();
      }

      closeModal();
      return;
    }
  }

  if (addBtn) {
    addBtn.addEventListener("click", function () {
      openMediaModal(null);
    });
  }

  if (typeInput) {
    typeInput.addEventListener("change", updateUrlHint);
  }

  if (cancelBtn) {
    cancelBtn.addEventListener("click", function () {
      closeModal();
    });
  }

  if (modalForm) {
    modalForm.addEventListener("submit", handleSubmit);
  }

  document.addEventListener("click", function (event) {
    var playTrigger = event.target.closest("[data-media-play]");
    if (playTrigger) {
      var mediaId = playTrigger.getAttribute("data-media-play");
      var media = getMedia(mediaId);
      if (media) {
        // Dispatch custom event for media player
        var playEvent = new CustomEvent("playMedia", { detail: media });
        window.dispatchEvent(playEvent);
      }
      return;
    }

    var trigger = event.target.closest("[data-media-menu-trigger]");
    if (trigger) {
      var mediaId = trigger.getAttribute("data-media-menu-trigger");
      var media = getMedia(mediaId);
      if (media) {
        activeMediaMenu = { id: mediaId };
        var rect = trigger.getBoundingClientRect();
        placeMenu(mediaMenu, rect.left + window.scrollX, rect.bottom + window.scrollY + 8);
      }
      return;
    }

    if (!event.target.closest(".dashboard-context-menu")) {
      hideMenus();
    }

    if (event.target.closest("[data-media-modal-close]")) {
      closeModal();
    }
  });

  mediaMenu.addEventListener("click", function (event) {
    var actionBtn = event.target.closest("[data-media-action]");
    if (actionBtn) {
      handleMediaAction(actionBtn.getAttribute("data-media-action"));
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      hideMenus();
      if (!modalEl.hidden) {
        closeModal();
      }
    }
  });

  render();
})();
