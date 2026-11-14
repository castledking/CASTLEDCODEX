/*
 * castlefm-search.js — homepage track search (castled.codes).
 *
 * Calls the edge search Worker (search.castled.codes) which caches
 * results for 5 days and rotates API keys. Submits on form submit
 * (Enter / button) only — never per-keystroke — so a user typing
 * cannot spam the upstream. Degrades gracefully before the Worker
 * is deployed or without API keys: results area shows a hint to
 * paste a YouTube link directly on the room instead.
 */
(function () {
  "use strict";

  var SEARCH_ENDPOINT = "https://search.castled.codes/search";
  var ROOM_HREF = "/fm/room/24-7-official-castlefm";

  var form = document.getElementById("cs-form");
  if (!form) return;
  var input = document.getElementById("cs-q");
  var resultsEl = document.getElementById("cs-results");
  var statusEl = document.getElementById("cs-status");

  function setStatus(msg, isError) {
    statusEl.textContent = msg || "";
    statusEl.className = "cs-status" + (isError ? " is-error" : "");
  }

  function clearResults() {
    resultsEl.innerHTML = "";
  }

  function link(url, label, cls) {
    var a = document.createElement("a");
    a.href = url;
    a.textContent = label;
    a.className = cls || "";
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function render(results, query) {
    clearResults();
    if (!results.length) {
      setStatus('No music results for "' + query + '". Try another query.');
      return;
    }
    setStatus(results.length + (results.length === 1 ? " result" : " results") + " — tap a track to open it.");
    var list = document.createElement("ul");
    list.className = "cs-list";
    results.forEach(function (r) {
      var item = document.createElement("li");
      item.className = "cs-item";
      var main = link(r.watch, r.title, "cs-title");
      item.appendChild(main);
      if (r.channel) {
        var ch = document.createElement("span");
        ch.className = "cs-channel";
        ch.textContent = r.channel;
        item.appendChild(ch);
      }
      var room = link(ROOM_HREF, "Queue in CastleFM →", "cs-queue");
      room.target = "";
      room.rel = "";
      room.removeAttribute("title");
      item.appendChild(room);
      list.appendChild(item);
    });
    resultsEl.appendChild(list);
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var q = (input.value || "").trim().slice(0, 200);
    if (!q) {
      setStatus("Type a song, artist, or mix first.");
      return;
    }
    setStatus("Searching…");
    clearResults();

    var controller = null;
    var url = SEARCH_ENDPOINT + "?q=" + encodeURIComponent(q) + "&limit=8";
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, 10000);

    var fetchOpts = { headers: { Accept: "application/json" } };
    if (typeof AbortController !== "undefined") {
      controller = new AbortController();
      fetchOpts.signal = controller.signal;
    }

    fetch(url, fetchOpts)
      .then(function (res) {
        return res.json().catch(function () {
          return null;
        }).then(function (data) {
          return { status: res.status, data: data };
        });
      })
      .then(function (out) {
        clearTimeout(timer);
        var data = out.data || {};
        if (out.status === 200 && Array.isArray(data.results)) {
          render(data.results, q);
        } else if (out.status === 503 && /not configured/i.test(data.error || "")) {
          setStatus("Track search is still being set up — paste a YouTube link directly on the CastleFM room instead.", true);
        } else {
          setStatus("Search is temporarily unavailable — paste a YouTube link directly on the CastleFM room instead.", true);
        }
      })
      .catch(function () {
        clearTimeout(timer);
        setStatus("Search is offline right now — paste a YouTube link directly on the CastleFM room instead.", true);
      });
  });
})();
