// User art on the façade.
//
// The whole block front shares ONE pair of canvases at ART_DENSITY px per metre,
// laid out in world X/Y (metres along the block, metres above the street):
//   colour canvas — the art itself (with alpha)
//   params canvas — per-pixel blend recipe: R = how much the paint follows the
//                   surface relief (brick, panel grooves), G = how much soot/stain bleeds through
// Every street-facing surface in the façade layer samples it (see ps1-materials.js →
// FACADE_ART): brick, stone, trim, shop sign bands, shop frames and pilasters, door
// surrounds. Glass, doors, awnings and props don't. The art is mixed in BEFORE lighting,
// so sun, shadows, street lamps, fog and the PS1 dither all fall across it.
//
// Stickers are different: too small for the 40 px/m layer, so each one is its own
// little lit decal (a flat textured card a few mm proud of the surface) that can sit on
// any street-facing surface: walls, shop glass, the ice box, the mailbox, the gumball
// machine. They take the same sun, shadows and lamp light, and stay sharp when zoomed.

import * as THREE from 'three';
import { FACADE_ART } from './ps1-materials.js';

export const ART_DENSITY = 40; // texels per metre (brick texture is ~46/m)

// Style keys stay stable (saved art refers to them); labels are what visitors see.
export const ART_STYLES = {
  mural:   { label: 'Graffiti / painted', follow: 0.85, grime: 0.35, opacity: 0.95 },
  pasteup: { label: 'Wheatpaste poster',  follow: 0.35, grime: 0.12, opacity: 1.0, paper: true },
  sticker: { label: 'Sticker',            follow: 0.12, grime: 0.06, opacity: 1.0, dieCut: true },
  ghost:   { label: 'Ghost sign (faded)', follow: 1.0,  grime: 0.65, opacity: 0.62 },
};

// Library kinds → style + default width in metres. Stickers are shown ~3× life size:
// a real 10 cm sticker would be about 5 screen pixels from across the street.
export const KINDS = {
  graffiti:   { label: 'Graffiti',   style: 'mural',   width: 3.0 },
  wheatpaste: { label: 'Wheatpaste', style: 'pasteup', width: 0.9 },
  sticker:    { label: 'Stickers',   style: 'sticker', width: 0.2 },
};

const STORAGE_KEY = 'nyc-street-art.v2';
const OLD_STORAGE_KEY = 'nyc-street-art.v1';
const MAX_ART_PX = 512;
const MIN_W = 0.05, MAX_W = 14;
const DECAL_PX = 128;      // sticker texture size: crisp enough zoomed in, still PS1-chunky
export const isSticker = (p) => !!(ART_STYLES[p.style] || {}).dieCut;

function nearestTex(canvas, color) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false; t.anisotropy = 1;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

export class ArtManager {
  constructor() {
    this.pieces = [];
    this.selected = null;
    this.pending = null;   // piece following the cursor, not yet placed
    this.dirty = false;       // façade canvas needs repainting
    this.decalDirty = false;  // sticker cards need syncing
    this.decals = new Map();  // piece id → mesh
    this.listeners = new Set();
    this._nextId = 1;
    this.library = { artists: [] };
    this.libByKey = new Map();
  }

  /** One canvas spanning the façade: x from x0 to x1 (metres), y from 0 to height. */
  init(x0, x1, height) {
    this.x0 = x0; this.widthM = x1 - x0; this.heightM = height;
    this.colorCanvas = document.createElement('canvas');
    this.paramsCanvas = document.createElement('canvas');
    this.colorCanvas.width = this.paramsCanvas.width = Math.ceil(this.widthM * ART_DENSITY);
    this.colorCanvas.height = this.paramsCanvas.height = Math.ceil(height * ART_DENSITY);
    this.colorTexture = nearestTex(this.colorCanvas, true);
    this.paramsTexture = nearestTex(this.paramsCanvas, false);
    const u = FACADE_ART.uniforms;
    u.uFArt.value = this.colorTexture;
    u.uFParams.value = this.paramsTexture;
    u.uFOrigin.value.set(x0, 0);
    u.uFSize.value.set(this.widthM, height);
  }

  /** Stickers live as meshes in `group`; makeMaterial(texture) returns a lit PS1 material. */
  attachDecals(group, makeMaterial) { this.decalGroup = group; this.makeDecalMaterial = makeMaterial; }

  /** Is (x, y) on the paintable façade strip? */
  inBounds(x, y) { return x >= this.x0 && x <= this.x0 + this.widthM && y >= 0 && y <= this.heightM; }

  // ---- library (art source/<artist>/*.png, indexed into art-library.json) ----
  setLibrary(lib) {
    this.library = lib && Array.isArray(lib.artists) ? lib : { artists: [] };
    this.libByKey.clear();
    for (const a of this.library.artists) for (const p of a.pieces) {
      p.artist = a.name; p.artistUrl = a.url || '';
      p.key = `${a.id}/${p.file.split('/').pop()}`;
      this.libByKey.set(p.key, p);
    }
  }

  async addFromLibrary(key, opts = {}) {
    const item = this.libByKey.get(key);
    if (!item) throw new Error('That piece is no longer in the art library.');
    const kind = KINDS[item.kind] || KINDS.graffiti;
    return this.addFromSource(item.src || item.file, {
      title: item.title, artist: item.artist, libKey: key, kind: item.kind,
      style: kind.style, w: item.widthM || kind.width, ...opts,
    });
  }

  // ---- pieces ----
  async addFromSource(src, opts = {}) {
    const img = await loadArtImage(src);
    const style = opts.style || 'mural';
    const piece = {
      id: opts.id || 'art' + (this._nextId++),
      img, src: opts.libKey ? null : img._src,   // library pieces are saved by reference, not by pixels
      libKey: opts.libKey || null,
      x: opts.x ?? NaN, y: opts.y ?? NaN, z: opts.z ?? 0,
      wrap: opts.wrap || null,   // sticker on a round surface: { cx, cz, y0, y1, r0, r1, segs, theta }
      w: opts.w ?? 3.2,
      style,
      opacity: opts.opacity ?? (ART_STYLES[style] || ART_STYLES.mural).opacity,
      title: opts.title || 'Artwork',
      artist: opts.artist || '',
    };
    piece.aspect = img.height / img.width;
    this.pieces.push(piece);
    this.dirty = this.decalDirty = true;
    return piece;
  }

  remove(piece) {
    this.pieces = this.pieces.filter((p) => p !== piece);
    if (this.selected === piece) this.selected = null;
    if (this.pending === piece) this.pending = null;
    this.dirty = this.decalDirty = true; this.save(); this.emit();
  }

  clearAll() { this.pieces = []; this.selected = null; this.pending = null; this.dirty = this.decalDirty = true; this.save(); this.emit(); }

  rect(p) { const h = p.w * p.aspect; return { x0: p.x - p.w / 2, x1: p.x + p.w / 2, y0: p.y - h / 2, y1: p.y + h / 2 }; }

  /** topmost placed piece under a façade point */
  pick(x, y) {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i]; if (p === this.pending || !isFinite(p.x)) continue;
      const r = this.rect(p);
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return p;
    }
    return null;
  }

  /** change a piece (position, size, style…) and repaint */
  update(p, fn) {
    const was = isSticker(p);
    fn(p); p.w = Math.min(MAX_W, Math.max(MIN_W, p.w));
    this.decalDirty = true;
    if (!(was && isSticker(p))) this.dirty = true; // a sticker moving never needs the big canvas repainted
  }

  // ---- composite into the façade canvases (at most once per frame) ----
  flush() {
    let changed = false;
    if (this.decalDirty) { this.decalDirty = false; this.syncDecals(); changed = true; }
    if (!this.dirty || !this.colorCanvas) return changed;
    this.dirty = false;
    const D = ART_DENSITY;
    const cg = this.colorCanvas.getContext('2d'), pg = this.paramsCanvas.getContext('2d');
    cg.clearRect(0, 0, this.colorCanvas.width, this.colorCanvas.height);
    pg.clearRect(0, 0, this.paramsCanvas.width, this.paramsCanvas.height);
    cg.imageSmoothingEnabled = true; cg.imageSmoothingQuality = 'high';
    for (const p of this.pieces) {
      if (!isFinite(p.x) || isSticker(p)) continue;
      const r = this.rect(p);
      const st = ART_STYLES[p.style] || ART_STYLES.mural;
      const x = (r.x0 - this.x0) * D, y = (this.heightM - r.y1) * D, w = p.w * D, h = p.w * p.aspect * D;
      const paramCol = `rgb(${Math.round(st.follow * 255)},${Math.round(st.grime * 255)},0)`;
      cg.globalAlpha = p.opacity * (p === this.pending ? 0.75 : 1);
      if (st.paper) {
        // wheatpaste: a thin margin of cream paper around the print
        const m = Math.max(1.5, w * 0.03);
        cg.fillStyle = '#efe7d3';
        cg.fillRect(x - m, y - m, w + m * 2, h + m * 2);
        cg.drawImage(p.img, x, y, w, h);
        pg.fillStyle = paramCol;
        pg.fillRect(x - m, y - m, w + m * 2, h + m * 2);
      } else {
        cg.drawImage(p.img, x, y, w, h);
        pg.drawImage(tinted(p.img, paramCol), x, y, w, h);
      }
      cg.globalAlpha = 1;
    }
    this.colorTexture.needsUpdate = true;
    this.paramsTexture.needsUpdate = true;
    return true;
  }

  // ---- stickers: one lit card per piece ----
  syncDecals() {
    if (!this.decalGroup) return;
    const live = new Set();
    for (const p of this.pieces) {
      if (!isSticker(p)) continue;
      live.add(p.id);
      let m = this.decals.get(p.id);
      if (!m) {
        const tex = new THREE.CanvasTexture(decalCanvas(p));
        tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
        m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.makeDecalMaterial(tex));
        m.receiveShadow = true; m.castShadow = false; m.renderOrder = 2;
        this.decals.set(p.id, m); this.decalGroup.add(m);
      }
      const visible = isFinite(p.x);
      m.visible = visible;
      if (!visible) continue;
      if (p.wrap) {
        // wrapped round a pole or can: rebuild the bent card when anything about it changes
        const key = `w${p.wrap.cx.toFixed(3)},${p.wrap.cz.toFixed(3)},${p.wrap.theta.toFixed(3)},${p.y.toFixed(3)},${p.w.toFixed(3)}`;
        if (m.userData.key !== key) {
          m.geometry.dispose(); m.geometry = wrapGeometry(p);
          m.position.set(p.wrap.cx, 0, p.wrap.cz); m.scale.set(1, 1, 1);
          m.userData.key = key;
        }
      } else {
        if (m.userData.key !== 'flat') { m.geometry.dispose(); m.geometry = new THREE.PlaneGeometry(1, 1); m.userData.key = 'flat'; }
        const pad = DIE_PAD * p.w;
        m.position.set(p.x, p.y, p.z + 0.006);
        m.scale.set(p.w + pad * 2, p.w * p.aspect + pad * 2, 1);
      }
      const op = p.opacity * (p === this.pending ? 0.75 : 1);
      m.material.transparent = op < 0.999; m.material.opacity = op;
    }
    for (const [id, m] of this.decals) {
      if (live.has(id)) continue;
      this.decalGroup.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose();
      this.decals.delete(id);
    }
  }

  // ---- persistence (per browser; a missing or blocked localStorage is fine) ----
  save() {
    try {
      const data = this.pieces.filter((p) => isFinite(p.x) && p !== this.pending)
        .map(({ id, src, libKey, x, y, z, wrap, w, style, opacity, title, artist }) => ({ id, src, libKey, x, y, z, wrap, w, style, opacity, title, artist }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) { /* storage full or blocked — art still works for this session */ }
  }
  async load() {
    let data = [];
    try {
      data = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!data) data = (JSON.parse(localStorage.getItem(OLD_STORAGE_KEY) || '[]')).filter((d) => !d.plane || d.plane === 'front');
    } catch (e) { data = []; }
    for (const d of data) {
      try {
        if (d.libKey && this.libByKey.has(d.libKey)) await this.addFromLibrary(d.libKey, d);
        else if (d.src) await this.addFromSource(d.src, d);
      } catch (e) { /* skip broken entry */ }
    }
    const maxId = this.pieces.reduce((m, p) => Math.max(m, parseInt(String(p.id).replace(/\D/g, '')) || 0), 0);
    this._nextId = maxId + 1;
    this.emit();
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((fn) => fn(this)); }
}

// mask an image's alpha with a flat parameter colour (cached per image+colour)
function tinted(img, col) {
  img._tints = img._tints || {};
  if (img._tints[col]) return img._tints[col];
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = col; g.fillRect(0, 0, c.width, c.height);
  img._tints[col] = c;
  return c;
}

// A sticker bent round a low-poly prism (lamp post, litter basket, hydrant…). The card follows the
// prism's flat sides exactly, a few millimetres proud, so it neither floats off a face nor pokes past
// an edge. Width runs along the surface (arc length); stickers wider than ~90% of the way round are
// scaled down evenly, since the street camera only ever sees the front.
function wrapGeometry(p) {
  const c = p.wrap, N = c.segs, step = (Math.PI * 2) / N;
  const rAt = (y) => c.r0 + (c.r1 - c.r0) * Math.min(1, Math.max(0, (y - c.y0) / (c.y1 - c.y0)));
  // polygon radius at angle t, for a prism of circumradius r with a corner at angle 0
  const poly = (r, t) => { const a = ((t % step) + step) % step - step / 2; return r * Math.cos(step / 2) / Math.cos(a); };
  const pad = DIE_PAD * p.w;
  let w = p.w + pad * 2, h = p.w * p.aspect + pad * 2;
  const rMid = rAt(p.y) * Math.cos(step / 2);           // mean distance to the flat faces
  const maxArc = Math.PI * 2 * rMid * 0.9;
  if (w > maxArc) { const k = maxArc / w; w *= k; h *= k; }
  let yc = p.y;
  if (h < c.y1 - c.y0) yc = Math.min(c.y1 - h / 2, Math.max(c.y0 + h / 2, yc)); // keep it on the surface
  const y0 = yc - h / 2, y1 = yc + h / 2;
  const span = w / rMid, t0 = c.theta - span / 2, t1 = c.theta + span / 2;
  // sample at both ends and at every prism corner in between, so each face stays flat
  const ts = [t0];
  for (let k = Math.ceil(t0 / step); k * step < t1; k++) if (k * step > t0) ts.push(k * step);
  ts.push(t1);
  const pos = [], nrm = [], uv = [], idx = [];
  ts.forEach((t, i) => {
    const u = (t - t0) / (t1 - t0);
    for (const [y, v] of [[y0, 0], [y1, 1]]) {
      const r = poly(rAt(y), t) + 0.005;
      pos.push(r * Math.sin(t), y, r * Math.cos(t));
      nrm.push(Math.sin(t), 0, Math.cos(t));
      uv.push(u, v);
    }
    if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// white outline around the art's silhouette, like a die-cut vinyl sticker, scaled to DECAL_PX
const DIE_PAD = 0.07; // border width as a fraction of the sticker width
function decalCanvas(p) {
  const src = p.img, s = Math.min(1, DECAL_PX / Math.max(src.width, src.height));
  const img = document.createElement('canvas');
  img.width = Math.max(1, Math.round(src.width * s)); img.height = Math.max(1, Math.round(src.height * s));
  const ig = img.getContext('2d'); ig.imageSmoothingQuality = 'high'; ig.drawImage(src, 0, 0, img.width, img.height);
  const r = Math.max(2, Math.round(img.width * DIE_PAD));
  const c = document.createElement('canvas');
  c.width = img.width + r * 2; c.height = img.height + r * 2;
  const g = c.getContext('2d');
  const white = tinted(img, '#f4f1ea');
  for (let a = 0; a < 16; a++) {
    const t = (a / 16) * Math.PI * 2;
    g.drawImage(white, r + Math.cos(t) * r, r + Math.sin(t) * r);
  }
  g.drawImage(white, r, r);
  g.drawImage(img, r, r);
  return c;
}

/** Load, downscale to ≤512 px and re-encode so uploads fit in localStorage. */
export function loadArtImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, MAX_ART_PX / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      const hasAlpha = (() => { const d = g.getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 16) if (d[i] < 250) return true; return false; })();
      c._src = hasAlpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88);
      res(c);
    };
    img.onerror = () => rej(new Error('That file could not be read as an image.'));
    img.src = src;
  });
}

/** Load the art library: embedded copy in the single-file build, else art-library.json next to the page. */
export async function loadLibrary() {
  if (globalThis.__NYC_ART_LIBRARY__) return globalThis.__NYC_ART_LIBRARY__;
  try {
    const r = await fetch('art-library.json', { cache: 'no-store' });
    if (r.ok) return await r.json();
  } catch (e) { /* opened without a server, or no library yet */ }
  return { artists: [] };
}
