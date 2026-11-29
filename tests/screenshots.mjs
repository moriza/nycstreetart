// Playwright smoke test + screenshots.
// usage: node tests/screenshots.mjs [baseUrl] [outDir]
// Starts nothing itself — run the launcher (or `python3 -m http.server 8642`) first.
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://localhost:8642/';
const out = process.argv[3] || 'tests/out';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1278, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });

await page.goto(base);
await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120000 });
await page.evaluate(() => document.body.classList.add('clean'));

const shot = async (name, x, preset = 'spec') => {
  await page.evaluate(([x, preset]) => { __nyc.setPreset(preset); __nyc.camera.position.x = x; __nyc.controls.velocity = 0; }, [x, preset]);
  await page.waitForTimeout(400);
  await page.locator('#view').screenshot({ path: `${out}/${name}.png` });
};

await page.evaluate(() => __nyc.setNight(true)); await shot('00-night-check', 17, 'reference'); await page.evaluate(() => __nyc.setNight(false));
await shot('01-start-spec', 9.5);
await shot('02-start-reference', 9.5, 'reference');
await shot('03-bodega-bakery', 32, 'reference');
await shot('04-candy', 52, 'reference');
await shot('05-right-corner', 66, 'reference');
await shot('06-left-corner', -0.5, 'reference');

// art from the library (art source/ → art-library.json): posters on a stone base, graffiti over a shop
// sign band, a sticker on the ice box
await page.evaluate(async () => {
  const { art } = __nyc;
  const keys = [...art.libByKey.keys()];
  const put = async (match, x, y, o = {}) => { const k = keys.find((q) => q.includes(match)); if (!k) return; const p = await art.addFromLibrary(k, o); art.update(p, (q) => { q.x = x; q.y = y; if (o.z != null) q.z = o.z; }); };
  await put('block-party', 14.3, 1.95, { w: 0.85 });
  await put('noise-night', 15.4, 1.95, { w: 0.85 });
  await put('throwup', 23.2, 5.6);
  await put('smile', 22.3, 0.84, { z: 1.4 });
  art.save(); art.emit();
});
await shot('08-art-front', 17, 'reference');
await shot('08b-art-right', 66, 'reference');
await shot('08c-art-spec-left', -1.8, 'spec');
// night
await page.evaluate(() => __nyc.setNight(true));
await shot('12-night-start', 9.5, 'reference');
await shot('13-night-art', 17, 'reference');
await shot('14-night-shops', 32, 'reference');
await shot('15-night-candy', 52, 'reference');
await shot('16-night-spec', 9.5, 'spec');
await shot('17-night-corner', 66, 'reference');
await page.evaluate(() => __nyc.setNight(false));
await page.evaluate(() => { __nyc.RENDER.resIndex = 2; __nyc.applyResolution(); });
await shot('09-art-2x', 17, 'reference');
await page.evaluate(() => { __nyc.RENDER.resIndex = 0; __nyc.applyResolution(); });

// full UI: collapsed first, then opened
await page.evaluate(() => document.body.classList.remove('clean'));
await page.evaluate(() => { __nyc.art.selected = null; __nyc.art.emit(); });
await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/10a-ui-collapsed.png` });
// wheel scroll must dolly the camera
const wheel = await page.evaluate(() => __nyc.camera.position.x);
await page.mouse.move(400, 360); await page.mouse.wheel(0, 600); await page.waitForTimeout(800);
const wheel2 = await page.evaluate(() => __nyc.camera.position.x);
// drag on empty street pans
await page.mouse.move(600, 650); await page.mouse.down(); await page.mouse.move(400, 650, { steps: 6 }); await page.mouse.up();
const drag2 = await page.evaluate(() => __nyc.camera.position.x);
console.log('wheel', wheel.toFixed(2), '→', wheel2.toFixed(2), 'drag →', drag2.toFixed(2));
await page.click('#addArt');
await page.evaluate(() => { __nyc.art.selected = __nyc.art.pieces[0]; __nyc.art.emit(); });
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/10-ui.png` });

// atlas debug
await page.keyboard.press('t'); await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/11-atlas.png` });
await page.keyboard.press('t');

// dolly check: camera rotation must stay zero while moving
const dolly = await page.evaluate(async () => {
  const { camera, controls } = __nyc;
  controls.keys.add('d'); await new Promise((r) => setTimeout(r, 600)); controls.keys.delete('d');
  return { x: camera.position.x, rot: camera.rotation.toArray().slice(0, 3), y: camera.position.y, z: camera.position.z };
});
const info = await page.evaluate(() => __nyc.info());
console.log(JSON.stringify({ dolly, info, errors: errors.slice(0, 20) }, null, 1));
await browser.close();
