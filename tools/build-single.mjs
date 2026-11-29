// Builds dist/nyc-street-art.html: one self-contained file (Three.js, code, styles and
// the reference image inlined) that opens by double-click, offline, no server.
// usage: npx esbuild@0.24.0 --version >/dev/null && node tools/build-single.mjs
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const r = (p) => path.join(root, p);

const out = await build({
  entryPoints: [r('src/main.js')], bundle: true, format: 'iife', minify: true, write: false, target: 'es2020',
  alias: { three: r('vendor/three.module.js'), 'three/addons': r('vendor/addons') },
  legalComments: 'none',
});
const js = out.outputFiles[0].text;
const css = fs.readFileSync(r('styles.css'), 'utf8');
const ref = fs.readFileSync(r('assets/reference/block1-street1-ref.jpg')).toString('base64');
const icebox = fs.readFileSync(r('assets/reference/icebox.png')).toString('base64');
const iceboxFront = fs.readFileSync(r('assets/reference/icebox-front.jpg')).toString('base64');
// Art library: re-index art source/, then embed every piece as a data URI so the one file works offline.
try { console.log(execFileSync('python3', [r('tools/build_art_library.py')], { encoding: 'utf8' }).trim()); }
catch (e) { console.warn('Could not run tools/build_art_library.py; using the existing art-library.json'); }
let library = { artists: [] };
if (fs.existsSync(r('art-library.json'))) library = JSON.parse(fs.readFileSync(r('art-library.json'), 'utf8'));
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
let libBytes = 0;
for (const a of library.artists) for (const p of a.pieces) {
  const file = r(decodeURIComponent(p.file));
  if (!fs.existsSync(file)) continue;
  const buf = fs.readFileSync(file); libBytes += buf.length;
  p.src = `data:${MIME[path.extname(file).toLowerCase()] || 'image/png'};base64,${buf.toString('base64')}`;
}
if (libBytes > 40 * 1024 * 1024) console.warn(`Art library adds ${(libBytes / 1048576).toFixed(0)} MB to the one-file build. Resize big PNGs to ~1024 px, or use the launcher version.`);
const libJson = JSON.stringify(library).replace(/</g, '\\u003c');

let html = fs.readFileSync(r('index.html'), 'utf8');
html = html
  .replace(/<link rel="stylesheet" href="styles.css">/, () => `<style>\n${css}\n</style>`)
  .replace(/<script type="importmap">[\s\S]*?<\/script>/, () => '')
  .replace(/<script type="module" src="src\/main.js"><\/script>/, () =>
    `<script>window.__NYC_REF_SRC__="data:image/jpeg;base64,${ref}";window.__NYC_ASSETS__={icebox:"data:image/png;base64,${icebox}",iceboxFront:"data:image/jpeg;base64,${iceboxFront}"};window.__NYC_ART_LIBRARY__=${libJson};</script>\n<script>${js.replace(/<\/script/g, '<\\/script')}</script>`);
fs.mkdirSync(r('dist'), { recursive: true });
fs.writeFileSync(r('dist/nyc-street-art.html'), html);
console.log('dist/nyc-street-art.html', (html.length / 1024 / 1024).toFixed(2), 'MB');
