/**
 * Dashboard "Backgrounds" tab — the admin picks the animated background that
 * every visitor gets on the castled.codes home page.
 *
 * The effects come from js/background-effect.js (ported from the Nebula fork of
 * Blueprint / PandoraLauncher). Each tile draws a designer still via
 * NebulaBackgroundEffects.still() and plays the real effect on hover via
 * .animate(), so what you preview is exactly what visitors see.
 */
(function () {
    "use strict";

    var EFFECT_META = [
        { id: "none", label: "None" },
        { id: "random", label: "Random (Shuffle)" },
        { id: "matrixrain", label: "Matrix Rain" },
        { id: "enchantmenttable", label: "Enchantment Table" },
        { id: "nebulawaves", label: "Nebula Waves" },
        { id: "nebulaparticles", label: "Nebula Particles" },
        { id: "nebulagrid", label: "Nebula Grid" },
        { id: "nebulavoxels", label: "Nebula Voxels" },
        { id: "nebulalightning", label: "Nebula Lightning" },
        { id: "liquidchrome", label: "Liquid Chrome" },
        { id: "retrogrid", label: "Retro Grid" },
    ];

    var api = window.NebulaBackgroundEffects;
    var palette = api
        ? api.makePalette("#61f1ff", "#0d1117")
        : null;

    var gridEl = document.getElementById("bg-picker-grid");
    var saveBtn = document.getElementById("bg-save-btn");
    var statusEl = document.getElementById("bg-status");
    var qualityEl = document.getElementById("bg-quality");

    var selectedEffect = "none";
    var currentEffect = "none";
    var playing = null; // { canvas, handle }

    function setStatus(message, tone) {
        if (!statusEl) return;
        statusEl.textContent = message || "";
        statusEl.className = "bg-picker-status" + (tone ? " is-" + tone : "");
    }

    function stopPlaying() {
        if (!playing) return;
        playing.handle.stop();
        playing.canvas.clearRect(0, 0, playing.canvas.canvas.width, playing.canvas.canvas.height);
        if (playing.tile) {
            playing.tile.classList.remove("is-playing");
        }
        playing = null;
    }

    function drawStill(tileCanvas, effect) {
        if (!api || !tileCanvas || effect === "none" || effect === "random") return;
        api.still(tileCanvas, effect, {
            quality: "low",
            palette: palette,
            paintBase: true,
        });
    }

    function playTile(tile) {
        if (!api) return;
        var effect = tile.getAttribute("data-effect");
        var tileCanvas = tile.querySelector("canvas");
        if (effect === "none" || effect === "random" || !tileCanvas) return;
        stopPlaying();
        tileCanvas.getContext("2d").clearRect(0, 0, tileCanvas.width, tileCanvas.height);
        tile.classList.add("is-playing");
        playing = {
            tile: tile,
            canvas: tileCanvas,
            handle: api.animate(tileCanvas, effect, {
                quality: "low",
                palette: palette,
                paintBase: true,
            }),
        };
    }

    function buildTiles() {
        EFFECT_META.forEach(function (meta) {
            var tile = document.createElement("button");
            tile.type = "button";
            tile.className = "bg-picker-option";
            tile.setAttribute("data-effect", meta.id);
            tile.setAttribute("aria-pressed", "false");

            if (meta.id === "none") {
                var nonePreview = document.createElement("div");
                nonePreview.className = "bg-picker-preview bg-picker-preview--none";
                nonePreview.textContent = "∅";
                tile.appendChild(nonePreview);
            } else if (meta.id === "random") {
                var randomPreview = document.createElement("div");
                randomPreview.className = "bg-picker-preview bg-picker-preview--random";
                randomPreview.innerHTML =
                    '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                    '<polyline points="16 3 21 3 21 8"></polyline>' +
                    '<line x1="4" y1="20" x2="21" y2="3"></line>' +
                    '<polyline points="21 16 21 21 16 21"></polyline>' +
                    '<line x1="15" y1="15" x2="21" y2="21"></line>' +
                    '<line x1="4" y1="4" x2="9" y2="9"></line>' +
                    "</svg>";
                tile.appendChild(randomPreview);
            } else {
                var tileCanvas = document.createElement("canvas");
                tileCanvas.className = "bg-picker-preview";
                tile.appendChild(tileCanvas);
            }

            var badge = document.createElement("span");
            badge.className = "bg-picker-current-badge";
            badge.textContent = "In use";
            tile.appendChild(badge);

            var live = document.createElement("span");
            live.className = "bg-picker-live";
            live.textContent = "Preview";
            tile.appendChild(live);

            var name = document.createElement("span");
            name.className = "bg-picker-name";
            name.textContent = meta.label;
            tile.appendChild(name);

            tile.addEventListener("click", function () {
                selectedEffect = meta.id;
                refreshSelection();
            });
            tile.addEventListener("mouseenter", function () {
                playTile(tile);
            });
            tile.addEventListener("mouseleave", stopPlaying);
            tile.addEventListener("focus", function () {
                playTile(tile);
            });
            tile.addEventListener("blur", stopPlaying);

            gridEl.appendChild(tile);
        });

        // Draw the designer stills once the tiles have their final size.
        requestAnimationFrame(function () {
            gridEl.querySelectorAll(".bg-picker-option").forEach(function (tile) {
                drawStill(tile.querySelector("canvas"), tile.getAttribute("data-effect"));
            });
        });
        if (!api) {
            setStatus("Background engine failed to load — tiles won't preview.", "error");
        }
    }

    function refreshSelection() {
        gridEl.querySelectorAll(".bg-picker-option").forEach(function (tile) {
            var isSelected = tile.getAttribute("data-effect") === selectedEffect;
            tile.classList.toggle("is-selected", isSelected);
            tile.setAttribute("aria-pressed", String(isSelected));
            tile.classList.toggle(
                "is-current",
                tile.getAttribute("data-effect") === currentEffect,
            );
        });
    }

    function loadCurrent() {
        fetch("/api/site-config", {
            credentials: "same-origin",
            headers: { Accept: "application/json" },
        })
            .then(function (response) {
                return response.ok ? response.json() : null;
            })
            .then(function (config) {
                if (!config) return;
                currentEffect =
                    config.backgroundEffect === "random" ||
                    (config.backgroundEffect &&
                        api &&
                        api.EFFECTS.indexOf(config.backgroundEffect) !== -1)
                        ? config.backgroundEffect
                        : "none";
                selectedEffect = currentEffect;
                if (config.backgroundQuality && qualityEl) {
                    qualityEl.value = config.backgroundQuality;
                }
                refreshSelection();
                setStatus(
                    currentEffect === "none"
                        ? "No animated background is set. Pick one and hit apply."
                        : currentEffect === "random"
                          ? 'Currently "Random (Shuffle)" — visitors get a different animation on every visit. Pick another and hit apply.'
                          : 'Currently "' + labelFor(currentEffect) + '". Pick another and hit apply.',
                );
            })
            .catch(function () {
                setStatus("Couldn't load the current background choice.", "error");
            });
    }

    function labelFor(effectId) {
        var match = EFFECT_META.find(function (meta) {
            return meta.id === effectId;
        });
        return match ? match.label : effectId;
    }

    function save() {
        if (!saveBtn) return;
        saveBtn.disabled = true;
        setStatus("Saving...");
        fetch("/api/admin/site-config", {
            method: "POST",
            credentials: "same-origin",
            headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify({
                backgroundEffect: selectedEffect === "none" ? "" : selectedEffect,
                backgroundQuality: qualityEl ? qualityEl.value : "",
            }),
        })
            .then(function (response) {
                if (!response.ok) {
                    return response
                        .json()
                        .catch(function () {
                            return {};
                        })
                        .then(function (body) {
                            throw new Error(body.error || "Save failed (" + response.status + ")");
                        });
                }
                return response.json();
            })
            .then(function () {
                currentEffect = selectedEffect;
                refreshSelection();
                setStatus(
                    selectedEffect === "none"
                        ? "Saved — the home page no longer uses an animated background."
                        : selectedEffect === "random"
                          ? "Saved — visitors now get a randomly shuffled animation on every visit."
                          : 'Saved — visitors now get "' + labelFor(selectedEffect) + '" on the home page.',
                    "success",
                );
            })
            .catch(function (error) {
                setStatus(error.message || "Save failed.", "error");
            })
            .finally(function () {
                saveBtn.disabled = false;
            });
    }

    if (saveBtn) saveBtn.addEventListener("click", save);
    window.addEventListener("beforeunload", function () {
        stopPlaying();
    });

    buildTiles();
    refreshSelection();
    loadCurrent();
})();
