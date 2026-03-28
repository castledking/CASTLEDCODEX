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

  var quoteEl = document.getElementById("profile-quote");
  var pluginSelect = document.getElementById("plugin-select");
  var downloadBtn = document.getElementById("plugin-download-btn");
  var downloadLogo = document.getElementById("plugin-download-logo");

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

  if (quoteEl) {
    quoteEl.style.transition = "opacity 0.3s ease";
    rotateQuote();
    setInterval(rotateQuote, 8000);
  }

  if (pluginSelect) {
    pluginSelect.addEventListener("change", updateDownloadFromSelect);
    updateDownloadFromSelect();
  }

  // Prefer video for profile pic; hide img when video can play
  var profileVideo = document.querySelector(".profile-pic-wrap video.profile-pic");
  var profileImg = document.querySelector(".profile-pic-wrap .profile-pic-img");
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
})();
