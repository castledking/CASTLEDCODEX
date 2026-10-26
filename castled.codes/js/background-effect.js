/*
 * Animated panel backgrounds, ported from PandoraLauncher-Enhanced
 * (crates/frontend/src/component/background_effect.rs).
 *
 * Every effect is a pure function of time: particle `i` is wherever its hashed speed and phase put
 * it at `time`, and nothing is simulated from one frame to the next. Pausing is just not advancing
 * the clock, and the Nebula Designer draws a still of each one for its picker.
 *
 * Runs itself on <canvas id="nebula-background-effect" data-effect="..."> when present, and
 * exposes window.NebulaBackgroundEffects for the designer previews.
 */
(function () {
  'use strict';

  const PI = Math.PI;
  const TAU = Math.PI * 2;

  const QUALITY = {
    low: { fps: 24, density: 0.45 },
    medium: { fps: 40, density: 0.7 },
    high: { fps: 60, density: 1.0 },
  };

  // ---------------------------------------------------------------- colour

  /** An sRGB colour with alpha, all channels 0..1. */
  class Color {
    constructor(r, g, b, a = 1) {
      this.r = r; this.g = g; this.b = b; this.a = a;
    }

    static parse(css, fallback) {
      const value = (css || '').trim();
      let m = /^#([0-9a-f]{3,8})$/i.exec(value);
      if (m) {
        let hex = m[1];
        if (hex.length <= 4) hex = hex.split('').map((c) => c + c).join('');
        const n = (i) => parseInt(hex.substr(i, 2), 16) / 255;
        return new Color(n(0), n(2), n(4), hex.length === 8 ? n(6) : 1);
      }
      m = /^rgba?\(([^)]+)\)$/i.exec(value);
      if (m) {
        const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
        return new Color(p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1);
      }
      return fallback;
    }

    static hsla(h, s, l, a = 1) {
      h = ((h % 1) + 1) % 1;
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      const channel = (t) => {
        t = ((t % 1) + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      return new Color(channel(h + 1 / 3), channel(h), channel(h - 1 / 3), a);
    }

    hsl() {
      const { r, g, b } = this;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const l = (max + min) / 2;
      if (max === min) return { h: 0, s: 0, l };
      const d = max - min;
      const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      let h;
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      return { h: h / 6, s, l };
    }

    /** `factor` is how much of this colour to keep, as in gpui-component's `mix`. */
    mix(other, factor) {
      const inv = 1 - factor;
      return new Color(
        this.r * factor + other.r * inv,
        this.g * factor + other.g * inv,
        this.b * factor + other.b * inv,
        this.a * factor + other.a * inv,
      );
    }

    /** Multiplies the alpha, as gpui's `Hsla::opacity`. */
    opacity(factor) {
      return new Color(this.r, this.g, this.b, this.a * Math.max(0, Math.min(1, factor)));
    }

    darken(factor) {
      const { h, s, l } = this.hsl();
      return Color.hsla(h, s, l * (1 - factor), this.a);
    }

    saturation(value) {
      const { h, l } = this.hsl();
      return Color.hsla(h, value, l, this.a);
    }

    css() {
      const c = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
      return `rgba(${c(this.r)},${c(this.g)},${c(this.b)},${Math.max(0, Math.min(1, this.a)).toFixed(3)})`;
    }
  }

  const WHITE = new Color(1, 1, 1, 1);

  /** The colours effects are drawn in, taken from the Nebula palette. */
  function makePalette(accentCss, backgroundCss) {
    const accent = Color.parse(accentCss, new Color(0.38, 0.55, 0.98));
    const background = Color.parse(backgroundCss, new Color(0.02, 0.02, 0.02));
    return {
      baseTop: background.mix(accent, 0.9),
      baseBottom: background.darken(0.3),
      accent,
      highlight: accent.mix(WHITE, 0.45),
      shifted(turns) {
        const { h, s, l } = accent.hsl();
        return Color.hsla(h + turns, s, l, accent.a);
      },
    };
  }

  /** Reads the palette the panel is themed with, from Nebula's CSS variables. */
  function paletteFromPage() {
    const style = getComputedStyle(document.documentElement);
    return makePalette(
      style.getPropertyValue('--pageButtonDefault') || style.getPropertyValue('--sidebarButtonActive'),
      style.getPropertyValue('--pageBackground'),
    );
  }

  // ---------------------------------------------------------------- hashing

  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;

  /** A uniformly distributed value in 0..1, the same every time for the same inputs. */
  function hash(a, b) {
    let x = (Math.imul(a >>> 0, 0x9e3779b1) ^ rotl(Math.imul(b >>> 0, 0x85ebca77) >>> 0, 13) ^ 0x2545f491) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b) >>> 0;
    x ^= x >>> 16;
    return (x >>> 8) / 16777216;
  }

  function hash3(a, b, c) {
    return hash(a, (Math.imul(b >>> 0, 0x27d4eb2f) ^ Math.imul(c >>> 0, 0x165667b1)) >>> 0);
  }

  const pick = (items, value) => items[Math.min(Math.floor(value * items.length), items.length - 1)];
  const remEuclid = (a, m) => ((a % m) + m) % m;

  const LIGHTNING_SLOTS = 3;

  /** Whether lightning slot `slot` is striking at `time`: [strike, brightness], or null. */
  function lightningStrike(slot, time) {
    const period = 2.6 + hash(slot, 1) * 3.2;
    const shifted = time + hash(slot, 2) * period;
    const cycle = Math.floor(shifted / period) >>> 0;
    const local = shifted - cycle * period;
    const duration = 0.45;
    if (local > duration || hash3(slot, cycle, 3) < 0.3) return null;
    return [cycle, (1 - local / duration) * (0.65 + 0.35 * Math.abs(Math.sin(local * 55)))];
  }

  const MATRIX_GLYPHS = [
    '0', '1', '2', '3', '4', '5', '7', '8', '9', 'A', 'B', 'C', 'E', 'F', 'K', 'M', 'N', 'R', 'T', 'X', 'Z', ':', '=',
    '+', '*', '<', '>', 'ｱ', 'ｲ', 'ｳ', 'ｴ', 'ｵ', 'ｶ', 'ｷ', 'ｸ', 'ｹ', 'ｺ', 'ｻ', 'ｼ', 'ｽ', 'ｾ', 'ｿ', 'ﾀ', 'ﾁ', 'ﾂ', 'ﾃ',
    'ﾄ', 'ﾅ', 'ﾆ', 'ﾇ', 'ﾈ', 'ﾊ', 'ﾋ', 'ﾌ', 'ﾍ', 'ﾎ', 'ﾏ', 'ﾐ', 'ﾑ', 'ﾒ', 'ﾓ', 'ﾔ', 'ﾕ', 'ﾖ', 'ﾗ', 'ﾘ', 'ﾜ',
  ];

  /** Lookalikes for the Standard Galactic Alphabet the enchanting table writes in. */
  const RUNE_GLYPHS = [
    'ᔑ', 'ʖ', 'ᓵ', '↸', 'ᒷ', '⎓', '⊣', '⍑', '╎', '⋮', 'ꖌ', 'ꖎ', 'ᒲ', 'リ', 'ᑑ', '∷', 'ᓭ', 'ℸ', '⚍', '⍊', '∴', '⨅',
  ];

  // ---------------------------------------------------------------- painter

  class Painter {
    constructor(ctx, w, h, time, density, palette) {
      this.ctx = ctx;
      this.w = w;
      this.h = h;
      // Wrapped so very long sessions don't lose precision; nothing repeats over that span
      this.t = time % 100000;
      this.density = density;
      this.palette = palette;
    }

    count(full) {
      return Math.max(1, Math.round(full * this.density));
    }

    /** A CSS-style linear gradient (0 = to top, 90 = to right, 180 = to bottom) over a box. */
    gradient(angle, x, y, w, h, from, to) {
      let g;
      switch (angle) {
        case 0: g = this.ctx.createLinearGradient(x, y + h, x, y); break;
        case 90: g = this.ctx.createLinearGradient(x, y, x + w, y); break;
        case 270: g = this.ctx.createLinearGradient(x + w, y, x, y); break;
        default: g = this.ctx.createLinearGradient(x, y, x, y + h); break;
      }
      g.addColorStop(0, from.css());
      g.addColorStop(1, to.css());
      return g;
    }

    rect(x, y, w, h, fill) {
      this.ctx.fillStyle = fill instanceof Color ? fill.css() : fill;
      this.ctx.fillRect(x, y, w, h);
    }

    dot(x, y, radius, color) {
      const ctx = this.ctx;
      ctx.fillStyle = color.css();
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fill();
    }

    /** A soft round glow, like the blurred shadow of a circle of `radius`. */
    glow(x, y, radius, blur, color) {
      const outer = radius + blur;
      if (outer <= 0) return;
      const g = this.ctx.createRadialGradient(x, y, 0, x, y, outer);
      g.addColorStop(0, color.css());
      g.addColorStop(Math.max(0, radius - blur * 0.5) / outer, color.css());
      g.addColorStop(1, color.opacity(0).css());
      this.ctx.fillStyle = g;
      this.ctx.fillRect(x - outer, y - outer, outer * 2, outer * 2);
    }

    polyline(points, width, color) {
      if (!points.length) return;
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
      ctx.lineWidth = width;
      ctx.strokeStyle = color.css();
      ctx.stroke();
    }

    /** Many separate straight lines in one style, drawn as a single path. */
    segments(lines, width, color) {
      if (!lines.length) return;
      const ctx = this.ctx;
      ctx.beginPath();
      for (const [[x1, y1], [x2, y2]] of lines) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.lineWidth = width;
      ctx.strokeStyle = color.css();
      ctx.stroke();
    }

    polygon(points, fill) {
      if (!points.length) return;
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
      ctx.closePath();
      ctx.fillStyle = fill instanceof Color ? fill.css() : fill;
      ctx.fill();
    }

    glyph(text, x, y, color) {
      this.ctx.fillStyle = color.css();
      this.ctx.fillText(text, x, y);
    }

    matrixrain() {
      const ctx = this.ctx;
      ctx.font = '15px ui-monospace, "JetBrains Mono", "Cascadia Mono", Menlo, Consolas, monospace';
      ctx.textBaseline = 'top';
      const cell = 18;
      const columns = Math.ceil(this.w / cell) + 1;
      const rows = Math.ceil(this.h / cell) + 1;
      const streams = this.density < 0.5 ? 1 : 2;
      const accent = this.palette.accent;
      const head = this.palette.highlight.mix(WHITE, 0.6).opacity(0.95);

      for (let column = 0; column < columns; column++) {
        if (hash(column, 1) > 0.3 + 0.7 * this.density) continue;
        for (let stream = 0; stream < streams; stream++) {
          const seed = column * 7 + stream;
          const speed = 4 + hash(seed, 2) * 9;
          const length = 6 + Math.trunc(hash(seed, 3) * 18);
          const cycle = (rows + length) * (1 + hash(seed, 4) * 0.8);
          const headRow = Math.trunc((this.t * speed + hash(seed, 5) * cycle) % cycle);

          for (let k = 0; k < length; k++) {
            const row = headRow - k;
            if (row < 0 || row >= rows) continue;
            const flicker = Math.trunc(this.t * (0.8 + hash3(column, row, 6) * 2.5));
            const text = pick(MATRIX_GLYPHS, hash3(column, row, flicker));
            const color = k === 0 ? head : accent.opacity(Math.pow(1 - k / length, 1.6) * 0.8);
            this.glyph(text, column * cell + 2, row * cell, color);
          }
        }
      }
    }

    enchantmenttable() {
      const ctx = this.ctx;
      ctx.textBaseline = 'top';
      const violet = this.palette.shifted(0.12).mix(WHITE, 0.55);
      const highlight = this.palette.highlight;
      const { w, h } = this;

      // A faint glow low in the middle, where the table would be
      this.glow(w * 0.5, h * 0.82, Math.min(w, h) * 0.12, Math.min(w, h) * 0.35, this.palette.accent.opacity(0.18));

      const count = this.count(150);
      for (let i = 0; i < count; i++) {
        const period = 5 + hash(i, 1) * 6;
        const shifted = this.t + hash(i, 2) * period;
        const cycle = Math.floor(shifted / period);
        const progress = shifted / period - cycle;

        const startX = hash3(i, cycle, 3) * w;
        const startY = h * (0.2 + 0.9 * hash3(i, cycle, 4));
        const rise = 60 + hash3(i, cycle, 5) * 110;
        const x = startX + Math.sin(this.t * (0.6 + hash(i, 6)) + i) * 12;
        const y = startY - progress * rise;

        const alpha = Math.pow(Math.sin(PI * progress), 1.3) * 0.85;
        const size = 16 + hash3(i, cycle, 7) * 16;
        const color = hash(i, 8) > 0.5 ? violet : highlight;
        ctx.font = `${size.toFixed(1)}px system-ui, sans-serif`;
        this.glyph(pick(RUNE_GLYPHS, hash3(i, cycle, 9)), x, y, color.opacity(alpha));
      }
    }

    nebulawaves() {
      const layers = Math.max(3, this.count(8));
      const step = 6;
      for (let layer = 0; layer < layers; layer++) {
        const depth = layer / Math.max(1, layers - 1);
        const amplitude = 18 + hash(layer, 1) * 42;
        const frequency = 0.004 + hash(layer, 2) * 0.006;
        const speed = 0.25 + hash(layer, 3) * 0.5;
        const phase = hash(layer, 4) * TAU;
        const baseline = this.h * (0.32 + 0.42 * depth);

        const points = [];
        for (let x = -step; x <= this.w + step; x += step) {
          const y = baseline
            + Math.sin(x * frequency + this.t * speed + phase) * amplitude
            + Math.sin(x * frequency * 2.3 - this.t * speed * 0.7 + phase) * amplitude * 0.35;
          points.push([x, y]);
        }

        const color = this.palette.accent.mix(this.palette.shifted(0.08), 1 - depth);
        if (layer % 3 === 0) {
          const area = points.concat([[this.w + step, this.h], [-step, this.h]]);
          const top = Math.min(...points.map((p) => p[1]));
          this.polygon(area, this.gradient(180, 0, top, this.w, this.h - top, color.opacity(0.1), color.opacity(0)));
        }
        this.polyline(points, 1.2 + hash(layer, 5) * 1.4, color.opacity(0.15 + 0.3 * hash(layer, 6)));
      }
    }

    nebulaparticles() {
      const count = this.count(120);
      const linkDistance = 110;
      const particles = [];
      for (let i = 0; i < count; i++) {
        const driftX = Math.sin(this.t * (0.05 + hash(i, 1) * 0.15) + hash(i, 2) * TAU) * 60;
        const driftY = Math.cos(this.t * (0.04 + hash(i, 3) * 0.12) + hash(i, 4) * TAU) * 60;
        const x = remEuclid(hash(i, 5) * (this.w + 120) + driftX, this.w + 120) - 60;
        const y = remEuclid(hash(i, 6) * (this.h + 120) + driftY - this.t * (4 + hash(i, 7) * 8), this.h + 120) - 60;
        particles.push([x, y]);
      }

      for (let a = 0; a < particles.length; a++) {
        for (let b = a + 1; b < particles.length; b++) {
          const [ax, ay] = particles[a];
          const [bx, by] = particles[b];
          const distance = Math.hypot(ax - bx, ay - by);
          if (distance < linkDistance) {
            this.polyline([[ax, ay], [bx, by]], 1, this.palette.accent.opacity((1 - distance / linkDistance) * 0.22));
          }
        }
      }

      particles.forEach(([x, y], i) => {
        const twinkle = 0.55 + 0.45 * Math.sin(this.t * (1 + hash(i, 8) * 2) + hash(i, 9) * TAU);
        const radius = 0.8 + Math.pow(hash(i, 10), 3) * 2.4;
        if (radius > 2.4) this.glow(x, y, radius, 10, this.palette.highlight.opacity(0.35 * twinkle));
        this.dot(x, y, radius, this.palette.highlight.opacity(0.35 + 0.55 * twinkle));
      });
    }

    nebulagrid() {
      const spacing = 44;
      const line = this.palette.accent.opacity(0.08);
      const columns = Math.ceil(this.w / spacing) + 1;
      const rows = Math.ceil(this.h / spacing) + 1;
      for (let column = 0; column < columns; column++) this.rect(column * spacing, 0, 1, this.h, line);
      for (let row = 0; row < rows; row++) this.rect(0, row * spacing, this.w, 1, line);

      const trail = 90;
      const count = this.count(26);
      for (let i = 0; i < count; i++) {
        const horizontal = hash(i, 1) > 0.5;
        const span = horizontal ? this.w : this.h;
        const speed = 110 + hash(i, 2) * 160;
        const period = (span + trail * 2) / speed + hash(i, 3) * 2;
        const shifted = this.t + hash(i, 4) * period;
        const cycle = Math.floor(shifted / period);
        let head = (shifted - cycle * period) * speed - trail;
        const forwards = hash3(i, cycle, 5) > 0.5;
        if (!forwards) head = span - head;
        const lane = horizontal ? rows : columns;
        const offset = Math.floor(hash3(i, cycle, 6) * lane) * spacing;

        const tail = forwards ? head - trail : head + trail;
        const start = Math.min(head, tail);
        const end = Math.max(head, tail);
        const dim = this.palette.accent.opacity(0);
        const bright = this.palette.highlight.opacity(0.9);
        const [from, to] = forwards ? [dim, bright] : [bright, dim];
        const [angle, x, y, w, h] = horizontal
          ? [90, start, offset - 0.5, end - start, 2]
          : [180, offset - 0.5, start, 2, end - start];
        this.rect(x, y, w, h, this.gradient(angle, x, y, w, h, from, to));

        const [hx, hy] = horizontal ? [head, offset + 0.5] : [offset + 0.5, head];
        this.glow(hx, hy, 2, 12, this.palette.highlight.opacity(0.6));
        this.dot(hx, hy, 2, this.palette.highlight);
      }
    }

    nebulavoxels() {
      const CORNERS = [
        [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
        [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
      ];
      // Wound so the normal from the first three corners points out of the cube
      const FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];

      const count = this.count(18);
      for (let i = 0; i < count; i++) {
        const half = 11 + Math.pow(hash(i, 1), 2) * 34;
        const speed = 8 + hash(i, 2) * 16;
        const travel = this.h + half * 4;
        const cx = hash(i, 3) * this.w;
        const cy = this.h + half * 2 - ((this.t * speed + hash(i, 4) * travel) % travel);
        const ax = this.t * (0.2 + hash(i, 5) * 0.4) + hash(i, 6) * TAU;
        const ay = this.t * (0.15 + hash(i, 7) * 0.35);
        const sx = Math.sin(ax), cosX = Math.cos(ax);
        const sy = Math.sin(ay), cosY = Math.cos(ay);

        const corners = CORNERS.map(([x, y, z]) => {
          const x1 = x * cosY + z * sy;
          const z1 = -x * sy + z * cosY;
          return [x1, y * cosX - z1 * sx, y * sx + z1 * cosX];
        });

        const alpha = 0.5 + 0.5 * (half / 45);
        for (const face of FACES) {
          const [a, b, c] = face.map((index) => corners[index]);
          const normalZ = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          if (normalZ <= 0) continue;
          const facing = Math.max(0, Math.min(1, normalZ / 4));
          const points = face.map((index) => [cx + corners[index][0] * half, cy + corners[index][1] * half]);
          this.polygon(points, this.palette.accent.opacity((0.04 + 0.1 * facing) * alpha));
          this.polyline(points.concat([points[0]]), 1, this.palette.highlight.opacity(0.28 * alpha));
        }
      }
    }

    nebulalightning() {
      const { w, h } = this;
      for (let i = 0; i < 4; i++) {
        const x = w * (0.15 + 0.7 * hash(i, 1)) + Math.sin(this.t * 0.05 + i) * 40;
        this.glow(x, -h * 0.05, w * 0.18, w * 0.2, this.palette.accent.opacity(0.1));
      }

      for (let slot = 0; slot < LIGHTNING_SLOTS; slot++) {
        const strike = lightningStrike(slot, this.t);
        if (!strike) continue;
        const [cycle, intensity] = strike;

        const bolt = [[w * (0.12 + 0.76 * hash3(slot, cycle, 4)), -10]];
        const segments = 14;
        const bottom = h * (0.5 + 0.4 * hash3(slot, cycle, 5));
        for (let s = 1; s <= segments; s++) {
          const [px] = bolt[bolt.length - 1];
          const jitter = (hash3(slot, cycle, 10 + s) - 0.5) * 70;
          bolt.push([px + jitter, bottom * s / segments]);
        }

        const branches = [];
        for (let b = 0; b < 2; b++) {
          const from = 3 + Math.trunc(hash3(slot, cycle, 40 + b) * 7);
          const side = hash3(slot, cycle, 50 + b) > 0.5 ? 1 : -1;
          const branch = [bolt[from]];
          for (let s = 1; s < 6; s++) {
            const [px, py] = branch[branch.length - 1];
            const jitter = hash3(slot, cycle, 60 + b * 10 + s) * 30;
            branch.push([px + side * (10 + jitter), py + 18 + jitter * 0.6]);
          }
          branches.push(branch);
        }

        this.rect(0, 0, w, h, this.palette.accent.opacity(0.06 * intensity));
        for (const path of [bolt, ...branches]) {
          this.polyline(path, 8, this.palette.accent.opacity(0.12 * intensity));
          this.polyline(path, 3, this.palette.highlight.opacity(0.35 * intensity));
          this.polyline(path, 1.3, WHITE.opacity(0.9 * intensity));
        }
      }
    }

    liquidchrome() {
      const { w, h } = this;
      const colors = [
        this.palette.accent.opacity(0.7),
        this.palette.shifted(0.3).saturation(0.7).opacity(0.55),
        this.palette.shifted(-0.18).saturation(0.65).opacity(0.6),
        this.palette.highlight.opacity(0.55),
        Color.hsla(0, 0, 0.85, 0.45),
        this.palette.shifted(0.12).opacity(0.6),
      ];
      colors.forEach((color, i) => {
        const x = w * (0.5 + 0.4 * Math.sin(this.t * (0.07 + hash(i, 1) * 0.08) + hash(i, 2) * TAU));
        const y = h * (0.5 + 0.38 * Math.sin(this.t * (0.05 + hash(i, 3) * 0.07) + hash(i, 4) * TAU));
        const radius = Math.min(w, h) * (0.14 + hash(i, 5) * 0.14);
        this.glow(x, y, radius, radius * 0.9, color);
      });

      // Folds of polished metal flowing over the colour, lit along their upper edge
      const step = 8;
      for (let ribbon = 0; ribbon < 3; ribbon++) {
        const baseline = h * (0.25 + 0.25 * ribbon);
        const amplitude = h * (0.08 + 0.06 * hash(ribbon, 6));
        const frequency = 0.003 + hash(ribbon, 7) * 0.003;
        const speed = 0.2 + hash(ribbon, 8) * 0.25;
        const thickness = 40 + hash(ribbon, 9) * 60;
        const wave = (x) => baseline
          + Math.sin(x * frequency + this.t * speed + ribbon) * amplitude
          + Math.sin(x * frequency * 0.5 - this.t * speed * 0.6) * amplitude * 0.6;

        const top = [];
        for (let x = -step; x <= w + step; x += step) top.push([x, wave(x)]);
        const band = top.concat(top.slice().reverse().map(([x, y]) => [x, y + thickness]));
        const ys = band.map((p) => p[1]);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        this.polygon(band, this.gradient(180, 0, minY, w, maxY - minY, WHITE.opacity(0.16), WHITE.opacity(0)));
        this.polyline(top, 1.5, WHITE.opacity(0.35));
      }
    }

    retrogrid() {
      // A corridor seen from inside: a gridded ceiling and floor running away to a far wall, with
      // the space between them left open. One-point perspective onto the centre.
      const NEAR = 1;
      const FAR = 1.75; // puts the far wall's seams about a fifth of the way in from top and bottom
      const ROW_SPACING = 0.08;
      const LANE_SPACING = 0.28;
      const SPEED = 0.06; // depth per second the crossing lines rush towards the viewer
      const BEYOND_SCREEN = 0.45; // lines run on past the edge of the screen, to this depth

      const { w, h } = this;
      const cx = w * 0.5;
      const cy = h * 0.5;
      // A plane one unit off the eye line reaches the edge of the screen at the near depth
      const focal = h * 0.5;
      const accent = this.palette.accent;
      const highlight = this.palette.highlight;
      const toX = (lane, depth) => cx + lane * LANE_SPACING * focal / depth;

      for (const side of [1, -1]) {
        const toY = (depth) => cy + side * focal / depth;
        const seam = toY(FAR);

        // Light spilling off the seam into the open middle
        const spill = h * 0.07;
        const top = side > 0 ? seam - spill : seam;
        const angle = side > 0 ? 0 : 180;
        this.rect(0, top, w, spill, this.gradient(angle, 0, top, w, spill, accent.opacity(0.12), accent.opacity(0)));

        // Lanes along the corridor, from the far wall to past the edge of the screen
        const lanes = Math.ceil(cx / (LANE_SPACING * focal / FAR)) + 1;
        const laneLines = [];
        for (let lane = -lanes; lane <= lanes; lane++) {
          laneLines.push([[toX(lane, FAR), seam], [toX(lane, BEYOND_SCREEN), toY(BEYOND_SCREEN)]]);
        }
        this.segments(laneLines, 3, accent.opacity(0.14));
        this.segments(laneLines, 1.2, accent.opacity(0.5));

        // Lines across it, appearing at the far wall and rushing out past the viewer
        const scroll = (this.t * SPEED) % ROW_SPACING;
        for (let depth = FAR - scroll; depth > BEYOND_SCREEN; depth -= ROW_SPACING) {
          // Fades in as it leaves the seam, rather than popping into existence there
          const arrival = Math.min(1, (FAR - depth) / ROW_SPACING);
          const nearness = Math.min(1, NEAR / depth);
          const alpha = (0.32 + 0.22 * nearness) * arrival;
          const y = toY(depth);
          this.rect(0, y - 1.5, w, 3, accent.opacity(0.14 * arrival));
          this.rect(0, y - 0.6, w, 1.2, accent.opacity(alpha));
        }

        // The seam itself, brightest of all
        this.rect(0, seam - 2, w, 4, highlight.opacity(0.12));
        this.rect(0, seam - 0.75, w, 1.5, highlight.opacity(0.6));
      }
    }
  }

  const EFFECTS = [
    'matrixrain', 'enchantmenttable', 'nebulawaves', 'nebulaparticles', 'nebulagrid',
    'nebulavoxels', 'nebulalightning', 'liquidchrome', 'retrogrid',
  ];

  /** A moment that shows the effect off in a still. */
  function previewTime(effect) {
    const DEFAULT = 9;
    if (effect === 'nebulalightning') {
      // Most of the time there's no strike, so find the first bright one
      for (let step = 0; step < 2000; step++) {
        const time = DEFAULT + step * 0.02;
        const strike = lightningStrike(0, time);
        if (strike && strike[1] > 0.8) return time;
      }
    }
    return DEFAULT;
  }

  /** Paints `effect` as it looks at `time` seconds into a w×h box. */
  function draw(ctx, effect, time, w, h, options = {}) {
    const palette = options.palette || paletteFromPage();
    const density = (QUALITY[options.quality] || QUALITY.medium).density;
    ctx.clearRect(0, 0, w, h);
    if (options.paintBase) {
      const base = ctx.createLinearGradient(0, 0, 0, h);
      base.addColorStop(0, palette.baseTop.css());
      base.addColorStop(1, palette.baseBottom.css());
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
    }
    if (!EFFECTS.includes(effect)) return;
    const painter = new Painter(ctx, w, h, time, density, palette);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    painter[effect]();
    ctx.restore();
  }

  /** Keeps a canvas the size of its CSS box at the device's pixel density. */
  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: rect.width, h: rect.height };
  }

  /**
   * Animates `effect` on `canvas` at the quality's frame rate until stop() is called. The clock
   * only advances while frames are being drawn, so a hidden tab resumes where it left off.
   */
  function animate(canvas, effect, options = {}) {
    const quality = QUALITY[options.quality] || QUALITY.medium;
    const interval = 1000 / quality.fps;
    const MAX_STEP = 0.25; // longest step a single tick takes, so a stalled frame doesn't jump
    let elapsed = options.startAt != null ? options.startAt : previewTime(effect);
    let last = null;
    let lastDraw = -Infinity;
    let frame = 0;
    let running = true;

    const tick = (now) => {
      if (!running) return;
      frame = requestAnimationFrame(tick);
      if (now - lastDraw < interval - 1) return;
      lastDraw = now;
      if (last != null) elapsed += Math.min((now - last) / 1000, MAX_STEP);
      last = now;
      const { ctx, w, h } = fit(canvas);
      draw(ctx, effect, elapsed, w, h, options);
    };

    const onVisibility = () => { if (document.hidden) last = null; };
    document.addEventListener('visibilitychange', onVisibility);
    frame = requestAnimationFrame(tick);

    return {
      stop() {
        running = false;
        cancelAnimationFrame(frame);
        document.removeEventListener('visibilitychange', onVisibility);
      },
      get time() { return elapsed; },
    };
  }

  /** Draws the effect's preview still onto `canvas`. */
  function still(canvas, effect, options = {}) {
    const { ctx, w, h } = fit(canvas);
    draw(ctx, effect, options.time != null ? options.time : previewTime(effect), w, h, options);
  }

  window.NebulaBackgroundEffects = { EFFECTS, QUALITY, makePalette, previewTime, draw, still, animate };

  // ---------------------------------------------------------------- panel background

  function start() {
    const canvas = document.getElementById('nebula-background-effect');
    if (!canvas) return;
    const effect = canvas.dataset.effect;
    if (!EFFECTS.includes(effect)) return;
    const options = {
      paintBase: canvas.dataset.base === '1',
      quality: canvas.dataset.quality || 'medium',
      palette: paletteFromPage(),
    };

    // Respect reduced motion: show the still the designer would, and never animate
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const redraw = () => still(canvas, effect, options);
      redraw();
      window.addEventListener('resize', redraw);
      return;
    }
    animate(canvas, effect, options);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
