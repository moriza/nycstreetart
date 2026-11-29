// Texture atlas generation from the reference photograph.
//
// Pipeline for every crop:
//   1. drawImage the normalized rect from the reference into a tiny canvas
//      (browser area-averages on downscale → keeps grime, loses detail like PS1 VRAM)
//   2. optional: make tileable (offset + cross-fade the borders)
//   3. quantize each channel to N levels with a 4×4 ordered Bayer dither
//   4. tiles become their own RepeatWrapping textures; unique crops are shelf-packed
//      into a few atlases (≤ 512×256 each) and addressed by UV rects
//
// Everything uses NearestFilter, no mipmaps, no anisotropy, sRGB.

import * as THREE from 'three';

export const ATLAS_SETTINGS = {
  levels: 32,          // per channel (16–32 reads as PS1 15-bit colour)
  dither: 0.4,         // 0 = flat posterize, 1 = full Bayer
  atlasW: 512, atlasH: 256,
  padding: 1,
};

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

export function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Could not load reference image: ' + src));
    img.src = src;
  });
}

function cropToCanvas(img, rect, tw, th) {
  const c = document.createElement('canvas');
  c.width = tw; c.height = th;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const sx = rect.u0 * img.naturalWidth, sy = rect.v0 * img.naturalHeight;
  const sw = (rect.u1 - rect.u0) * img.naturalWidth, sh = (rect.v1 - rect.v0) * img.naturalHeight;
  // Two-step downscale for large ratios so small textures average properly.
  if (sw / tw > 3 || sh / th > 3) {
    const mid = document.createElement('canvas');
    mid.width = tw * 3; mid.height = th * 3;
    const mg = mid.getContext('2d');
    mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = 'high';
    mg.drawImage(img, sx, sy, sw, sh, 0, 0, mid.width, mid.height);
    g.drawImage(mid, 0, 0, tw, th);
  } else {
    g.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
  }
  return c;
}

/** Offset-and-blend: makes edges wrap seamlessly while keeping the crop's centre intact. */
function makeTileable(canvas, band = 0.22) {
  const w = canvas.width, h = canvas.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const src = g.getImageData(0, 0, w, h);
  const out = g.createImageData(w, h);
  const s = src.data, o = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const xs = (x + (w >> 1)) % w, ys = (y + (h >> 1)) % h;
      const j = (ys * w + xs) * 4;
      // weight of the original: 1 in the middle, fades to 0 at the borders
      const ex = Math.min(x, w - 1 - x) / (w * band), ey = Math.min(y, h - 1 - y) / (h * band);
      const m = Math.min(1, Math.min(ex, ey));
      for (let k = 0; k < 3; k++) o[i + k] = s[i + k] * m + s[j + k] * (1 - m);
      o[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
}

/** Pull every pixel toward the crop's mean colour (contrast < 1 calms blotchy photo crops). */
function setContrast(canvas, k) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const im = g.getImageData(0, 0, canvas.width, canvas.height), d = im.data;
  const m = [0, 0, 0]; const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; }
  m[0] /= n; m[1] /= n; m[2] /= n;
  for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] = m[j] + (d[i + j] - m[j]) * k;
  g.putImageData(im, 0, 0);
}

/**
 * Fallback when a crop can't tile (the tree crop is half sky): keep only its leaf
 * colours and redistribute them as tileable clumps. Colours stay faithful to the
 * reference; the arrangement is generated.
 */
function foliageFrom(src, w, h) {
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height).data;
  const leaves = [];
  for (let i = 0; i < sd.length; i += 4) {
    const r = sd[i], g = sd[i + 1], b = sd[i + 2];
    if (g > b + 18 && r + g + b < 600) leaves.push([r, g, b, (r + g + b) / 3]);
  }
  leaves.sort((a, b) => a[3] - b[3]);
  const pick = (t) => leaves[Math.min(leaves.length - 1, Math.max(0, Math.floor(t * leaves.length)))] || [90, 100, 40];
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  const im = g.createImageData(w, h), d = im.data;
  // periodic value noise: sum of a few wrapped sine blobs → seamless
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blobs = Array.from({ length: 26 }, () => [rnd() * w, rnd() * h, 2 + rnd() * 5, rnd()]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 0.35;
    for (const [bx, by, br, bv] of blobs) {
      let dx = Math.abs(x - bx); dx = Math.min(dx, w - dx);
      let dy = Math.abs(y - by); dy = Math.min(dy, h - dy);
      const f = Math.max(0, 1 - Math.hypot(dx, dy) / br);
      v += f * f * (bv - 0.35);
    }
    const col = pick(Math.max(0, Math.min(1, v + (rnd() - 0.5) * 0.12)));
    const i = (y * w + x) * 4;
    d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}

export function quantizeDither(canvas, levels = ATLAS_SETTINGS.levels, dither = ATLAS_SETTINGS.dither) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const im = g.getImageData(0, 0, canvas.width, canvas.height);
  const d = im.data, w = canvas.width, L = levels - 1;
  for (let i = 0; i < d.length; i += 4) {
    const p = i >> 2, x = p % w, y = (p / w) | 0;
    const t = 0.5 + (BAYER4[(y & 3) * 4 + (x & 3)] - 0.5) * dither;
    for (let k = 0; k < 3; k++) {
      const v = Math.floor((d[i + k] / 255) * L + t) / L;
      d[i + k] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  g.putImageData(im, 0, 0);
}

function meanColor(canvas) {
  const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
  const c = new THREE.Color(r / n / 255, gg / n / 255, b / n / 255); // sRGB values
  c.convertSRGBToLinear();
  return c;
}

function ps1Texture(canvas, repeat = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.anisotropy = 1;
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** Simple shelf packer. items: [{key, canvas}] → atlases with uv rects. */
function packAtlases(items, W, H, pad) {
  const sorted = [...items].sort((a, b) => b.canvas.height - a.canvas.height || b.canvas.width - a.canvas.width);
  const atlases = [];
  const place = (it) => {
    for (const a of atlases) {
      if (tryPlace(a, it)) return;
    }
    const a = { canvas: document.createElement('canvas'), shelves: [], y: 0, entries: [] };
    a.canvas.width = W; a.canvas.height = H;
    atlases.push(a);
    if (!tryPlace(a, it)) throw new Error(`Crop "${it.key}" (${it.canvas.width}×${it.canvas.height}) is larger than the atlas ${W}×${H}`);
  };
  const tryPlace = (a, it) => {
    const w = it.canvas.width + pad * 2, h = it.canvas.height + pad * 2;
    for (const s of a.shelves) {
      if (h <= s.h && s.x + w <= W) { put(a, it, s.x, s.y); s.x += w; return true; }
    }
    if (a.y + h <= H && w <= W) {
      const s = { x: w, y: a.y, h };
      a.shelves.push(s); put(a, it, 0, a.y); a.y += h; return true;
    }
    return false;
  };
  const put = (a, it, x, y) => {
    const g = a.canvas.getContext('2d');
    // edge-extend padding so nearest sampling at the border never reads a neighbour
    g.drawImage(it.canvas, x, y, it.canvas.width + pad * 2, it.canvas.height + pad * 2);
    g.drawImage(it.canvas, x + pad, y + pad);
    a.entries.push({ key: it.key, x: x + pad, y: y + pad, w: it.canvas.width, h: it.canvas.height });
  };
  sorted.forEach(place);
  return atlases;
}

/**
 * Build all textures for a block.
 * @param images  {refId: HTMLImageElement}
 * @param config  {tiles, props, modules, refId}
 * @returns { tiles: {name: {texture, tile:[w,h], mean}}, rects: {key: {atlas, u0,v0,u1,v1}}, atlases: [{texture, canvas}], debug }
 */
export function buildTextureSet(images, { tiles, propCrops, modules, refId }) {
  const img = images[refId];
  const out = { tiles: {}, rects: {}, atlases: [], debug: { crops: [] } };

  for (const [name, def] of Object.entries(tiles)) {
    let c = cropToCanvas(img, def.rect, def.size[0], def.size[1]);
    if (def.procedural === 'foliage') c = foliageFrom(c, def.size[0], def.size[1]);
    else if (def.tileable !== false) makeTileable(c);
    if (def.contrast != null) setContrast(c, def.contrast);
    quantizeDither(c);
    out.tiles[name] = { texture: ps1Texture(c, true), tile: def.tile, mean: meanColor(c), canvas: c };
    out.debug.crops.push({ key: 'tile:' + name, rect: def.rect });
  }

  const items = [];
  for (const [name, def] of Object.entries(propCrops)) {
    const c = cropToCanvas(images[def.ref || refId], def.rect, def.size[0], def.size[1]);
    quantizeDither(c);
    items.push({ key: 'prop.' + name, canvas: c });
    out.debug.crops.push({ key: 'prop.' + name, rect: def.rect });
  }
  for (const m of modules) {
    const mimg = images[m.ref || refId];
    for (const [name, def] of Object.entries(m.crops)) {
      const c = cropToCanvas(mimg, def.rect, def.size[0], def.size[1]);
      quantizeDither(c);
      items.push({ key: `${m.id}.${name}`, canvas: c });
      out.debug.crops.push({ key: `${m.id}.${name}`, rect: def.rect });
    }
  }

  const { atlasW, atlasH, padding } = ATLAS_SETTINGS;
  const packed = packAtlases(items, atlasW, atlasH, padding);
  packed.forEach((a, i) => {
    const tex = ps1Texture(a.canvas, false);
    out.atlases.push({ texture: tex, canvas: a.canvas, index: i });
    for (const e of a.entries) {
      // half-texel inset; CanvasTexture flipY → v = 1 - y/H
      const hx = 0.5 / atlasW, hy = 0.5 / atlasH;
      out.rects[e.key] = {
        atlas: i,
        u0: e.x / atlasW + hx, u1: (e.x + e.w) / atlasW - hx,
        v0: 1 - (e.y + e.h) / atlasH + hy, v1: 1 - e.y / atlasH - hy,
        px: [e.w, e.h],
      };
    }
  });
  return out;
}

/** Debug: draw the reference with every crop rectangle labelled. */
export function drawCropOverlay(img, crops, maxW = 1800) {
  const s = Math.min(1, maxW / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  g.font = '10px monospace';
  crops.forEach((cr, i) => {
    const r = cr.rect, hue = (i * 47) % 360;
    g.strokeStyle = `hsl(${hue} 90% 60%)`; g.lineWidth = 1;
    const x = r.u0 * c.width, y = r.v0 * c.height, w = (r.u1 - r.u0) * c.width, h = (r.v1 - r.v0) * c.height;
    g.strokeRect(x + 0.5, y + 0.5, w, h);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x, y, g.measureText(cr.key).width + 4, 11);
    g.fillStyle = `hsl(${hue} 90% 70%)`; g.fillText(cr.key, x + 2, y + 9);
  });
  return c;
}
