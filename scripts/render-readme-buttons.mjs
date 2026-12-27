// Run with Node, fontconfig, librsvg's rsvg-convert and Atkinson Hyperlegible Next (Medium and ExtraBold).
// CurseForge Markdown uses the natural size. Modrinth HTML sets the display size on a 2× PNG.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

for (const style of ['Medium', 'ExtraBold']) {
  const font = 'Atkinson Hyperlegible Next ' + style;
  const matched = execFileSync('fc-match', ['-f', '%{family}', font], { encoding: 'utf8' });
  if (!matched.split(',').includes(font)) throw new Error('Install ' + font + ' before rendering.');
}

const root = new URL('../', import.meta.url);
const output = new URL('docs/assets/buttons/', root);
const cane = readFileSync(new URL('castled.codes/sugarcane/assets/icon.png', root)).toString('base64');
const sugarcane = `<image x="10" y="8" width="32" height="32" xlink:href="data:image/png;base64,${cane}"/>`;

const book = `<g transform="translate(12 10)">
  <path fill="#dc9438" d="M0 5.4Q0 4 2 4h24q2 0 2 1.4v17.9q0 1.8-1.8 1.4Q19 23 15 26h-2Q9 23 1.8 24.7 0 25 0 23.3Z"/>
  <path fill="#ffdc8a" d="M2 2.4Q8 .8 13 4.1v18.6q-5.1-3.1-11-1.6Z"/>
  <path fill="#ffca66" d="M26 2.4Q20 .8 15 4.1v18.6q5.1-3.1 11-1.6Z"/>
  <path d="M5 7q2.6-.4 5.4.8M5 11q2.6-.4 5.4.8M5 15q2.6-.4 5.4.8" fill="none" stroke="#9b581f" stroke-width="1.4" stroke-linecap="round"/>
  <path fill="#a85d28" d="M19 2.4q2-.6 4-.5v10l-2-1.4-2 2Z"/>
</g>`;

// Use the same Discord silhouette as the website.
const homepage = readFileSync(new URL('castled.codes/index.html', root), 'utf8');
const silhouette = homepage.match(/aria-label="Discord"[^>]*>\s*<svg[^>]*>\s*<path\s+d="([^"]+)"/)?.[1];
if (!silhouette) throw new Error('Missing Discord icon on the CASTLED CODEX homepage.');
const discord = `<path transform="translate(11 9) scale(1.25)" fill="#7e8bff" fill-rule="evenodd"
  d="${silhouette} M5.86 12.96a2.15 2.34 0 1 0 4.3 0 2.15 2.34 0 1 0-4.3 0 M13.84 12.96a2.15 2.34 0 1 0 4.3 0 2.15 2.34 0 1 0-4.3 0"/>`;

const buttons = [
  ['sugarcane', 176, 'Try', 'Sugarcane', '#b4e963', sugarcane],
  ['wiki', 176, 'Read the', 'Wiki', '#ffce71', book],
  ['discord', 252, 'Chat with us on', 'Discord', '#99a4ff', discord],
];

mkdirSync(output, { recursive: true });
for (const [name, width, label, accent, color, icon] of buttons) {
  const rect = `x="2" y="2" width="${width - 4}" height="44" rx="10"`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="48" viewBox="0 0 ${width} 48">
  <defs>
    <linearGradient id="face" x2="0" y2="1">
      <stop stop-color="#24253a"/><stop offset="1" stop-color="#151622"/>
    </linearGradient>
    <linearGradient id="rim" x2="0.15" y2="1">
      <stop stop-color="#52556d"/><stop offset="1" stop-color="#35374b"/>
    </linearGradient>
    <radialGradient id="light" gradientUnits="userSpaceOnUse" cx="24" cy="12" r="57">
      <stop stop-color="${color}" stop-opacity="0.14"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect ${rect} fill="url(#face)" stroke="url(#rim)" stroke-width="2"/>
  <rect ${rect} fill="url(#light)"/>
  ${icon}
  <text x="48" y="30" font-family="Atkinson Hyperlegible Next" font-size="17" font-weight="500" fill="#f4f3fb">${label} <tspan font-weight="800" fill="${color}">${accent}</tspan></text>
</svg>`;
  for (const zoom of [1, 2]) {
    const png = execFileSync('rsvg-convert', ['--zoom', String(zoom)], { input: svg });
    writeFileSync(new URL(`${name}${zoom === 2 ? '@2x' : ''}.png`, output), png);
  }
}
