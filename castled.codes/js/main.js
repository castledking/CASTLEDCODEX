(function () {
  "use strict";

  // Tools dropdown toggle
  var toolsWrap = document.querySelector(".tools-wrap");
  if (toolsWrap) {
    var trigger = toolsWrap.querySelector(".tools-trigger");
    trigger.addEventListener("click", function (e) {
      e.preventDefault();
      toolsWrap.classList.toggle("open");
    });
    document.addEventListener("click", function (e) {
      if (!toolsWrap.contains(e.target)) toolsWrap.classList.remove("open");
    });
  }

  // Editor page routing is handled by inline script in editor/index.html
})();
