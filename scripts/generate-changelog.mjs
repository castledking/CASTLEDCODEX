import { readFileSync, writeFileSync } from 'fs';
import { readdirSync } from 'fs';
import { join } from 'path';

const dir = 'docs/Axion';
const files = readdirSync(dir).filter(f => f.endsWith('.md') && !f.includes('rc')).sort((a, b) => {
  const va = a.replace('v', '').replace('.md', '').split('.').map(Number);
  const vb = b.replace('v', '').replace('.md', '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((vb[i] || 0) !== (va[i] || 0)) return (vb[i] || 0) - (va[i] || 0);
  }
  return 0;
});

function parseMd(text) {
  const lines = text.split('\n');
  let html = '';
  let inList = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('### ')) {
      if (inList) { html += '</ul>\n'; inList = false; }
      html += '<h4>' + inlineMd(line.slice(4)) + '</h4>\n';
      continue;
    }
    if (line.match(/^- /)) {
      let itemText = line.slice(2);
      while (i + 1 < lines.length && lines[i + 1].match(/^  [^#-]/)) {
        i++;
        itemText += ' ' + lines[i].trim();
      }
      if (!inList) { html += '<ul>\n'; inList = true; }
      html += '<li>' + inlineMd(itemText) + '</li>\n';
      continue;
    }
    if (line.trim() === '' && inList) { html += '</ul>\n'; inList = false; }
  }
  if (inList) html += '</ul>\n';
  return html;
}

function inlineMd(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function esc(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const entries = files.map(f => {
  const content = readFileSync(join(dir, f), 'utf-8');
  const lines = content.split('\n');
  const titleLine = lines.find(l => l.startsWith('# '));
  const title = titleLine ? titleLine.replace(/^# /, '') : f.replace('.md', '');
  const version = f.replace('v', '').replace('.md', '');
  // Collect the whole intro paragraph, not just its first line. Release notes are
  // hard-wrapped, so stopping at the first line cut the blurb mid-sentence.
  const descLines = [];
  let pastTitle = false;
  for (const line of lines) {
    if (line.startsWith('# ')) { pastTitle = true; continue; }
    if (!pastTitle) continue;
    if (line.startsWith('#')) break;
    if (line.trim() === '') {
      if (descLines.length) break;
      continue;
    }
    descLines.push(line.trim());
  }
  const desc = descLines.join(' ');
  let inHighlights = false;
  let hlLines = [];
  for (const line of lines) {
    if (line.startsWith('## Highlights')) { inHighlights = true; continue; }
    if (inHighlights && line.startsWith('## ')) break;
    if (inHighlights) hlLines.push(line);
  }
  return { version, title, desc, highlights: parseMd(hlLines.join('\n')) };
});

const highlightsCss = `
    .cl-highlights { line-height: 1.7; }
    .cl-highlights h4 {
      color: var(--text);
      font-size: 0.9rem;
      font-weight: 600;
      margin: 20px 0 8px;
      padding-bottom: 4px;
      border-bottom: 1px solid var(--border);
    }
    .cl-highlights h4:first-child { margin-top: 0; }
    .cl-highlights ul {
      list-style: none;
      padding: 0;
      margin: 0 0 16px;
    }
    .cl-highlights li {
      position: relative;
      padding-left: 16px;
      margin-bottom: 6px;
      color: var(--text-muted);
      font-size: 0.92rem;
    }
    .cl-highlights li::before {
      content: "\\2022";
      position: absolute;
      left: 0;
      color: var(--accent);
    }
    .cl-highlights strong { color: var(--text); font-weight: 600; }
    .cl-highlights code {
      background: var(--bg-subtle);
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 0.85em;
      color: var(--accent);
    }`;

const entryHtml = entries.map(e => {
  let parts = [];
  parts.push(`    <div class="cl-entry">`);
  parts.push(`      <div class="cl-version">v${e.version}</div>`);
  parts.push(`      <div class="cl-title">${esc(e.title)}</div>`);
  // esc() first so any raw HTML is neutralised, then inlineMd() so `code` and
  // **bold** render the same way they do in the highlights list below.
  parts.push(`      <div class="cl-desc">${inlineMd(esc(e.desc))}</div>`);
  if (e.highlights.trim()) {
    parts.push(`      <div class="cl-highlights">${e.highlights}      </div>`);
  }
  parts.push(`      <a class="cl-link" href="https://codeberg.org/castledking/Axion/releases/tag/v${e.version}" target="_blank" rel="noopener">View release on Codeberg \u2192</a>`);
  parts.push(`    </div>`);
  return parts.join('\n');
}).join('\n');

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Axion Changelog</title>
  <link rel="stylesheet" href="/css/style.css" />
  <link rel="stylesheet" href="/axion/css/axion.css" />
  <style>
    .changelog { max-width: 800px; margin: 0 auto; padding: 40px 24px 80px; }
    .changelog h1 { font-size: 2rem; margin-bottom: 8px; }
    .changelog .subtitle { color: var(--text-muted); margin-bottom: 48px; }
    .cl-entry { margin-bottom: 48px; padding-bottom: 48px; border-bottom: 1px solid var(--border); }
    .cl-entry:last-child { border-bottom: none; }
    .cl-version { font-size: 0.85rem; font-weight: 600; color: var(--accent); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
    .cl-title { font-size: 1.2rem; font-weight: 700; margin-bottom: 8px; line-height: 1.4; }
    .cl-desc { color: var(--text-muted); margin-bottom: 16px; line-height: 1.6; font-size: 0.95rem; }
    ${highlightsCss}
    .cl-link { display: inline-block; margin-top: 8px; font-size: 0.85rem; color: var(--accent); text-decoration: none; }
    .cl-link:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <header class="ax-header">
    <div class="ax-header__inner">
      <a href="/" class="ax-header__logo">
        <img src="/assets/logo.svg" alt="castled.codes logo" />
        castled.codes
      </a>
      <div class="ax-header__divider"></div>
      <a href="/axion/" class="ax-header__brand">
        <span class="brand-dot"></span>
        Axion
      </a>
      <nav class="ax-header__nav">
        <a href="/axion/">Home</a>
        <a href="/axion/downloads">Downloads</a>
        <a href="/axion/changelog" class="active">Changelog</a>
        <a href="https://github.com/castledking/Axion" target="_blank" rel="noopener">GitHub</a>
      </nav>
    </div>
  </header>
  <main class="changelog">
    <h1>Changelog</h1>
    <p class="subtitle">All Axion releases and what changed.</p>
${entryHtml}
  </main>
</body>
</html>`;

writeFileSync('castled.codes/axion/changelog.html', html);
console.log('Generated changelog.html with', entries.length, 'versions');
