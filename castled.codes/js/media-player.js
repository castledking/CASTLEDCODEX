(function () {
  "use strict";

  var STORAGE_KEY = "castled.dashboard.media.v1";
  var MUTE_STORAGE_KEY = "castled.media.mute.v1";
  
  var playerContainer = document.getElementById("background-media-player");
  var muteBtn = document.getElementById("media-mute-btn");
  var muteIconOn = document.getElementById("mute-icon-on");
  var muteIconOff = document.getElementById("mute-icon-off");
  
  var currentMediaIndex = 0;
  var mediaItems = [];
  var isMuted = false;
  var currentPlayer = null;
  var youtubePlayer = null;
  var youtubeReady = false;
  var pendingYouTubeUrl = null;
  var soundCloudWidget = null;

  function loadMediaState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var data = JSON.parse(raw);
      return Array.isArray(data.media) ? data.media : [];
    } catch (_error) {
      return [];
    }
  }

  function loadMuteState() {
    try {
      var raw = localStorage.getItem(MUTE_STORAGE_KEY);
      return raw === "true";
    } catch (_error) {
      return false;
    }
  }

  function saveMuteState() {
    try {
      localStorage.setItem(MUTE_STORAGE_KEY, String(isMuted));
    } catch (_error) {
      // Ignore storage errors
    }
  }

  function extractYouTubeId(url) {
    var regex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
    var match = url.match(regex);
    return match ? match[1] : null;
  }

  function extractSoundCloudId(url) {
    // SoundCloud tracks are played via their widget API
    // We'll use the URL directly in the iframe
    return url;
  }

  function updateMuteButton() {
    if (!muteBtn || !muteIconOn || !muteIconOff) return;
    
    if (isMuted) {
      muteBtn.classList.add("is-muted");
      muteIconOn.hidden = true;
      muteIconOff.hidden = false;
    } else {
      muteBtn.classList.remove("is-muted");
      muteIconOn.hidden = false;
      muteIconOff.hidden = true;
    }
    
    if (currentPlayer) {
      if (currentPlayer.tagName === "VIDEO") {
        currentPlayer.muted = isMuted;
      } else if (youtubePlayer && youtubeReady) {
        if (isMuted) {
          youtubePlayer.mute();
        } else {
          youtubePlayer.unMute();
        }
      } else if (soundCloudWidget) {
        soundCloudWidget.setVolume(isMuted ? 0 : 100);
      }
    }
  }

  function clearPlayer() {
    if (!playerContainer) return;
    playerContainer.innerHTML = "";
    playerContainer.classList.remove("is-playing");
    currentPlayer = null;
    youtubePlayer = null;
    soundCloudWidget = null;
  }

  function playMP4(url) {
    clearPlayer();
    
    console.log("Playing MP4 video:", url);
    
    var video = document.createElement("video");
    video.autoplay = true;
    video.loop = true;
    video.muted = isMuted;
    video.playsInline = true;
    video.className = "background-media-video";
    
    var source = document.createElement("source");
    source.src = url;
    source.type = "video/mp4";
    
    video.appendChild(source);
    playerContainer.appendChild(video);
    playerContainer.classList.add("is-playing");
    
    currentPlayer = video;
    
    video.addEventListener("loadeddata", function () {
      console.log("MP4 video loaded successfully");
    });
    
    video.addEventListener("error", function () {
      console.error("Failed to load video:", url);
      playNextMedia();
    });
  }

  function loadYouTubeAPI() {
    if (window.YT && window.YT.Player) {
      youtubeReady = true;
      if (pendingYouTubeUrl) {
        playYouTube(pendingYouTubeUrl);
        pendingYouTubeUrl = null;
      }
      return;
    }
    
    var tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    var firstScriptTag = document.getElementsByTagName("script")[0];
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
    
    window.onYouTubeIframeAPIReady = function () {
      youtubeReady = true;
      console.log("YouTube API ready");
      if (pendingYouTubeUrl) {
        console.log("Playing pending YouTube video:", pendingYouTubeUrl);
        playYouTube(pendingYouTubeUrl);
        pendingYouTubeUrl = null;
      } else if (mediaItems.length > 0 && mediaItems[currentMediaIndex] && mediaItems[currentMediaIndex].type === "youtube") {
        playYouTube(mediaItems[currentMediaIndex].url);
      }
    };
  }

  function playYouTube(url) {
    clearPlayer();
    
    var videoId = extractYouTubeId(url);
    if (!videoId) {
      console.error("Invalid YouTube URL:", url);
      playNextMedia();
      return;
    }
    
    console.log("Playing YouTube video:", videoId);
    
    // Check if we're on a dashboard page
    var isDashboard = document.body.classList.contains("dashboard-page");
    
    var iframe = document.createElement("div");
    iframe.id = "youtube-player-" + Date.now();
    playerContainer.appendChild(iframe);
    playerContainer.classList.add("is-playing");
    
    if (!youtubeReady) {
      console.log("YouTube API not ready, loading...");
      pendingYouTubeUrl = url;
      loadYouTubeAPI();
      return;
    }
    
    // Player vars - show controls on dashboard, hide on home page
    var playerVars = {
      autoplay: 1,
      loop: 1,
      playlist: videoId,
      disablekb: isDashboard ? 0 : 1,
      fs: isDashboard ? 1 : 0,
      modestbranding: 1,
      rel: 0,
      showinfo: 0,
      iv_load_policy: 3,
      cc_load_policy: 0,
    };
    
    // Only hide controls on home page
    if (!isDashboard) {
      playerVars.controls = 0;
    }
    
    youtubePlayer = new YT.Player(iframe.id, {
      videoId: videoId,
      playerVars: playerVars,
      events: {
        onReady: function (event) {
          console.log("YouTube player ready");
          currentPlayer = event.target.getIframe();
          event.target.setVolume(isMuted ? 0 : 100);
          event.target.playVideo();
        },
        onError: function (event) {
          console.error("YouTube player error:", event.data);
          playNextMedia();
        },
        onStateChange: function (event) {
          if (event.data === YT.PlayerState.ENDED) {
            event.target.playVideo();
          }
        },
      },
    });
  }

  function loadSoundCloudAPI() {
    if (window.SC) {
      return;
    }
    
    var tag = document.createElement("script");
    tag.src = "https://w.soundcloud.com/player/api.js";
    var firstScriptTag = document.getElementsByTagName("script")[0];
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
    
    console.log("Loading SoundCloud API");
  }

  function playSoundCloud(url) {
    clearPlayer();
    soundCloudWidget = null;
    
    console.log("Playing SoundCloud track:", url);
    
    // Check if we're on a dashboard page
    var isDashboard = document.body.classList.contains("dashboard-page");
    
    // Hidden iframe for SoundCloud Widget API
    var iframe = document.createElement("iframe");
    iframe.src = "https://w.soundcloud.com/player/?url=" + encodeURIComponent(url) + "&auto_play=false&hide_related=false&show_comments=false&show_user=false&show_reposts=false&visual=false";
    iframe.allow = "autoplay";
    iframe.className = "soundcloud-hidden-iframe";
    iframe.id = "sc-widget";
    
    if (isDashboard) {
      // Show full widget with controls on dashboard
      var playerWrapper = document.createElement("div");
      playerWrapper.className = "soundcloud-player-wrapper";
      playerWrapper.id = "soundcloud-player-" + Date.now();
      
      // Close button
      var closeBtn = document.createElement("button");
      closeBtn.className = "soundcloud-close-btn";
      closeBtn.innerHTML = "×";
      closeBtn.setAttribute("aria-label", "Close SoundCloud player");
      closeBtn.addEventListener("click", function () {
        clearPlayer();
      });
      
      // Player controls container
      var controls = document.createElement("div");
      controls.className = "soundcloud-controls";
      
      // Top row with play button and time
      var controlsTop = document.createElement("div");
      controlsTop.className = "soundcloud-controls-top";
      
      // Play/pause button
      var playPauseBtn = document.createElement("button");
      playPauseBtn.className = "soundcloud-play-btn";
      playPauseBtn.innerHTML = "▶";
      playPauseBtn.setAttribute("aria-label", "Play/Pause");
      playPauseBtn.addEventListener("click", function () {
        if (soundCloudWidget) {
          soundCloudWidget.isPaused(function (paused) {
            if (paused) {
              soundCloudWidget.play();
              playPauseBtn.innerHTML = "⏸";
            } else {
              soundCloudWidget.pause();
              playPauseBtn.innerHTML = "▶";
            }
          });
        }
      });
      
      // Time display
      var timeDisplay = document.createElement("div");
      timeDisplay.className = "soundcloud-time";
      timeDisplay.textContent = "0:00 / 0:00";
      
      controlsTop.appendChild(playPauseBtn);
      controlsTop.appendChild(timeDisplay);
      
      // Progress bar
      var progressContainer = document.createElement("div");
      progressContainer.className = "soundcloud-progress-container";
      
      var progressBar = document.createElement("div");
      progressBar.className = "soundcloud-progress-bar";
      progressBar.setAttribute("role", "slider");
      progressBar.setAttribute("aria-label", "Seek");
      progressBar.setAttribute("aria-valuemin", "0");
      progressBar.setAttribute("aria-valuemax", "100");
      progressBar.setAttribute("aria-valuenow", "0");
      
      var progressFill = document.createElement("div");
      progressFill.className = "soundcloud-progress-fill";
      
      progressBar.appendChild(progressFill);
      progressContainer.appendChild(progressBar);
      
      // Volume control
      var volumeContainer = document.createElement("div");
      volumeContainer.className = "soundcloud-volume-container";
      
      var volumeIcon = document.createElement("span");
      volumeIcon.className = "soundcloud-volume-icon";
      volumeIcon.innerHTML = "🔊";
      
      var volumeSlider = document.createElement("input");
      volumeSlider.type = "range";
      volumeSlider.className = "soundcloud-volume-slider";
      volumeSlider.min = "0";
      volumeSlider.max = "100";
      volumeSlider.value = isMuted ? "0" : "100";
      volumeSlider.setAttribute("aria-label", "Volume");
      
      volumeSlider.addEventListener("input", function () {
        var volume = parseInt(volumeSlider.value, 10);
        if (soundCloudWidget) {
          soundCloudWidget.setVolume(volume);
        }
        if (volume === 0) {
          volumeIcon.innerHTML = "🔇";
        } else if (volume < 50) {
          volumeIcon.innerHTML = "🔉";
        } else {
          volumeIcon.innerHTML = "🔊";
        }
      });
      
      volumeContainer.appendChild(volumeIcon);
      volumeContainer.appendChild(volumeSlider);
      
      // Visualizer canvas
      var visualizerCanvas = document.createElement("canvas");
      visualizerCanvas.className = "soundcloud-visualizer";
      visualizerCanvas.width = 300;
      visualizerCanvas.height = 60;
      
      // Assemble controls
      controls.appendChild(controlsTop);
      controls.appendChild(progressContainer);
      controls.appendChild(volumeContainer);
      
      playerWrapper.appendChild(closeBtn);
      playerWrapper.appendChild(visualizerCanvas);
      playerWrapper.appendChild(controls);
      playerWrapper.appendChild(iframe);
      playerContainer.appendChild(playerWrapper);
      playerContainer.classList.add("is-playing");
      
      currentPlayer = iframe;
      
      // Audio context for visualizer
      var audioContext = null;
      var analyser = null;
      var animationId = null;
      
      // Wait for the widget to load
      var checkInterval = setInterval(function () {
        if (window.SC && window.SC.Widget) {
          clearInterval(checkInterval);
          
          try {
            soundCloudWidget = window.SC.Widget(iframe);
            
            soundCloudWidget.bind(window.SC.Widget.Events.READY, function () {
              console.log("SoundCloud widget ready");
              
              // Try to play
              soundCloudWidget.play();
              playPauseBtn.innerHTML = "⏸";
              
              // Set initial volume
              soundCloudWidget.setVolume(isMuted ? 0 : 100);
              volumeSlider.value = isMuted ? "0" : "100";
              
              // Update progress and time
              soundCloudWidget.bind(window.SC.Widget.Events.PLAY_PROGRESS, function (data) {
                var currentPos = data.currentPosition / 1000; // Convert to seconds
                var duration = data.duration / 1000; // Convert to seconds
                
                var progressPercent = (currentPos / duration) * 100;
                progressFill.style.width = progressPercent + "%";
                progressBar.setAttribute("aria-valuenow", progressPercent.toString());
                
                timeDisplay.textContent = formatTime(currentPos) + " / " + formatTime(duration);
                
                // Enable scrubbing
                progressBar.onclick = function (e) {
                  var rect = progressBar.getBoundingClientRect();
                  var clickX = e.clientX - rect.left;
                  var percent = clickX / rect.width;
                  soundCloudWidget.seekTo(duration * percent * 1000);
                };
              });
              
              soundCloudWidget.bind(window.SC.Widget.Events.PLAY, function () {
                console.log("SoundCloud track playing");
                playPauseBtn.innerHTML = "⏸";
                startVisualizer();
              });
              
              soundCloudWidget.bind(window.SC.Widget.Events.PAUSE, function () {
                console.log("SoundCloud track paused");
                playPauseBtn.innerHTML = "▶";
                stopVisualizer();
              });
              
              soundCloudWidget.bind(window.SC.Widget.Events.FINISH, function () {
                console.log("SoundCloud track finished");
                playPauseBtn.innerHTML = "▶";
                stopVisualizer();
              });
              
              soundCloudWidget.bind(window.SC.Widget.Events.ERROR, function (error) {
                console.error("SoundCloud widget error:", error);
              });
            });
            
            function formatTime(seconds) {
              var mins = Math.floor(seconds / 60);
              var secs = Math.floor(seconds % 60);
              return mins + ":" + (secs < 10 ? "0" : "") + secs;
            }
            
            function startVisualizer() {
              // Simple animated visualizer (since we can't access actual audio data from SoundCloud)
              if (animationId) cancelAnimationFrame(animationId);
              
              var ctx = visualizerCanvas.getContext("2d");
              var bars = 30;
              var barWidth = visualizerCanvas.width / bars;
              
              function draw() {
                ctx.clearRect(0, 0, visualizerCanvas.width, visualizerCanvas.height);
                
                for (var i = 0; i < bars; i++) {
                  var height = Math.random() * 50 + 10;
                  var hue = 120 + (i / bars) * 60; // Green to blue gradient
                  ctx.fillStyle = "hsl(" + hue + ", 70%, 50%)";
                  ctx.fillRect(i * barWidth, visualizerCanvas.height - height, barWidth - 2, height);
                }
                
                animationId = requestAnimationFrame(draw);
              }
              
              draw();
            }
            
            function stopVisualizer() {
              if (animationId) {
                cancelAnimationFrame(animationId);
                animationId = null;
              }
              var ctx = visualizerCanvas.getContext("2d");
              ctx.clearRect(0, 0, visualizerCanvas.width, visualizerCanvas.height);
            }
            
          } catch (e) {
            console.error("Error initializing SoundCloud widget:", e);
          }
        }
      }, 500);
      
      // Timeout after 10 seconds
      setTimeout(function () {
        clearInterval(checkInterval);
      }, 10000);
      
    } else {
      // On home page - just hidden iframe for background playback
      playerContainer.appendChild(iframe);
      playerContainer.classList.add("is-playing");
      currentPlayer = iframe;
      
      // Load the SoundCloud Widget API
      loadSoundCloudAPI();
      
      // Wait for the widget to load and play
      var checkInterval = setInterval(function () {
        if (window.SC && window.SC.Widget) {
          clearInterval(checkInterval);
          
          try {
            soundCloudWidget = window.SC.Widget(iframe);
            
            soundCloudWidget.bind(window.SC.Widget.Events.READY, function () {
              console.log("SoundCloud widget ready (background mode)");
              
              // Try to play
              soundCloudWidget.play();
              
              // Set initial volume
              soundCloudWidget.setVolume(isMuted ? 0 : 100);
              
              // Auto-play next track when finished
              soundCloudWidget.bind(window.SC.Widget.Events.FINISH, function () {
                console.log("SoundCloud track finished, playing next");
                playNextMedia();
              });
              
              soundCloudWidget.bind(window.SC.Widget.Events.ERROR, function (error) {
                console.error("SoundCloud widget error:", error);
                playNextMedia();
              });
            });
            
          } catch (e) {
            console.error("Error initializing SoundCloud widget:", e);
          }
        }
      }, 500);
      
      // Timeout after 10 seconds
      setTimeout(function () {
        clearInterval(checkInterval);
      }, 10000);
    }
  }

  function playMedia(media) {
    if (!media) return;
    
    switch (media.type) {
      case "mp4":
        playMP4(media.url);
        break;
      case "youtube":
        playYouTube(media.url);
        break;
      case "soundcloud":
        playSoundCloud(media.url);
        break;
      default:
        console.error("Unknown media type:", media.type);
        playNextMedia();
    }
  }

  function playNextMedia() {
    if (mediaItems.length === 0) return;
    
    currentMediaIndex = (currentMediaIndex + 1) % mediaItems.length;
    playMedia(mediaItems[currentMediaIndex]);
  }

  function startPlayback() {
    mediaItems = loadMediaState();
    
    if (mediaItems.length === 0) return;
    
    isMuted = loadMuteState();
    updateMuteButton();
    
    // Start with the first media item
    currentMediaIndex = 0;
    playMedia(mediaItems[currentMediaIndex]);
    
    // Pre-load YouTube API if needed
    if (mediaItems.some(function (m) { return m.type === "youtube"; })) {
      loadYouTubeAPI();
    }
  }

  function toggleMute() {
    isMuted = !isMuted;
    saveMuteState();
    updateMuteButton();
  }

  // Initialize
  if (muteBtn) {
    muteBtn.addEventListener("click", toggleMute);
  }

  // Start playback when page loads
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startPlayback);
  } else {
    startPlayback();
  }

  // Listen for storage changes to update media in real-time
  window.addEventListener("storage", function (event) {
    if (event.key === STORAGE_KEY) {
      mediaItems = loadMediaState();
      if (mediaItems.length > 0) {
        currentMediaIndex = 0;
        playMedia(mediaItems[currentMediaIndex]);
      } else {
        clearPlayer();
      }
    }
  });

  // Listen for custom playMedia event from dashboard
  window.addEventListener("playMedia", function (event) {
    var media = event.detail;
    if (media) {
      // Find the media in our list and play it
      var index = mediaItems.findIndex(function (m) {
        return m.id === media.id;
      });
      if (index !== -1) {
        currentMediaIndex = index;
        playMedia(media);
      } else {
        // If not in list, just play it directly
        playMedia(media);
      }
    }
  });
})();
