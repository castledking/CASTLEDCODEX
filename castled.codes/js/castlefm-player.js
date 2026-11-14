/*
 * castlefm-player.js — CastleFM front-page mini-player (castled.codes).
 *
 * Public, read-only widget: no login, no reactions. It polls the CastleFM
 * public queue endpoint every 5s and follows the server clock (offsetSec)
 * while LIVE mode is on. Scrubbing or prev/next switches to local playback;
 * the LIVE button pulls back to the server track.
 */
(function () {
  "use strict";

  var QUEUE_URL = "/fm/api/rooms/24-7-official-castlefm/queue";
  var ROOM_URL = "/fm/api/rooms/24-7-official-castlefm";
  var POLL_MS = 5000;
  var TICK_MS = 500;

  var root = document.getElementById("castlefm-player");
  if (!root) return;

  var videoBox = document.getElementById("cfp-video");
  var titleInner = document.getElementById("cfp-title-inner");
  var titleViewport = document.getElementById("cfp-title-viewport");
  var elapsedEl = document.getElementById("cfp-elapsed");
  var totalEl = document.getElementById("cfp-total");
  var scrubEl = document.getElementById("cfp-scrub");
  var scrubWrap = document.getElementById("cfp-scrub-wrap");
  var prevBtn = document.getElementById("cfp-prev");
  var nextBtn = document.getElementById("cfp-next");
  var liveBtn = document.getElementById("cfp-live");
  var muteBtn = document.getElementById("cfp-mute");
  var volumeEl = document.getElementById("cfp-volume");
  var statusEl = document.getElementById("cfp-status");
  var fallbackEl = document.getElementById("cfp-fallback");
  var playOverlay = document.getElementById("cfp-play-overlay");
  var fallbackCard = document.getElementById("cfp-fallback-card");
  var fallbackThumb = document.getElementById("cfp-fallback-thumb");

  var player = null;
  var playerReady = false;
  /* Server snapshot: { videoId, title, offsetSec, durationSec, startedAtMs } */
  var server = null;
  var serverKey = null; /* videoId of the track the server is on */
  var playerVideoId = null; /* videoId the iframe is currently playing */
  var live = true;
  var scrubbing = false;
  var lastVolume = 80;
  /* Local playlist (bot playlist URLs from the room endpoint) */
  var playlist = []; /* [{ videoId, title }] */
  var localIdx = -1;
  var pendingVideoId = null; /* load requested before player is ready */
  var hasPlayed = false; /* becomes true on first PLAYING state / overlay tap */
  var pendingPlay = false; /* overlay tapped before player is ready */

  function fmtTime(sec) {
    if (sec == null || !isFinite(sec) || sec < 0) return "--:--";
    var s = Math.floor(sec);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  function setStatus(text, isLiveDot) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.classList.toggle("is-live", !!isLiveDot);
  }

  function setLive(on) {
    live = on;
    liveBtn.classList.toggle("is-live", on);
    liveBtn.setAttribute("aria-pressed", String(on));
    if (on) {
      setStatus("live · following CastleFM", true);
      applyServer(true);
    } else {
      setStatus("local playback — press LIVE to resync", false);
    }
  }

  function hideOverlay() {
    if (playOverlay) playOverlay.hidden = true;
  }

  function showOverlay() {
    if (playOverlay && !hasPlayed) playOverlay.hidden = false;
  }

  function hideFallbackCard() {
    if (fallbackCard) fallbackCard.hidden = true;
    if (videoBox) videoBox.style.display = "";
    if (fallbackEl) fallbackEl.hidden = true;
  }

  function showFallbackCard() {
    if (videoBox) videoBox.style.display = "none";
    if (playOverlay) playOverlay.hidden = true;
    if (fallbackThumb && playerVideoId) {
      fallbackThumb.src = "https://i.ytimg.com/vi/" + playerVideoId + "/hqdefault.jpg";
      fallbackThumb.style.display = "";
    } else if (fallbackThumb) {
      fallbackThumb.style.display = "none";
    }
    if (fallbackCard) fallbackCard.hidden = false;
    else if (fallbackEl) fallbackEl.hidden = false;
  }

  if (playOverlay) {
    playOverlay.addEventListener("click", function () {
      if (playerReady && player) {
        hideOverlay();
        hasPlayed = true;
        player.playVideo();
      } else {
        pendingPlay = true;
      }
    });
  }

  function setTitle(text) {
    var title = text || "CastleFM radio";
    /* Rebuild marquee content (duplicate span for a seamless loop). */
    titleInner.innerHTML = "";
    var a = document.createElement("span");
    a.textContent = title;
    var b = document.createElement("span");
    b.textContent = title;
    b.setAttribute("aria-hidden", "true");
    titleInner.appendChild(a);
    titleInner.appendChild(b);
    checkMarquee();
  }

  function checkMarquee() {
    if (!titleViewport || !titleInner) return;
    /* Only scroll when the title is wider than its viewport. */
    titleInner.classList.remove("is-marquee");
    var first = titleInner.firstElementChild;
    if (!first) return;
    if (first.scrollWidth > titleViewport.clientWidth) {
      titleInner.classList.add("is-marquee");
    }
  }

  window.addEventListener("resize", checkMarquee);

  function durationOf() {
    if (server && typeof server.durationSec === "number" && server.durationSec > 0) {
      return server.durationSec;
    }
    if (playerReady && player && typeof player.getDuration === "function") {
      var d = player.getDuration();
      if (d > 0) return d;
    }
    return 0;
  }

  function loadVideo(videoId, startSec) {
    if (!videoId) return;
    playerVideoId = videoId;
    var start = Math.max(0, Math.floor(startSec || 0));
    hideFallbackCard();
    showOverlay();
    if (playerReady && player) {
      player.loadVideoById(videoId, start);
    } else {
      pendingVideoId = { videoId: videoId, startSec: start };
    }
  }

  /* Apply the server snapshot to the player (force = load/seek even if close). */
  function applyServer(force) {
    if (!server || !server.videoId) return;
    if (!force && !live) return;
    var offset = server.offsetSec || 0;
    if (playerVideoId !== server.videoId) {
      loadVideo(server.videoId, offset);
      setTitle(server.title);
      var base = playlistIndexOf(server.videoId);
      if (base !== -1) localIdx = base;
      return;
    }
    /* Same track: correct drift if we're noticeably off the server clock. */
    if (playerReady && player && typeof player.getCurrentTime === "function") {
      var drift = Math.abs(player.getCurrentTime() - offset);
      if (force || drift > 3) {
        player.seekTo(offset, true);
      }
    } else if (force) {
      loadVideo(server.videoId, offset);
    }
  }

  function playlistIndexOf(videoId) {
    for (var i = 0; i < playlist.length; i++) {
      if (playlist[i].videoId === videoId) return i;
    }
    return -1;
  }

  function goLocal(delta) {
    if (!playlist.length) return;
    setLive(false);
    if (localIdx === -1) localIdx = playlistIndexOf(playerVideoId);
    localIdx = (localIdx + delta + playlist.length) % playlist.length;
    var entry = playlist[localIdx];
    loadVideo(entry.videoId, 0);
    setTitle(entry.title || serverTitleFor(entry.videoId));
  }

  function serverTitleFor(videoId) {
    if (server && server.videoId === videoId) return server.title;
    var idx = playlistIndexOf(videoId);
    if (idx !== -1 && playlist[idx].title) return playlist[idx].title;
    return null;
  }

  function extractVideoId(url) {
    if (typeof url !== "string") return null;
    var m = url.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    m = url.match(/[A-Za-z0-9_-]{11}/);
    return m ? m[0] : null;
  }

  function buildPlaylist(room) {
    var list = [];
    var seen = {};
    var urls = room && Array.isArray(room.botPlaylist) ? room.botPlaylist : [];
    var titles = room && room.botTitles ? room.botTitles : {};
    urls.forEach(function (url) {
      var id = extractVideoId(url);
      if (!id || seen[id]) return;
      seen[id] = true;
      list.push({ videoId: id, title: titles[id] || null });
    });
    if (list.length) playlist = list;
    if (server && server.videoId && playlistIndexOf(server.videoId) === -1) {
      playlist.push({ videoId: server.videoId, title: server.title });
    }
  }

  function pollQueue() {
    fetch(QUEUE_URL, { credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (data) {
        if (!data) {
          setStatus("CastleFM unreachable — retrying…", false);
          return;
        }
        var track = null;
        if (data.current && data.current.videoId) {
          var playedAt = data.current.playedAt ? Date.parse(data.current.playedAt) : NaN;
          track = {
            videoId: data.current.videoId,
            title: data.current.title || null,
            offsetSec: isNaN(playedAt) ? 0 : Math.max(0, (Date.now() - playedAt) / 1000),
            durationSec: null,
            startedAtMs: isNaN(playedAt) ? null : playedAt,
          };
        } else if (data.botCurrent && data.botCurrent.videoId) {
          track = {
            videoId: data.botCurrent.videoId,
            title: data.botCurrent.title || null,
            offsetSec: data.botCurrent.offsetSec || 0,
            durationSec: data.botCurrent.durationSec || null,
            startedAtMs: data.botCurrent.startedAt ? Date.parse(data.botCurrent.startedAt) : null,
          };
        }
        if (!track) {
          setStatus("CastleFM is off air right now", false);
          if (!playerVideoId) setTitle("CastleFM radio — off air");
          return;
        }
        var changed = serverKey !== track.videoId;
        server = track;
        serverKey = track.videoId;
        if (!playlist.length) {
          /* Room fetch unavailable — fall back to the observed server track. */
          playlist = [{ videoId: track.videoId, title: track.title }];
          localIdx = 0;
        }
        if (changed) {
          /* New server track: follow it only while LIVE. */
          if (live) {
            setTitle(track.title);
            applyServer(true);
          } else if (serverTitleFor(track.videoId) === track.title) {
            /* Keep local title; nothing to do. */
          }
        } else {
          applyServer(false);
        }
        if (live) setStatus("live · following CastleFM", true);
      })
      .catch(function () {
        setStatus("CastleFM unreachable — retrying…", false);
      });
  }

  function tick() {
    if (!playerReady || !player) return;
    var t = 0;
    try {
      t = player.getCurrentTime() || 0;
    } catch (e) {
      return;
    }
    var dur = durationOf();
    if (!scrubbing) {
      scrubEl.value = dur > 0 ? Math.min(100, (t / dur) * 100) : 0;
    }
    elapsedEl.textContent = fmtTime(t);
    totalEl.textContent = dur > 0 ? fmtTime(dur) : "--:--";
    if (failoverTitle()) return;
  }

  var titleSyncedFor = null;
  function failoverTitle() {
    /* Prefer the player's own title once metadata is available. */
    if (titleSyncedFor === playerVideoId) return false;
    try {
      var data = player.getVideoData && player.getVideoData();
      if (data && data.title && playerVideoId) {
        titleSyncedFor = playerVideoId;
        setTitle(data.title);
        var idx = playlistIndexOf(playerVideoId);
        if (idx !== -1 && !playlist[idx].title) playlist[idx].title = data.title;
        return true;
      }
    } catch (e) {
      /* getVideoData may throw before load — ignore. */
    }
    return false;
  }

  /* ---- Controls ---- */
  liveBtn.addEventListener("click", function () {
    setLive(true);
  });

  prevBtn.addEventListener("click", function () {
    goLocal(-1);
  });
  nextBtn.addEventListener("click", function () {
    goLocal(1);
  });

  scrubEl.addEventListener("pointerdown", function () {
    scrubbing = true;
    if (live) setLive(false);
  });
  scrubEl.addEventListener("input", function () {
    if (live) setLive(false);
    var dur = durationOf();
    if (dur > 0) {
      elapsedEl.textContent = fmtTime((parseFloat(scrubEl.value) / 100) * dur);
    }
  });
  scrubEl.addEventListener("change", function () {
    scrubbing = false;
    var dur = durationOf();
    if (playerReady && player && dur > 0) {
      player.seekTo((parseFloat(scrubEl.value) / 100) * dur, true);
      hasPlayed = true;
      hideOverlay();
      player.playVideo();
    }
  });
  scrubEl.addEventListener("pointerup", function () {
    scrubbing = false;
  });
  scrubWrap.addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (live) setLive(false);
    }
  });

  function syncMuteIcon() {
    var muted = true;
    try {
      muted = player && typeof player.isMuted === "function" ? player.isMuted() : true;
    } catch (e) {
      muted = true;
    }
    muteBtn.textContent = muted ? "\u{1F507}" : "\u{1F50A}";
    muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    if (playerReady && player && typeof player.getVolume === "function") {
      try {
        volumeEl.value = muted ? 0 : player.getVolume();
      } catch (e) {
        /* ignore */
      }
    }
  }

  muteBtn.addEventListener("click", function () {
    if (!playerReady || !player) return;
    var muted = player.isMuted();
    if (muted) {
      player.setMute(false);
      player.setVolume(lastVolume || 80);
    } else {
      player.setMute(true);
    }
    syncMuteIcon();
  });

  volumeEl.addEventListener("input", function () {
    if (!playerReady || !player) return;
    var v = parseInt(volumeEl.value, 10) || 0;
    if (v > 0) {
      lastVolume = v;
      player.setMute(false);
      player.setVolume(v);
    } else {
      player.setMute(true);
    }
    syncMuteIcon();
  });

  /* ---- YouTube IFrame API ---- */
  function onPlayerReady(event) {
    playerReady = true;
    /* Default MUTED: muted=1 playerVar + explicit setMute on ready. */
    player.setMute(true);
    player.setVolume(0);
    syncMuteIcon();
    if (pendingVideoId) {
      loadVideo(pendingVideoId.videoId, pendingVideoId.startSec);
      pendingVideoId = null;
    } else if (server) {
      applyServer(true);
    }
    if (fallbackEl) fallbackEl.hidden = true;
    hideFallbackCard();
    if (pendingPlay) {
      pendingPlay = false;
      hideOverlay();
      hasPlayed = true;
      player.playVideo();
    } else {
      showOverlay();
    }
  }

  function onPlayerStateChange(event) {
    if (event.data === window.YT.PlayerState.PLAYING) {
      hasPlayed = true;
      hideOverlay();
      hideFallbackCard();
      if (live || playerVideoId) {
        /* Keep playback rolling; the 5s poll corrects drift. */
      }
      failoverTitle();
    }
    if (event.data === window.YT.PlayerState.CUED && !hasPlayed) {
      showOverlay();
    }
    if (event.data === window.YT.PlayerState.ENDED && live) {
      pollQueue();
    }
  }

  function onPlayerError(event) {
    var code = event && event.data;
    if (code === 150 || code === 101 || code === 100) {
      showFallbackCard();
      setStatus("This track can't be embedded — listen on CastleFM", false);
    } else {
      if (fallbackEl) fallbackEl.hidden = false;
      setStatus("This track can't be embedded — listen on CastleFM", false);
    }
  }

  window.onYouTubeIframeAPIReady = function () {
    player = new window.YT.Player(videoBox, {
      width: "100%",
      height: "100%",
      host: "https://www.youtube-nocookie.com",
      playerVars: {
        autoplay: 0,
        mute: 1, /* muted by default */
        enablejsapi: 1,
        playsinline: 1,
        rel: 0,
        modestbranding: 1,
        origin: "https://castled.codes",
      },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerStateChange,
        onError: onPlayerError,
      },
    });
  };

  (function loadYouTubeApi() {
    if (window.YT && window.YT.Player) {
      window.onYouTubeIframeAPIReady();
      return;
    }
    var tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = function () {
      if (fallbackEl) fallbackEl.hidden = false;
      setStatus("YouTube unavailable — listen on CastleFM", false);
    };
    var first = document.getElementsByTagName("script")[0];
    first.parentNode.insertBefore(tag, first);
  })();

  /* ---- Boot ---- */
  setTitle("CastleFM radio");
  setStatus("connecting…", false);
  liveBtn.classList.add("is-live");
  liveBtn.setAttribute("aria-pressed", "true");

  fetch(ROOM_URL, { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(function (res) {
      return res.ok ? res.json() : null;
    })
    .then(function (data) {
      if (data) buildPlaylist(data.room || data);
    })
    .catch(function () {
      /* Playlist is best-effort; prev/next falls back to observed tracks. */
    });

  pollQueue();
  window.setInterval(pollQueue, POLL_MS);
  window.setInterval(tick, TICK_MS);
})();
