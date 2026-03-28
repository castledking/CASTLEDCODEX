(function () {
  "use strict";

  var emailEl = document.getElementById("dashboard-email");
  var alertEl = document.getElementById("dashboard-alert");
  var logoutBtn = document.getElementById("dashboard-logout-btn");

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

  function redirectHome() {
    window.location.replace("/");
  }

  async function loadSession() {
    try {
      var response = await fetch("/api/admin/session", {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      var data = await response.json().catch(function () {
        return null;
      });

      if (!data || data.configured === false || data.denied || !data.authenticated) {
        redirectHome();
        return;
      }

      if (emailEl) {
        emailEl.textContent = data.email || "Authenticated";
      }
      showAlert("Session verified.", "success");
    } catch (error) {
      redirectHome();
    }
  }

  async function logout() {
    if (logoutBtn) logoutBtn.disabled = true;

    try {
      await fetch("/api/admin/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
    } catch (error) {
      // Redirect regardless of logout transport failure.
    }

    redirectHome();
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", logout);
  }

  loadSession();
})();
