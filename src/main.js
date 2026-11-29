// Entry point: PS1 render pipeline, scene assembly, art placement UI.

import * as THREE from 'three';
import * as BLOCK1 from './modules/block1-street1.js';
import { loadImage, buildTextureSet, drawCropOverlay, ATLAS_SETTINGS } from './texture-atlas.js';
import { PS1, makeDitherPass, lambert } from './ps1-materials.js';
import { ShiftCamera, CAMERA_PRESETS } from './camera.js';
import { DollyControls } from './controls.js';
import { buildBlock } from './scene.js';
import { ArtManager, ART_STYLES, KINDS, isSticker, loadLibrary } from './art.js';
import { createLighting, LIGHTING } from './lighting.js';

// ------------------------------------------------------------------ tunables
export const RENDER = {
  resolutions: [
    { w: 852, h: 480, label: '852×480' },
    { w: 1280, h: 720, label: '1280×720' },
    { w: 640, h: 360, label: '640×360' },
    { w: 426, h: 240, label: '426×240 (pure PS1)' },
    { w: 320, h: 240, label: '320×240' },
  ],
  resIndex: 0,
  colorLevels: 48,     // final output levels per channel (32 = strict PS1 15-bit)
  dither: 0.35,        // 0..1 strength of the 4×4 Bayer pattern on output (G cycles 0.35 → 1 → off)
  jitterGrid: { w: 640, h: 360 }, // vertex snapping grid (caps the wobble; smaller = wobblier)
  fog: { color: '#c9b08e', near: 45, far: 175 },
  sky: '#d6c2a0',
  sun: { color: '#ffe0b8', intensity: 2.3, dir: [-0.55, 0.62, 0.56] },
  hemi: { sky: '#ffeedd', ground: '#6b5040', intensity: 2.05 },
  shadowMapSize: 2048, // sun shadow map; matches the 852×480+ render (the night lamps stay at a crisp 512)
};

const block = { ...BLOCK1 };
const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const setStatus = (t) => { if (statusEl) statusEl.textContent = t; };

async function start() {
  let lighting = null;
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.BasicShadowMap; // hard-edged, low-res — no PCF softening

  let res = RENDER.resolutions[RENDER.resIndex];
  renderer.setSize(res.w, res.h, false);
  const rt = new THREE.WebGLRenderTarget(res.w, res.h, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
  });
  const post = makeDitherPass();
  post.uniforms.tScene.value = rt.texture;
  const postScene = new THREE.Scene();
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  postScene.add(new THREE.Mesh(tri, post));
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // ---- scene, light, fog ----
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(RENDER.sky);
  scene.fog = new THREE.Fog(RENDER.fog.color, RENDER.fog.near, RENDER.fog.far);
  const hemi = new THREE.HemisphereLight(RENDER.hemi.sky, RENDER.hemi.ground, RENDER.hemi.intensity);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(RENDER.sun.color, RENDER.sun.intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(RENDER.shadowMapSize, RENDER.shadowMapSize);
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 16, bottom: -16, near: 1, far: 120 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const sunDir = new THREE.Vector3(...RENDER.sun.dir).normalize();

  // ---- textures from the reference ----
  setStatus('Loading reference image…');
  const refImg = await loadImage(block.REFERENCE.src);
  const images = { [block.REFERENCE.id]: refImg };
  for (const [id, r] of Object.entries(block.EXTRA_REFS || {})) images[id] = await loadImage(r.src);
  setStatus('Cutting texture atlas from the reference…');
  const textureSet = buildTextureSet(images, {
    tiles: block.TILES, propCrops: block.PROP_CROPS, modules: block.MODULES, refId: block.REFERENCE.id,
  });

  // ---- art + scene ----
  const art = new ArtManager();
  setStatus('Building the block…');
  const built = buildBlock(textureSet, block);
  scene.add(built.group);
  art.init(built.facade.x0 - 0.5, built.facade.x1 + 0.5, built.facade.height);
  setStatus('Loading the art library…');
  art.setLibrary(await loadLibrary());

  // ---- camera + dolly ----
  let presetKey = 'spec';
  const camera = new ShiftCamera(CAMERA_PRESETS[presetKey], res.w / res.h);
  const controls = new DollyControls(camera, built.bounds);

  // ---- PS1 uniforms that depend on resolution ----
  function applyResolution() {
    res = RENDER.resolutions[RENDER.resIndex];
    renderer.setSize(res.w, res.h, false);
    rt.setSize(res.w, res.h);
    camera.aspect = res.w / res.h;
    camera.updateProjectionMatrix();
    // keep the jitter grid tied to the PS1 resolution even when rendering larger
    const gw = Math.min(res.w, RENDER.jitterGrid.w), gh = Math.min(res.h, RENDER.jitterGrid.h);
    PS1.uniforms.uSnapRes.value.set(gw / 2 / PS1.settings.jitter, gh / 2 / PS1.settings.jitter);
    layout();
    hud();
    const rb = document.getElementById('resToggle'); if (rb) rb.textContent = res.label.replace(' (pure PS1)', '');
  }

  // ---- letterboxed, nearest-neighbour scaling to the window ----
  const frame = $('frame');
  function layout() {
    const W = window.innerWidth, H = window.innerHeight;
    const s = Math.min(W / res.w, H / res.h);
    canvas.style.width = Math.floor(res.w * s) + 'px';
    canvas.style.height = Math.floor(res.h * s) + 'px';
    frame.style.width = canvas.style.width; frame.style.height = canvas.style.height;
  }
  window.addEventListener('resize', layout);

  // ---- art interaction ----
  // Big pieces (graffiti, wheatpaste) go on the façade layer: position comes from where the
  // pointer ray meets the façade plane. Stickers stick to whatever street-facing surface is
  // under the pointer (wall, shop glass, ice box, mailbox…), found by raycasting the scene.
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const facadePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const tmpV = new THREE.Vector3(), tmpN = new THREE.Vector3();
  function rayFrom(ev) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }
  /** point on the façade plane (z = 0), or null if off the paintable strip */
  function facadeHit(ev) {
    rayFrom(ev);
    if (!raycaster.ray.intersectPlane(facadePlane, tmpV)) return null;
    return art.inBounds(tmpV.x, tmpV.y) ? { x: tmpV.x, y: tmpV.y, z: 0 } : null;
  }
  /** first street-facing surface under the pointer, for stickers and zoom targets */
  function surfaceHit(ev, { facingOnly = true } = {}) {
    rayFrom(ev);
    const hits = raycaster.intersectObjects(built.group.children, false);
    for (const h of hits) {
      if (!h.face) continue;
      tmpN.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if (facingOnly && tmpN.z < 0.7) return null; // first thing hit faces sideways or up: no sticker here
      return { x: h.point.x, y: h.point.y, z: h.point.z };
    }
    return null;
  }
  const hitFor = (p, ev) => (isSticker(p) ? surfaceHit(ev) : facadeHit(ev));
  // raycasting the whole block costs a few ms; do it at most once per frame while moving
  let moveQueued = null;

  // sticker cards
  const decalGroup = new THREE.Group(); decalGroup.name = 'stickers'; scene.add(decalGroup);
  art.attachDecals(decalGroup, (tex) => lambert({ map: tex, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, affine: 0.3 }));

  // selection outline (drawn just in front of the piece, not baked into the art)
  const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([0, 0, 0, 0].map(() => new THREE.Vector3())),
    new THREE.LineBasicMaterial({ color: 0xffe14d }));
  outline.visible = false; outline.renderOrder = 10; scene.add(outline);
  function updateOutline() {
    const p = art.selected;
    if (!p || !isFinite(p.x)) { outline.visible = false; return; }
    const r = art.rect(p), z = isSticker(p) ? p.z + 0.02 : 0.45;
    outline.geometry.setFromPoints([new THREE.Vector3(r.x0, r.y0, z), new THREE.Vector3(r.x1, r.y0, z), new THREE.Vector3(r.x1, r.y1, z), new THREE.Vector3(r.x0, r.y1, z)]);
    outline.visible = true;
  }

  // ---- zoom: dolly straight in toward a point (Zoom button, double-click, Esc to leave) ----
  const zoom = { t: 0, target: null, dist: 3.0, want: 0, picking: false, saved: null };
  const zoomBtn = $('zoomToggle');
  function zoomTo(pt) {
    zoom.target = { x: pt.x, y: Math.max(0.9, pt.y), z: pt.z };
    zoom.want = 1; zoom.picking = false;
    if (!zoom.saved) zoom.saved = { x: camera.position.x, minX: controls.minX, maxX: controls.maxX };
    // let the zoomed view reach props just past the scroll stops (the mailbox, the corner signs)
    controls.minX = built.facade.x0 - 1; controls.maxX = built.facade.x1 + 1.5;
    zoom.panX0 = camera.position.x; zoom.panX1 = Math.min(controls.maxX, Math.max(controls.minX, pt.x));
    zoomBtn.textContent = 'Zoom out'; zoomBtn.setAttribute('aria-pressed', 'true');
    canvas.classList.remove('zoom-pick');
    setStatus('');
  }
  function zoomOut() {
    zoom.want = 0; zoom.picking = false; canvas.classList.remove('zoom-pick');
    zoomBtn.textContent = 'Zoom'; zoomBtn.setAttribute('aria-pressed', 'false');
    if (zoom.saved) { zoom.panX0 = camera.position.x; zoom.panX1 = Math.min(zoom.saved.maxX, Math.max(zoom.saved.minX, camera.position.x)); }
  }
  zoomBtn.addEventListener('click', () => {
    if (zoom.want === 1) return zoomOut();
    zoom.picking = !zoom.picking;
    canvas.classList.toggle('zoom-pick', zoom.picking);
    setStatus(zoom.picking ? 'Click the spot to zoom in on (the ice box, the mailbox, a shop window…). Esc cancels.' : '');
  });
  canvas.addEventListener('dblclick', (ev) => { if (zoom.want === 1) return; const h = surfaceHit(ev, { facingOnly: false }); if (h) zoomTo(h); });
  function updateZoom(dt) {
    if (zoom.t === zoom.want) return;
    zoom.t = zoom.want > zoom.t ? Math.min(1, zoom.t + dt / 0.7) : Math.max(0, zoom.t - dt / 0.7);
    const k = zoom.t * zoom.t * (3 - 2 * zoom.t);
    const progress = zoom.want === 1 ? k : 1 - k; // 0 → 1 over the move, either direction
    camera.position.x = THREE.MathUtils.lerp(zoom.panX0, zoom.panX1, progress); // slide so the target ends up centred
    camera.setZoom(zoom.t, zoom.target, zoom.dist);
    if (zoom.t === 0 && zoom.saved) { controls.minX = zoom.saved.minX; controls.maxX = zoom.saved.maxX; controls.panBy(0); zoom.saved = null; }
  }
  const isZoomed = () => zoom.want === 1;

  let drag = null;
  canvas.addEventListener('pointerdown', (ev) => {
    if (zoom.picking) { const h = surfaceHit(ev, { facingOnly: false }); if (h) zoomTo(h); return; }
    if (art.pending) {
      const h = hitFor(art.pending, ev);
      if (!h) { setStatus(isSticker(art.pending) ? 'Stickers need a surface that faces the street. Try a wall, a shop window or the ice box.' : 'Click on the building fronts to place it.'); return; }
      art.update(art.pending, (p) => { p.x = h.x; p.y = h.y; p.z = h.z; });
      art.selected = art.pending; art.pending = null;
      art.save(); art.emit(); return;
    }
    const fh = facadeHit(ev) || (() => { rayFrom(ev); return raycaster.ray.intersectPlane(facadePlane, tmpV) ? { x: tmpV.x, y: tmpV.y } : null; })();
    const p = fh && art.pick(fh.x, fh.y);
    art.selected = p || null;
    if (p) { drag = { p, dx: p.x - fh.x, dy: p.y - fh.y }; openPanel(); }
    else drag = { pan: true, lastX: ev.clientX, lastY: ev.clientY, moved: 0 }; // grab the street and slide it
    canvas.setPointerCapture(ev.pointerId);
    art.emit();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (drag && drag.pan) {
      // metres per CSS pixel at the surface in view, so the street tracks the pointer
      const mPerPx = (camera.facadeHalfWidth * 2) / canvas.getBoundingClientRect().width;
      const dx = ev.clientX - drag.lastX, dy = ev.clientY - drag.lastY;
      drag.lastX = ev.clientX; drag.lastY = ev.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      controls.panBy(-dx * mPerPx);
      if (isZoomed() && zoom.t === 1) { zoom.target.y = Math.min(18, Math.max(0.5, zoom.target.y + dy * mPerPx)); camera.setZoom(1, zoom.target, zoom.dist); }
      canvas.style.cursor = 'grabbing';
      return;
    }
    moveQueued = { clientX: ev.clientX, clientY: ev.clientY };
  });
  function processMove() {
    const ev = moveQueued; moveQueued = null;
    if (!ev) return;
    if (zoom.picking) { canvas.style.cursor = 'zoom-in'; return; }
    if (art.pending) {
      const h = hitFor(art.pending, ev);
      canvas.style.cursor = h ? 'copy' : 'not-allowed';
      art.update(art.pending, (p) => { p.x = h ? h.x : NaN; p.y = h ? h.y : NaN; if (h) p.z = h.z; });
      return;
    }
    if (drag && !drag.pan) {
      canvas.style.cursor = 'grabbing';
      const p = drag.p;
      if (isSticker(p)) {
        const h = surfaceHit(ev);
        if (h) art.update(p, (q) => { q.x = h.x + drag.dx; q.y = h.y + drag.dy; q.z = h.z; });
      } else {
        const h = facadeHit(ev);
        if (h) art.update(p, (q) => { q.x = h.x + drag.dx; q.y = Math.max(q.w * q.aspect / 2 - 0.3, h.y + drag.dy); });
      }
      return;
    }
    const fh = facadeHit(ev);
    canvas.style.cursor = fh && art.pick(fh.x, fh.y) ? 'move' : 'grab';
  }
  const endDrag = () => { if (drag) { const wasArt = !drag.pan; drag = null; if (wasArt) { art.save(); art.emit(); } } };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  // wheel / trackpad: walks the block; zoomed in, it moves closer or further; Alt/Option + wheel resizes art
  window.addEventListener('wheel', (ev) => {
    if (ev.target.closest && ev.target.closest('#panel, #debug')) return;
    ev.preventDefault();
    const p = art.pending || art.selected;
    if (ev.altKey && p) {
      art.update(p, (q) => { q.w = q.w * Math.exp(-(ev.deltaY || ev.deltaX) * 0.0015); });
      syncPanel(); clearTimeout(canvas._wt); canvas._wt = setTimeout(() => art.save(), 300);
      return;
    }
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1; // lines / pages → px
    if (isZoomed() && zoom.t === 1 && Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)) {
      zoom.dist = Math.min(9, Math.max(0.8, zoom.dist * Math.exp(ev.deltaY * unit * 0.0015)));
      camera.setZoom(1, zoom.target, zoom.dist);
      return;
    }
    const d = (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) * unit;
    controls.scrollBy(d * 0.012 * (isZoomed() ? Math.max(0.15, zoom.dist / 22) : 1));
  }, { passive: false });

  // drag-and-drop an image file straight onto the wall
  frame.addEventListener('dragover', (ev) => { ev.preventDefault(); frame.classList.add('drop'); });
  frame.addEventListener('dragleave', () => frame.classList.remove('drop'));
  frame.addEventListener('drop', async (ev) => {
    ev.preventDefault(); frame.classList.remove('drop');
    const f = [...(ev.dataTransfer?.files || [])].find((x) => x.type.startsWith('image/'));
    if (!f) return;
    const style = $('artStyle').value;
    const p = await art.addFromSource(await fileToDataURL(f), { title: f.name, style, w: style === 'sticker' ? KINDS.sticker.width : 3.2 });
    const h = hitFor(p, ev);
    if (h) { art.update(p, (q) => { q.x = h.x; q.y = h.y; q.z = h.z; }); art.selected = p; art.save(); }
    else art.pending = p;
    art.emit();
  });

  // ---- panel ----
  const styleSel = $('artStyle');
  for (const [k, v] of Object.entries(ART_STYLES)) styleSel.append(new Option(v.label, k));
  $('artFile').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; ev.target.value = '';
    if (!f) return;
    const style = styleSel.value;
    try { beginPlacing(await art.addFromSource(await fileToDataURL(f), { title: f.name, style, w: style === 'sticker' ? KINDS.sticker.width : 3.2 })); }
    catch (e) { setStatus(e.message); }
  });

  // ---- art library (art source/<artist>/*.png → art-library.json) ----
  const libArtist = $('libArtist'), libKind = $('libKind'), libGrid = $('libGrid');
  function buildLibraryUI() {
    const lib = art.library;
    libArtist.replaceChildren(new Option('All artists', ''));
    for (const a of lib.artists) libArtist.append(new Option(`${a.name} (${a.pieces.length})`, a.id));
    libKind.replaceChildren(new Option('All types', ''));
    for (const [k, v] of Object.entries(KINDS)) libKind.append(new Option(v.label, k));
    renderLibrary();
  }
  function renderLibrary() {
    const a = libArtist.value, k = libKind.value;
    const items = [];
    for (const ar of art.library.artists) {
      if (a && ar.id !== a) continue;
      for (const p of ar.pieces) if (!k || p.kind === k) items.push(p);
    }
    libGrid.replaceChildren();
    if (!art.library.artists.length) {
      libGrid.innerHTML = '<p class="empty">No library yet. Put PNGs in <code>art source/&lt;artist&gt;/</code> and reopen with the launcher.</p>';
      return;
    }
    if (!items.length) { libGrid.innerHTML = '<p class="empty">Nothing of that type for this artist.</p>'; return; }
    for (const p of items) {
      const b = document.createElement('button');
      b.className = 'thumb'; b.type = 'button';
      b.title = `${p.title} · ${p.artist} · ${KINDS[p.kind]?.label || p.kind}`;
      b.setAttribute('aria-label', `Place ${p.title} by ${p.artist}`);
      const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = p.src || p.file;
      const tag = document.createElement('span'); tag.className = 'kind k-' + p.kind; tag.textContent = (KINDS[p.kind]?.label || p.kind).replace(/s$/, '');
      b.append(img, tag);
      b.addEventListener('click', async () => {
        try { beginPlacing(await art.addFromLibrary(p.key)); } catch (e) { setStatus(e.message); }
      });
      libGrid.append(b);
    }
  }
  libArtist.addEventListener('change', renderLibrary);
  libKind.addEventListener('change', renderLibrary);

  // ---- toolbar: Add art opens the panel; panel minimizes back to the button ----
  const panel = $('panel');
  function openPanel() { panel.hidden = false; $('addArt').hidden = true; }
  function closePanel() { panel.hidden = true; $('addArt').hidden = false; if (art.pending) art.remove(art.pending); }
  $('addArt').addEventListener('click', openPanel);
  $('closePanel').addEventListener('click', closePanel);
  function beginPlacing(p) {
    if (art.pending && art.pending !== p) art.remove(art.pending);
    art.pending = p; art.selected = null; art.emit();
    setStatus(isSticker(p)
      ? (isZoomed() ? 'Click any surface facing the street to stick it there.' : 'Click a surface to stick it. Tip: Zoom in first to put stickers on the ice box, mailbox or shop windows.')
      : 'Click a building front to place it. Option+scroll resizes.');
  }
  $('artSize').addEventListener('input', (ev) => { const p = art.selected; if (p) art.update(p, (q) => { q.w = parseFloat(ev.target.value); }); syncSizeLabel(); });
  $('artSize').addEventListener('change', () => art.save());
  $('artOpacity').addEventListener('input', (ev) => { const p = art.selected; if (p) art.update(p, (q) => { q.opacity = parseFloat(ev.target.value); }); });
  $('artOpacity').addEventListener('change', () => art.save());
  styleSel.addEventListener('change', () => {
    const p = art.selected; if (!p) return;
    art.update(p, (q) => {
      const toSticker = styleSel.value === 'sticker' && !isSticker(q);
      q.style = styleSel.value; q.opacity = ART_STYLES[q.style].opacity;
      if (toSticker) q.z = 0; // lands on the wall plane; drag it onto a prop when zoomed in
    });
    art.save(); syncPanel();
  });
  $('artDelete').addEventListener('click', () => art.selected && art.remove(art.selected));
  // two-step clear (embedded viewers block confirm())
  $('artClear').addEventListener('click', (ev) => {
    const b = ev.currentTarget;
    if (!art.pieces.length) return;
    if (b.dataset.armed) { art.clearAll(); b.textContent = 'clear all'; delete b.dataset.armed; return; }
    b.dataset.armed = '1'; b.textContent = 'click again to clear';
    setTimeout(() => { b.textContent = 'clear all'; delete b.dataset.armed; }, 3000);
  });

  const fmtSize = (w) => (w < 1 ? Math.round(w * 100) + ' cm' : w.toFixed(1) + ' m');
  function syncSizeLabel() { const p = art.selected; if (p) $('artSizeVal').textContent = fmtSize(p.w); }
  function syncPanel() {
    const p = art.selected;
    $('selBox').hidden = !p;
    if (p) {
      $('selTitle').textContent = p.title;
      $('selArtist').textContent = p.artist ? 'by ' + p.artist : '';
      // sticker sizes are in centimetres: give the slider a fine range for them
      const sz = $('artSize');
      if (isSticker(p)) { sz.min = 0.05; sz.max = 1.2; sz.step = 0.01; } else { sz.min = 0.3; sz.max = 14; sz.step = 0.1; }
      sz.value = p.w; syncSizeLabel();
      $('artOpacity').value = p.opacity;
      styleSel.value = p.style;
    }
    $('artCount').textContent = art.pieces.filter((q) => isFinite(q.x) && q !== art.pending).length;
    if (!art.pending && /^Click (a|any) /.test(statusEl.textContent)) setStatus('');
  }
  art.on(() => { syncPanel(); updateOutline(); });

  // ---- keys ----
  window.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if ((k === 'delete' || k === 'backspace') && art.selected) { e.preventDefault(); art.remove(art.selected); }
    else if (k === 'escape') {
      if (art.pending) art.remove(art.pending);
      else if (zoom.picking) { zoom.picking = false; canvas.classList.remove('zoom-pick'); setStatus(''); }
      else if (isZoomed()) zoomOut();
      art.selected = null; art.emit(); hideDebug();
    }
    else if (k === 'z') zoomBtn.click();
    else if (k === 'n') toggleNight();
    else if (k === '[' || k === ']') { const p = art.selected || art.pending; if (p) { art.update(p, (q) => { q.w = q.w * (k === ']' ? 1.1 : 1 / 1.1); }); art.save(); syncPanel(); } }
    else if (k === 'v') { presetKey = presetKey === 'spec' ? 'reference' : 'spec'; camera.applyPreset(CAMERA_PRESETS[presetKey]); camera.setZoom(zoom.t, zoom.target, zoom.dist); hud(); }
    else if (k === 'p') cycleResolution();
    else if (k === 'x') toggleTextures();
    else if (k === 'j') { PS1.uniforms.uJitterOn.value = PS1.uniforms.uJitterOn.value ? 0 : 1; hud(); }
    else if (k === 'g') { const d = post.uniforms.uDither; d.value = d.value === 0 ? RENDER.dither : d.value < 1 ? 1 : 0; hud(); }
    else if (k === 't') toggleDebug('atlas');
    else if (k === 'c') toggleDebug('crops');
    else if (k === 'h') document.body.classList.toggle('clean');
  });

  // ---- debug views: atlases and crop rectangles ----
  const dbg = $('debug');
  let dbgMode = null;
  function hideDebug() { dbg.hidden = true; dbgMode = null; }
  function toggleDebug(mode) {
    if (dbgMode === mode) return hideDebug();
    dbgMode = mode; dbg.hidden = false; dbg.innerHTML = '';
    const head = document.createElement('p');
    if (mode === 'atlas') {
      head.textContent = `Texture atlases (${textureSet.atlases.length} × ${ATLAS_SETTINGS.atlasW}×${ATLAS_SETTINGS.atlasH}) + tiles · press T to close`;
      dbg.append(head);
      textureSet.atlases.forEach((a) => { const c = a.canvas; c.className = 'px'; dbg.append(c); });
      const row = document.createElement('div'); row.className = 'tiles';
      for (const [k, t] of Object.entries(textureSet.tiles)) { const f = document.createElement('figure'); t.canvas.className = 'px'; f.append(t.canvas, Object.assign(document.createElement('figcaption'), { textContent: k })); row.append(f); }
      dbg.append(row);
    } else {
      head.textContent = 'Crop rectangles on the reference (edit px values in src/modules/block1-street1.js) · press C to close';
      dbg.append(head, drawCropOverlay(refImg, textureSet.debug.crops, 2400));
    }
  }

  // ---- HUD ----
  function hud() {
    $('hud').textContent = `${lighting && lighting.isNight ? 'Night' : 'Day'}  ·  ${CAMERA_PRESETS[presetKey].label}  ·  ${res.label}  ·  jitter ${PS1.uniforms.uJitterOn.value ? 'on' : 'off'}  ·  dither ${post.uniforms.uDither.value ? Math.round(post.uniforms.uDither.value * 100) + '%' : 'off'}`;
  }

  // ---- day / night ----
  lighting = createLighting({ scene, hemi, sun, post, built });
  const nightBtn = $('nightToggle');
  function toggleNight() {
    const night = lighting.toggle();
    nightBtn.textContent = night ? 'Day' : 'Night';
    nightBtn.setAttribute('aria-pressed', String(night));
    hud();
  }
  nightBtn.addEventListener('click', toggleNight);

  // ---- resolution button ----
  const resBtn = $('resToggle');
  function cycleResolution() {
    RENDER.resIndex = (RENDER.resIndex + 1) % RENDER.resolutions.length;
    applyResolution();
  }
  resBtn.addEventListener('click', cycleResolution);

  // ---- geometry-only view: swap every surface for flat-shaded clay (art and textures hidden) ----
  const clay = lambert({ color: '#cbc5b9', flatShading: true });
  const clayDouble = lambert({ color: '#cbc5b9', flatShading: true, side: THREE.DoubleSide });
  let texturesOn = true;
  const texBtn = $('texToggle');
  function toggleTextures() {
    texturesOn = !texturesOn;
    built.group.traverse((o) => {
      if (!o.isMesh) return;
      if (!texturesOn) { o.userData.texMat = o.userData.texMat || o.material; o.material = o.userData.texMat.side === THREE.DoubleSide ? clayDouble : clay; }
      else if (o.userData.texMat) o.material = o.userData.texMat;
    });
    texBtn.textContent = texturesOn ? 'Textures on' : 'Textures off';
    texBtn.setAttribute('aria-pressed', String(texturesOn));
    hud();
  }
  texBtn.addEventListener('click', toggleTextures);

  // ---- load saved art, then go ----
  post.uniforms.uLevels.value = RENDER.colorLevels;
  post.uniforms.uDither.value = RENDER.dither;
  applyResolution();
  buildLibraryUI();
  await art.load();
  art.flush();
  setStatus('');
  document.body.classList.add('ready');

  const clock = new THREE.Clock();
  let shadowAnchor = NaN;
  function frameLoop() {
    const dt = Math.min(0.05, clock.getDelta());
    const motion = controls.update(dt);
    updateZoom(dt);
    processMove();
    lighting.update(dt);
    PS1.uniforms.uAffineGlobal.value = PS1.settings.affineBase + PS1.settings.affineMotion * motion;

    // shadow frustum follows the camera in 4 m steps (avoids shimmer)
    const anchor = Math.round(camera.position.x / 4) * 4;
    if (anchor !== shadowAnchor) {
      shadowAnchor = anchor;
      sun.target.position.set(anchor, 4, 0);
      sun.position.copy(sun.target.position).addScaledVector(sunDir, 50);
      sun.target.updateMatrixWorld();
    }
    if (art.flush()) updateOutline();

    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
    requestAnimationFrame(frameLoop);
  }
  frameLoop();

  // handle for tests and the console
  window.__nyc = { THREE, renderer, scene, camera, controls, art, textureSet, built, RENDER, PS1, applyResolution, CAMERA_PRESETS,
    setPreset: (k) => { presetKey = k; camera.applyPreset(CAMERA_PRESETS[k]); hud(); },
    zoomTo, zoomOut, zoom,
    lighting, setNight: (n) => { lighting.set(n, true); nightBtn.textContent = n ? 'Day' : 'Night'; hud(); }, openPanel, closePanel,
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, atlases: textureSet.atlases.length }) };
}

function fileToDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}

start().catch((e) => {
  console.error(e);
  setStatus('Could not start: ' + e.message + (location.protocol === 'file:' ? ' — open it through the launcher (a local web server), not by double-clicking index.html.' : ''));
});
