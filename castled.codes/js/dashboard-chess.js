/**
 * Chess dashboard: live games across the hub, who is online, and challenging them from the web.
 *
 * Read-only apart from the challenge button. The hub holds no authority over any game — a game
 * belongs to the server running it — so this shows a copy that servers push, and a challenge is
 * a request that server may still refuse.
 */
import { DashboardBoard } from "/js/chess-board.js?v=9";
import { playChessSound } from "/js/chess-sounds.js?v=2";

(function () {
  "use strict";

  // Updates arrive over a socket, so polling is only a safety net for when it is not connected.
  var REFRESH_MS = 15000;

  var gamesEl = document.getElementById("chess-games");
  var playerListEl = document.getElementById("chess-player-list");
  var playersEmptyEl = document.getElementById("chess-players-empty");
  var onlineCountEl = document.getElementById("chess-online-count");
  var hubStateEl = document.getElementById("chess-hub-state");

  var modalEl = document.getElementById("chess-modal");
  var modalNameEl = document.getElementById("chess-modal-name");
  var modalServerEl = document.getElementById("chess-modal-server");
  var modalTimeEl = document.getElementById("chess-modal-time");
  var modalChallengerEl = document.getElementById("chess-modal-challenger");

  var playerMenuEl = document.getElementById("chess-player-menu");
  var ipModalEl = document.getElementById("chess-ip-modal");
  var ipPlayerEl = document.getElementById("chess-ip-player");
  var ipServerEl = document.getElementById("chess-ip-server");
  var ipValueEl = document.getElementById("chess-ip-value");
  var ipNoteEl = document.getElementById("chess-ip-note");
  var ipCopyBtn = document.getElementById("chess-ip-copy");

  var pending = null;
  var menuTarget = null;
  var latestGames = [];
  var board = null;
  var openGameId = null;
  var playingAs = null;
  var awaitingGameFor = null; // name of the player we just challenged; auto-open their game
  // Set when we challenge someone, so a game appearing under that name later reads as "our
  // duel was accepted" rather than any game starting anywhere on the network. Kept in
  // sessionStorage: reloading the tab while waiting for an answer must not lose the ping.
  var MY_CHALLENGER_KEY = "castled.chess.myChallenger";
  var MY_CHALLENGER_TTL = 15 * 60 * 1000;
  var myChallenger = loadMyChallenger();
  // Flips true once the first games frame has been absorbed; before that, everything is
  // baseline and nothing gets announced.
  var gamesPrimed = false;

  function loadMyChallenger() {
    try {
      var raw = JSON.parse(sessionStorage.getItem(MY_CHALLENGER_KEY) || "null");
      if (raw && raw.name && Date.now() - raw.at < MY_CHALLENGER_TTL) return raw.name;
      sessionStorage.removeItem(MY_CHALLENGER_KEY);
    } catch (error) {}
    return null;
  }

  function saveMyChallenger(name) {
    try {
      sessionStorage.setItem(MY_CHALLENGER_KEY, JSON.stringify({ name: name, at: Date.now() }));
    } catch (error) {}
  }

  /**
   * The Lichess standard notification ping (CC0), played when one of our challenges is
   * answered. A tab loaded but never touched has no user activation yet, so the browser
   * refuses the first attempt — rather than losing the ping it is held briefly and replayed
   * on the next click or keypress, which grants activation retroactively.
   */
  var NOTIFY_RETRY_MS = 90 * 1000;
  var pendingNotifyAt = 0;

  // When audio is refused or the tab is out of sight, the acceptance still shows: the tab
  // title flashes until somebody looks at it.
  var baseTitle = document.title;
  var titleFlashTimer = null;

  function startTitleFlash() {
    if (titleFlashTimer) return;
    var on = false;
    titleFlashTimer = setInterval(function () {
      on = !on;
      document.title = on ? "♟ Duel accepted" : baseTitle;
    }, 1200);
  }

  function stopTitleFlash() {
    if (!titleFlashTimer) return;
    clearInterval(titleFlashTimer);
    titleFlashTimer = null;
    document.title = baseTitle;
  }

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) stopTitleFlash();
  });

  function playNotify() {
    playChessSound("notify").then(
      function () {
        pendingNotifyAt = 0;
        if (document.hidden) startTitleFlash();
      },
      function (error) {
        pendingNotifyAt = Date.now();
        startTitleFlash();
        console.warn("[chess] could not play 'game-start' yet (" + error.message + "); retrying on your next click");
      }
    );
  }

  // A blocked notification replays on the next gesture, which grants the activation the
  // browser wanted; a successful one needs nothing further.
  function unlockAudio() {
    if (pendingNotifyAt && Date.now() - pendingNotifyAt < NOTIFY_RETRY_MS) {
      playNotify();
    } else {
      pendingNotifyAt = 0;
    }
    if (!pendingNotifyAt && !document.hidden) stopTitleFlash();
  }
  ["pointerdown", "keydown"].forEach(function (type) {
    document.addEventListener(type, unlockAudio);
  });

  /** Turns milliseconds into m:ss, which is how a chess clock is read. */
  function formatClock(millis) {
    var total = Math.max(0, Math.floor(millis / 1000));
    var minutes = Math.floor(total / 60);
    var seconds = total % 60;
    return minutes + ":" + String(seconds).padStart(2, "0");
  }

  /** Escapes text taken from a game server, which is not a trusted source of HTML. */
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[character];
    });
  }

  /** Shows a context menu at a page position, nudged back inside the viewport. */
  function placeMenu(menu, x, y) {
    if (!menu) return;
    menu.hidden = false;
    var width = menu.offsetWidth || 180;
    var height = menu.offsetHeight || 60;
    menu.style.left = Math.max(window.scrollX + 12, Math.min(x, window.scrollX + window.innerWidth - width - 16)) + "px";
    menu.style.top = Math.max(window.scrollY + 12, Math.min(y, window.scrollY + window.innerHeight - height - 16)) + "px";
  }

  function hideMenus() {
    menuTarget = null;
    if (playerMenuEl) playerMenuEl.hidden = true;
  }

  /**
   * Looks up where the player's server connects from and shows it.
   *
   * The address is fetched per request rather than riding along with the roster, so it is only
   * ever sent to an admin who asked for one.
   */
  async function viewIp(player) {
    ipPlayerEl.textContent = player.name;
    ipServerEl.textContent = player.server;
    ipValueEl.value = "";
    ipNoteEl.textContent = "";
    ipCopyBtn.textContent = "Copy";
    ipModalEl.hidden = false;

    try {
      var response = await fetch("/api/chess/player-ip?uuid=" + encodeURIComponent(player.uuid), {
        credentials: "same-origin",
      });
      var body = await response.json().catch(function () { return {}; });

      if (!response.ok) {
        ipNoteEl.textContent = body.error || "Could not look that up";
        return;
      }

      // The port comes from the plugin (1.0.8 and later). Without one the address is still the
      // right machine, but a host running several servers on it needs the port to reach this one.
      ipValueEl.value = body.ip && body.port ? body.ip + ":" + body.port : body.ip || "";
      if (!body.port) {
        ipNoteEl.textContent =
          "This server runs a Chess version older than 1.0.8, which doesn't report its port. " +
          "Try 25565, or ask them to update.";
      }
      if (body.server) ipServerEl.textContent = body.server;
    } catch (error) {
      ipNoteEl.textContent = "Could not reach the hub";
    }
  }

  /**
   * Servers publish a game when it starts and after each move, not every second, so the moving
   * side's clock is counted down here from when the frame was received. Polling for clock ticks
   * would be far more traffic for the same picture.
   */
  function withElapsed(game) {
    var elapsed = Date.now() - (game.receivedAt || Date.now());
    var white = game.whiteMillis - (game.turn === "white" ? elapsed : 0);
    var black = game.blackMillis - (game.turn === "black" ? elapsed : 0);
    return { white: white, black: black };
  }

  function renderGames(games) {
    if (!games.length) {
      gamesEl.innerHTML = '<p class="chess-empty">No games are being played right now.</p>';
      return;
    }

    gamesEl.innerHTML = games
      .map(function (game) {
        var whiteTurn = game.turn === "white";
        var clocks = withElapsed(game);
        return (
          '<article class="chess-game-card" data-game-id="' +
          escapeHtml(game.gameId) +
          '">' +
          '<header class="chess-game-server">' +
          escapeHtml(game.server) +
          "</header>" +
          '<div class="chess-game-players">' +
          '<span class="chess-side' +
          (whiteTurn ? " is-turn" : "") +
          '"><span class="chess-dot chess-dot-white"></span>' +
          escapeHtml(game.white) +
          '<time>' +
          formatClock(clocks.white) +
          "</time></span>" +
          '<span class="chess-versus">vs</span>' +
          '<span class="chess-side' +
          (whiteTurn ? "" : " is-turn") +
          '"><span class="chess-dot chess-dot-black"></span>' +
          escapeHtml(game.black) +
          '<time>' +
          formatClock(clocks.black) +
          "</time></span>" +
          "</div>" +
          "</article>"
        );
      })
      .join("");
  }

  function renderPlayers(players) {
    onlineCountEl.textContent = players.length;
    playersEmptyEl.hidden = players.length > 0;

    playerListEl.innerHTML = players
      .map(function (player) {
        return (
          '<li><button type="button" class="chess-player" data-uuid="' +
          escapeHtml(player.uuid) +
          '" data-name="' +
          escapeHtml(player.name) +
          '" data-server="' +
          escapeHtml(player.server || player.serverId) +
          '"><span class="chess-player-name">' +
          escapeHtml(player.name) +
          '</span><span class="chess-player-server">' +
          escapeHtml(player.server || player.serverId) +
          "</span></button></li>"
        );
      })
      .join("");
  }

  /**
   * Reads a JSON response, distinguishing the ways this can fail.
   *
   * A 404 means the backend is running without the chess routes, and a proxy that does not
   * forward /api/chess looks identical from here. Both used to be reported as "hub unreachable",
   * which sent you looking at the Minecraft server when the problem was the deployment.
   *
   * @param {Response} response the fetch response
   * @param {string} what the endpoint being read, for the message
   * @returns {Promise<object>} the parsed body
   */
  async function readJson(response, what) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Not signed in");
    }
    if (response.status === 404) {
      throw new Error(what + " returned 404 — the backend has no chess routes, or the proxy is not forwarding /api/chess");
    }
    if (!response.ok) {
      throw new Error(what + " returned " + response.status);
    }

    var text = await response.text();
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(what + " did not return JSON — something else is answering that path");
    }
  }

  async function load() {
    try {
      var responses = await Promise.all([
        fetch("/api/chess/games", { credentials: "same-origin" }),
        fetch("/api/chess/players", { credentials: "same-origin" }),
      ]);

      var gamesBody = await readJson(responses[0], "/api/chess/games");
      var playersBody = await readJson(responses[1], "/api/chess/players");

      var players = playersBody.players || [];
      applyGames(gamesBody.games || []);
      renderPlayers(players);

      hubStateEl.textContent =
        players.length + " online, " + latestGames.length + " game" + (latestGames.length === 1 ? "" : "s");
    } catch (error) {
      // Say which failure this is, rather than one message for all of them.
      hubStateEl.textContent = error.message || "Could not reach the chess API";
      gamesEl.innerHTML = '<p class="chess-empty">' + escapeHtml(error.message) + "</p>";
    }
  }

  /** Opens the board for a game and keeps it following that game's position. */
  function openBoard(gameId) {
    var game = latestGames.find(function (candidate) { return candidate.gameId === gameId; });
    if (!game) return;

    openGameId = gameId;
    document.getElementById("chess-board-players").textContent =
      game.white + " vs " + game.black + " on " + game.server;
    document.getElementById("chess-board-modal").hidden = false;

    if (!board) {
      board = new DashboardBoard(document.getElementById("chess-board"), sendMove);
    }

    // The dashboard player is whichever side is not a real player on the server. The challenger
    // takes white, so that is the side to offer unless the names say otherwise.
    playingAs = "white";
    board.render(game.fen, playingAs);
  }

  /**
   * Sends an attempted move. Nothing is validated here: the server owns the rules and simply
   * ignores an illegal move, after which the next poll redraws the real position.
   */
  var RECONNECTING_NOTE = "Their server is reconnecting — hold on, the game is still running there.";
  var MOVE_RETRY_MS = 2000;
  var MOVE_RETRY_LIMIT = 45; // 90 seconds: as long as the hub holds the game.

  /**
   * Says, or stops saying, that the opponent's server has lost its link to the hub.
   *
   * Only clears the note if it is this one, so an unrelated message is not wiped by the next poll.
   */
  function showReconnecting(offline) {
    var note = document.getElementById("chess-board-note");
    if (offline) {
      note.textContent = RECONNECTING_NOTE;
    } else if (note.textContent === RECONNECTING_NOTE) {
      note.textContent = "";
    }
  }

  async function sendMove(move, attempt) {
    attempt = attempt || 0;
    var gameId = openGameId;
    var note = document.getElementById("chess-board-note");
    try {
      var response = await fetch("/api/chess/move", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId: gameId, move: move }),
      });

      // The opponent's server dropped its link for a moment. Hold the move and send it once the
      // server is back, rather than losing it to the next poll redrawing the old position.
      if (response.status === 503 && attempt < MOVE_RETRY_LIMIT) {
        note.textContent = RECONNECTING_NOTE;
        setTimeout(function () {
          if (openGameId === gameId) sendMove(move, attempt + 1);
        }, MOVE_RETRY_MS);
        return;
      }

      note.textContent = response.ok ? "" : "That game is no longer running";

      // Poll straight away rather than waiting out the interval. The board already shows the
      // move, so this is only about how soon the server's own position confirms it — a few
      // hundred milliseconds instead of up to a full poll period.
      if (response.ok) {
        setTimeout(load, 250);
        setTimeout(load, 900);
      }
    } catch (error) {
      note.textContent = "Could not reach the hub";
    }
  }

  gamesEl.addEventListener("click", function (event) {
    var card = event.target.closest(".chess-game-card");
    if (card) openBoard(card.dataset.gameId);
  });

  document.getElementById("chess-board-close").addEventListener("click", function () {
    document.getElementById("chess-board-modal").hidden = true;
    openGameId = null;
  });

  playerListEl.addEventListener("click", function (event) {
    var button = event.target.closest(".chess-player");
    if (!button) return;

    pending = {
      uuid: button.dataset.uuid,
      name: button.dataset.name,
      server: button.dataset.server,
    };

    modalNameEl.textContent = pending.name;
    modalServerEl.textContent = pending.server;
    modalEl.hidden = false;
  });

  // Right-click offers the read-only actions a plain click does not, like looking up where
  // the player's server connects from. Left-click keeps opening the challenge dialog.
  playerListEl.addEventListener("contextmenu", function (event) {
    var button = event.target.closest(".chess-player");
    if (!button) return;

    event.preventDefault();
    menuTarget = {
      uuid: button.dataset.uuid,
      name: button.dataset.name,
      server: button.dataset.server,
    };
    placeMenu(playerMenuEl, event.pageX, event.pageY);
  });

  playerMenuEl.addEventListener("click", function (event) {
    var item = event.target.closest("[data-player-action]");
    if (!item || !menuTarget) return;

    var target = menuTarget;
    hideMenus();

    if (item.dataset.playerAction === "view-ip") {
      viewIp(target);
    }
  });

  document.getElementById("chess-modal-cancel").addEventListener("click", function () {
    modalEl.hidden = true;
    pending = null;
  });

  document.getElementById("chess-modal-send").addEventListener("click", async function () {
    if (!pending) return;

    var button = this;
    button.disabled = true;

    try {
      var response = await fetch("/api/chess/challenge", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uuid: pending.uuid,
          timeMode: modalTimeEl.value,
          challenger: modalChallengerEl.value,
        }),
      });

      var body = await response.json();
      hubStateEl.textContent = response.ok
        ? "Challenge sent to " + pending.name
        : body.error || "Could not send that challenge";
      if (response.ok) {
        awaitingGameFor = pending.name;
        // Games are only ever attributed to us by the name we asked to be shown under.
        myChallenger = (modalChallengerEl.value || "").trim() || null;
        if (myChallenger) saveMyChallenger(myChallenger);
      }
    } catch (error) {
      hubStateEl.textContent = "Could not reach the hub";
    } finally {
      button.disabled = false;
      modalEl.hidden = true;
      pending = null;
    }
  });

  document.getElementById("chess-ip-close").addEventListener("click", function () {
    ipModalEl.hidden = true;
  });

  ipCopyBtn.addEventListener("click", async function () {
    if (!ipValueEl.value) return;

    try {
      await navigator.clipboard.writeText(ipValueEl.value);
    } catch (error) {
      // Clipboard access needs a focusable selection as a fallback, which a readonly input
      // still supports.
      ipValueEl.select();
      document.execCommand("copy");
    }

    var button = this;
    button.textContent = "Copied";
    setTimeout(function () { button.textContent = "Copy"; }, 1500);
  });

  document.addEventListener("click", function (event) {
    if (!event.target.closest("#chess-player-menu")) hideMenus();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    hideMenus();
    if (!ipModalEl.hidden) ipModalEl.hidden = true;
  });

  /**
   * Applies a games update, from either the socket or a poll.
   *
   * Kept in one place so a pushed update and a polled one cannot drift apart.
   */
  function applyGames(incoming) {
    // The first frame after a page load is a baseline, not news: everything in it was already
    // on the board before this tab opened (or survived the refresh), so announcing it would
    // ping every single time the page loaded.
    var baseline = !gamesPrimed;
    gamesPrimed = true;

    var knownIds = {};
    if (!baseline) {
      latestGames.forEach(function (game) { knownIds[game.gameId] = true; });
    }

    latestGames = incoming.map(function (game) {
      game.receivedAt = Date.now();
      return game;
    });

    // A duel we offered is answered by our game simply appearing; say so with a ping, which
    // is the only way an accepted challenge reaches someone sitting in another tab.
    if (myChallenger && !baseline) {
      latestGames.forEach(function (game) {
        if (!knownIds[game.gameId] && (game.white === myChallenger || game.black === myChallenger)) {
          playNotify();
        }
      });
    }

    renderGames(latestGames);

    if (awaitingGameFor && !openGameId) {
      var match = latestGames.find(function (g) {
        return g.white === awaitingGameFor || g.black === awaitingGameFor;
      });
      if (match) {
        awaitingGameFor = null;
        openBoard(match.gameId);
      }
    }

    if (openGameId && board) {
      var open = latestGames.find(function (game) { return game.gameId === openGameId; });
      if (open) {
        board.render(open.fen, playingAs);
        showReconnecting(open.offline);
      } else {
        document.getElementById("chess-board-modal").hidden = true;
        openGameId = null;
      }
    }
  }

  /**
   * Opens the push channel.
   *
   * The hub learns of a move within milliseconds of it being played, so pushing means the
   * opponent's move appears as soon as the hub knows rather than at the next poll. Polling stays
   * as a fallback for when this is not connected.
   */
  function watch() {
    var protocol = location.protocol === "https:" ? "wss:" : "ws:";
    var socket;

    try {
      socket = new WebSocket(protocol + "//" + location.host + "/api/chess/watch");
    } catch (error) {
      return; // Fall back to polling.
    }

    socket.addEventListener("message", function (event) {
      var frame;
      try {
        frame = JSON.parse(event.data);
      } catch (error) {
        return;
      }

      if (frame.type === "GAMES") {
        applyGames(frame.games || []);
      } else if (frame.type === "ROSTER") {
        renderPlayers(frame.players || []);
        onlineCountEl.textContent = (frame.players || []).length;
      }
    });

    // Reconnect on loss, backing off a little so a restarting hub is not hammered.
    socket.addEventListener("close", function () {
      setTimeout(watch, 4000);
    });
  }

  load();
  watch();
  setInterval(load, REFRESH_MS);
  // Redraw between polls so the running clock ticks rather than jumping every few seconds.
  setInterval(function () {
    if (latestGames.length) renderGames(latestGames);
  }, 1000);
})();
