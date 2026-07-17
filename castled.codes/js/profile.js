(function () {
  "use strict";

  var QUOTES = [
    "Code is poetry.",
    "First, solve the problem. Then, write the code.",
    "Any fool can write code that a computer can understand. Good programmers write code that humans can understand.",
    "The best error message is the one that never shows up.",
    "Talk is cheap. Show me the code.",
    "Simplicity is the soul of efficiency.",
    "Make it work, make it right, make it fast.",
    "Programs must be written for people to read, and only incidentally for machines to execute.",
    "The only way to go fast is to go well.",
    "Clean code always looks like it was written by someone who cares.",
  ];

  var DASHBOARD_PATH = "/dashboard/home/";
  var DISCORD_INVITE_URL = "https://discord.com/invite/pCKdCX6nYr";
  var DISCORD_GUILD_ID = "1399829626431340718";

  var quoteEl = document.getElementById("profile-quote");
  var pluginSelect = document.getElementById("plugin-select");
  var downloadBtn = document.getElementById("plugin-download-btn");
  var downloadLogo = document.getElementById("plugin-download-logo");
  var profileVideo = authTrigger ? authTrigger.querySelector("video.profile-pic") : null;
  var profileImg = authTrigger ? authTrigger.querySelector("img.profile-pic") : null;
  var discordPresence = document.getElementById("profile-discord-presence");
  var discordCount = document.getElementById("profile-discord-count");

  var authTrigger = document.getElementById("admin-auth-trigger");
  var authShell = document.getElementById("admin-auth-shell");
  var authForm = document.getElementById("admin-auth-form");
  var authAlert = document.getElementById("admin-auth-alert");
  var authCopy = document.getElementById("admin-auth-copy");
  var authTitle = document.getElementById("admin-auth-title");
  var emailInput = document.getElementById("admin-email");
  var passwordInput = document.getElementById("admin-password");
  var authSubmit = authForm ? authForm.querySelector("button[type='submit']") : null;
  var authAccessState = null;
  var authAccessPromise = null;

  function rotateQuote() {
    if (!quoteEl) return;
    var idx = Math.floor(Math.random() * QUOTES.length);
    quoteEl.style.opacity = "0";
    setTimeout(function () {
      quoteEl.textContent = QUOTES[idx];
      quoteEl.style.opacity = "1";
    }, 300);
  }

  function updateDownloadFromSelect() {
    if (!pluginSelect || !downloadBtn || !downloadLogo) return;
    var opt = pluginSelect.options[pluginSelect.selectedIndex];
    var url = opt.getAttribute("data-url") || "#";
    var logo = opt.getAttribute("data-logo") || "";
    downloadBtn.href = url;
    downloadLogo.src = logo;
    downloadLogo.alt = opt.textContent.trim();
  }

  async function loadDiscordPresence() {
    if (!discordPresence || !discordCount) return;

    try {
      var response = await fetch("https://discord.com/api/guilds/" + DISCORD_GUILD_ID + "/widget.json", {
        headers: { Accept: "application/json" },
      });

      if (!response.ok) throw new Error("Discord widget unavailable");

      var data = await response.json();
      if (!data || typeof data.presence_count !== "number") throw new Error("Invalid Discord widget payload");

      discordCount.textContent = String(data.presence_count);
      discordPresence.title = data.presence_count + " members online on Discord";
    } catch (_error) {
      discordCount.textContent = "Join";
      discordPresence.title = "Open the Discord invite";
    }
  }

  function showAlert(message, tone) {
    if (!authAlert) return;
    if (!message) {
      authAlert.hidden = true;
      authAlert.textContent = "";
      authAlert.className = "auth-alert";
      return;
    }

    authAlert.hidden = false;
    authAlert.textContent = message;
    authAlert.className = "auth-alert" + (tone ? " is-" + tone : "");
  }

  function setAuthView(view, payload) {
    payload = payload || {};

    if (!authForm || !authTitle || !authCopy) return;

    authForm.hidden = view !== "form";

    if (view === "loading") {
      authTitle.textContent = "Checking access";
      authCopy.textContent = "Verifying IP allowlist and session status.";
      authForm.hidden = true;
      showAlert("Checking owner access...", "");
      return;
    }

    if (view === "denied") {
      authTitle.textContent = "Access denied";
      authCopy.textContent = "This sign in is restricted to the allowed IP address.";
      showAlert(payload.message || "You aren't allowed to be here.", "error");
      return;
    }

    authTitle.textContent = "Owner sign in";
    authCopy.textContent = payload.copy || "Sign in with your email and password.";
    showAlert(payload.message || "", payload.tone || "");
  }

  function showAuthModal() {
    if (!authShell) return;
    authShell.hidden = false;
    document.body.classList.add("auth-open");
    if (authTrigger) authTrigger.setAttribute("aria-expanded", "true");
  }

  function closeAuthModal() {
    if (!authShell) return;
    authShell.hidden = true;
    document.body.classList.remove("auth-open");
    if (authTrigger) authTrigger.setAttribute("aria-expanded", "false");
  }

  function isSessionAllowed(data) {
    return !!data && data.configured !== false && !data.denied;
  }

  function applyAuthTriggerState(data) {
    if (!authTrigger) return;

    var allowed = isSessionAllowed(data);
    authTrigger.classList.toggle("is-auth-disabled", !allowed);
    authTrigger.classList.toggle("is-visible", allowed);
    authTrigger.setAttribute("aria-label", allowed ? "Open owner sign in" : "Owner sign in unavailable");
    authTrigger.setAttribute("aria-disabled", allowed ? "false" : "true");
  }

  async function fetchSessionState() {
    var response = await fetch("/api/admin/session", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    return response.json().catch(function () {
      return null;
    });
  }

  function ensureSessionState(force) {
    if (force) {
      authAccessState = null;
      authAccessPromise = null;
    }

    if (authAccessState) {
      applyAuthTriggerState(authAccessState);
      return Promise.resolve(authAccessState);
    }

    if (authAccessPromise) return authAccessPromise;

    authAccessPromise = fetchSessionState()
      .then(function (data) {
        authAccessState = data;
        applyAuthTriggerState(data);
        return data;
      })
      .catch(function () {
        authAccessState = null;
        applyAuthTriggerState(null);
        return null;
      })
      .finally(function () {
        authAccessPromise = null;
      });

    return authAccessPromise;
  }

  function handleSessionResponse(data) {
    if (!data) {
      setAuthView("form", { message: "Unable to verify sign in right now.", tone: "error" });
      return;
    }

    if (data.configured === false) {
      setAuthView("denied", { message: data.message || "Admin auth is not configured yet." });
      return;
    }

    if (data.denied) {
      setAuthView("denied", { message: data.message || "You aren't allowed to be here." });
      return;
    }

    if (data.authenticated) {
      window.location.href = DASHBOARD_PATH;
      return;
    }

    setAuthView("form");
    if (emailInput) emailInput.focus();
  }

  async function loadSessionState() {
    try {
      var data = await ensureSessionState(true);
      handleSessionResponse(data);
    } catch (error) {
      setAuthView("form", { message: "Connection failed while checking access.", tone: "error" });
    }
  }

  async function handleAuthTriggerClick() {
    var data = await ensureSessionState(false);

    if (!isSessionAllowed(data)) {
      return;
    }

    if (data && data.authenticated) {
      window.location.href = DASHBOARD_PATH;
      return;
    }

    showAuthModal();
    setAuthView("form");
    if (emailInput) emailInput.focus();
  }

  async function submitLogin(event) {
    event.preventDefault();
    if (!emailInput || !passwordInput || !authSubmit) return;

    authSubmit.disabled = true;
    showAlert("Signing in...", "");

    try {
      var response = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          email: emailInput.value,
          password: passwordInput.value,
        }),
      });

      var data = await response.json().catch(function () {
        return null;
      });

      if (!response.ok || !data) {
        setAuthView("form", {
          message: (data && data.message) || "Sign in failed.",
          tone: "error",
        });
      } else if (data.denied) {
        setAuthView("denied", { message: data.message || "You aren't allowed to be here." });
      } else if (data.authenticated) {
        passwordInput.value = "";
        window.location.href = DASHBOARD_PATH;
      } else {
        setAuthView("form", {
          message: (data && data.message) || "Sign in failed.",
          tone: "error",
        });
      }
    } catch (error) {
      setAuthView("form", {
        message: "Connection failed while signing in.",
        tone: "error",
      });
    } finally {
      authSubmit.disabled = false;
    }
  }

  if (quoteEl) {
    quoteEl.style.transition = "opacity 0.3s ease";
    rotateQuote();
    setInterval(rotateQuote, 8000);
  }

  if (pluginSelect) {
    pluginSelect.addEventListener("change", updateDownloadFromSelect);
    updateDownloadFromSelect();
  }

  if (discordPresence) {
    loadDiscordPresence();
  }

  if (profileVideo && profileImg) {
    profileImg.style.display = "none";
    profileVideo.addEventListener("loadeddata", function () {
      profileImg.style.display = "none";
    });
    profileVideo.addEventListener("error", function () {
      profileImg.style.display = "block";
      profileVideo.style.display = "none";
    });
  }

  if (authTrigger && authShell) {
    authTrigger.addEventListener("click", handleAuthTriggerClick);

    authShell.addEventListener("click", function (event) {
      var closeTarget =
        event.target &&
        typeof event.target.closest === "function" &&
        event.target.closest("[data-auth-close]");

      if (closeTarget) {
        closeAuthModal();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !authShell.hidden) {
        closeAuthModal();
      }
    });
  }

  if (authForm) {
    authForm.addEventListener("submit", submitLogin);
  }

  if (authTrigger) {
    ensureSessionState(false);
  }
})();
