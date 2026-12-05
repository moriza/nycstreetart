// Scene construction: modular façades, street, corners, cross streets and props.
//
// Everything is built from boxes, planes, cylinders and extrusions, then merged
// per material by a Batcher so the whole block draws in a few dozen calls.
// Façade walls stay separate meshes (one per module) because each carries its
// own art canvas.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { lambert, basic, wallMaterial } from './ps1-materials.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const M4 = () => new THREE.Matrix4();
const T = (x, y, z) => M4().makeTranslation(x, y, z);
const RX = (a) => M4().makeRotationX(a);
const RY = (a) => M4().makeRotationY(a);
const RZ = (a) => M4().makeRotationZ(a);
const mul = (...ms) => ms.reduce((acc, m) => acc.multiply(m), M4());

// ---------------------------------------------------------------- batching
class Batcher {
  constructor() { this.buckets = new Map(); }
  add(geo, mat, matrix, { cast = true, receive = true } = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.clearGroups();
    if (matrix) g.applyMatrix4(matrix);
    const key = mat.uuid + (cast ? 'c' : '') + (receive ? 'r' : '');
    if (!this.buckets.has(key)) this.buckets.set(key, { mat, cast, receive, geos: [] });
    this.buckets.get(key).geos.push(g);
  }
  build(parent) {
    let calls = 0;
    for (const b of this.buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast; mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh); calls++;
      b.geos.forEach((g) => g.dispose());
    }
    this.buckets.clear();
    return calls;
  }
}

// ---------------------------------------------------------------- uv helpers
function uvScale(geo, sx, sy) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  return geo;
}
function uvRect(geo, r, vFrom = 0, vTo = 1) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i), v = vFrom + uv.getY(i) * (vTo - vFrom);
    uv.setXY(i, r.u0 + u * (r.u1 - r.u0), r.v0 + v * (r.v1 - r.v0));
  }
  return geo;
}
function subRect(r, a0, a1, b0 = 0, b1 = 1) { // horizontal a0..a1, vertical b0..b1 fractions (v from bottom)
  const du = r.u1 - r.u0, dv = r.v1 - r.v0;
  return { ...r, u0: r.u0 + du * a0, u1: r.u0 + du * a1, v0: r.v0 + dv * b0, v1: r.v0 + dv * b1 };
}

// ---------------------------------------------------------------- the builder
export function buildBlock(textureSet, block) {
  const { tiles, rects, atlases } = textureSet;
  const S = block.STREET;
  const group = new THREE.Group();
  group.name = 'block';
  const batch = new Batcher();
  // Round surfaces that stickers wrap around (poles, cans, hydrant, trunks, drainpipes).
  // Each is a low-poly prism: y0..y1 in world metres, radius r0 at the bottom and r1 at the top,
  // `segs` flat sides with a corner at angle 0 (the angle is measured from +z toward +x, as in CylinderGeometry).
  const curved = [];
  const cyl = (cx, cz, y0, height, r0, r1, segs, name) => curved.push({ cx, cz, y0, y1: y0 + height, r0, r1, segs, name });

  // ---- materials (shared, few) ----
  const tileMat = {};
  for (const [name, t] of Object.entries(tiles)) {
    // brick, stone and trim are part of the paintable façade layer (see FACADE_ART)
    const recv = ['brick', 'stone', 'trim'].includes(name);
    tileMat[name] = { mat: lambert({ map: t.texture, affine: name === 'asphalt' ? 0.6 : 0.0, artReceiver: recv, artMean: t.mean, artFollow: 0.8 }), tile: t.tile, mean: t.mean };
  }
  tileMat.leaves.mat.alphaTest = 0;
  // atlas surfaces (shop sign bands, pilasters, door surrounds…) take façade art; glass and windows use the glow materials, which don't
  const canvasMean = (cv) => {
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) { if (d[i + 3] < 8) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    return new THREE.Color(r / n / 255, g / n / 255, b / n / 255).convertSRGBToLinear();
  };
  const atlasMat = atlases.map((a) => lambert({ map: a.texture, affine: 1.0, artReceiver: true, artMean: canvasMean(a.canvas), artFollow: 0.4 }));
  const glowMat = (k) => atlases.map((a) => lambert({ map: a.texture, emissive: new THREE.Color(k, k * 0.92, k * 0.8), emissiveMap: a.texture, affine: 0.6 }));
  const glowHi = glowMat(0.42), glowLo = glowMat(0.14), glowShop = glowMat(0.42); // parlor / upstairs / storefronts (night mode retints each)
  const colorCache = new Map();
  const colorMat = (c, opts = {}) => {
    const col = c instanceof THREE.Color ? c : new THREE.Color(c);
    const key = col.getHexString() + JSON.stringify(opts);
    const { basic: isBasic, ...rest } = opts;
    // flat-coloured shop frames and cornices take façade art too (with gentle relief)
    if (!colorCache.has(key)) colorCache.set(key, isBasic ? basic({ color: col, ...rest }) : lambert({ color: col, artReceiver: true, artFollow: 0.3, ...rest }));
    return colorCache.get(key);
  };
  // mean colour of an atlas rect, as a linear THREE.Color
  const rectMean = (key) => {
    const r = rects[key]; if (!r) return new THREE.Color(0.4, 0.4, 0.4);
    const cv = atlases[r.atlas].canvas, W = cv.width, H = cv.height;
    const x = Math.floor(r.u0 * W), w = Math.max(1, Math.floor((r.u1 - r.u0) * W));
    const y = Math.floor((1 - r.v1) * H), h = Math.max(1, Math.floor((r.v1 - r.v0) * H));
    const d = cv.getContext('2d').getImageData(x, y, w, h).data;
    let R = 0, G = 0, B = 0; const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; }
    return new THREE.Color(R / n / 255, G / n / 255, B / n / 255).convertSRGBToLinear();
  };
  const R = (key) => { const r = rects[key]; if (!r) console.warn('missing crop', key); return r; };

  const IRON = colorMat('#221d1a');
  const DARK = colorMat('#1c1512');

  // ---- primitive emitters (local matrix → world via parent matrix P) ----
  function plane(P, w, h, matrix, mat, { tile, rect, glow, cast = true, receive = true, vFrom, vTo } = {}) {
    const g = new THREE.PlaneGeometry(w, h);
    if (rect) uvRect(g, rect, vFrom, vTo); else if (tile) uvScale(g, w / tile[0], h / tile[1]);
    batch.add(g, mat, mul(P, matrix), { cast, receive });
    g.dispose();
  }
  /** Box out of 6 planes so each face can have its own material/uv. */
  function box(P, { w, h, d, x = 0, y = 0, z = 0, rot = null, mat, faces = {}, skip = [], cast = true, receive = true }) {
    const base = mul(T(x, y, z), rot || M4());
    const def = (name) => faces[name] || mat;
    const F = [
      ['pz', w, h, T(0, 0, d / 2)],
      ['nz', w, h, mul(T(0, 0, -d / 2), RY(Math.PI))],
      ['px', d, h, mul(T(w / 2, 0, 0), RY(Math.PI / 2))],
      ['nx', d, h, mul(T(-w / 2, 0, 0), RY(-Math.PI / 2))],
      ['py', w, d, mul(T(0, h / 2, 0), RX(-Math.PI / 2))],
      ['ny', w, d, mul(T(0, -h / 2, 0), RX(Math.PI / 2))],
    ];
    for (const [name, fw, fh, m] of F) {
      if (skip.includes(name)) continue;
      const f = def(name); if (!f) continue;
      const spec = f.mat ? f : { mat: f };
      let mm = spec.mat, tile = spec.tile, rect = spec.rect;
      if (mm && mm.tileRef) { tile = mm.tile; mm = mm.mat; }
      plane(P, fw, fh, mul(base, m), mm, { tile, rect, cast, receive, vFrom: spec.vFrom, vTo: spec.vTo });
    }
  }
  const T_ = (name) => ({ tileRef: true, mat: tileMat[name].mat, tile: tileMat[name].tile });
  function geo(P, g, mat, matrix = M4(), opts) { batch.add(g, mat, mul(P, matrix), opts); g.dispose(); }

  // recessed opening: back plane + four reveals (local coords on a wall at z=0)
  function recess(P, x0, x1, y0, y1, depth, back, revealMat = T_('brick')) {
    const w = x1 - x0, h = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    plane(P, w, h, T(cx, cy, -depth), back.mat, { rect: back.rect, tile: back.tile, cast: false });
    const rm = revealMat.tileRef ? revealMat.mat : revealMat, rt = revealMat.tileRef ? revealMat.tile : null;
    plane(P, depth, h, mul(T(x0, cy, -depth / 2), RY(Math.PI / 2)), rm, { tile: rt });
    plane(P, depth, h, mul(T(x1, cy, -depth / 2), RY(-Math.PI / 2)), rm, { tile: rt });
    plane(P, w, depth, mul(T(cx, y1, -depth / 2), RX(Math.PI / 2)), rm, { tile: rt });
    plane(P, w, depth, mul(T(cx, y0, -depth / 2), RX(-Math.PI / 2)), rm, { tile: rt });
  }

  // ---------------------------------------------------------------- façade module
  const px2m = block.REFERENCE.pxPerMeter;
  const Y = block.Y;
  let cursorX = null;

  for (const mod of block.MODULES) {
    const x0 = mod.x0 ?? (mod.refX0 / px2m);
    const w = mod.width ?? ((mod.refX1 - mod.refX0) / px2m);
    mod._x0 = x0; mod._w = w;
    if (cursorX !== null && Math.abs(cursorX - x0) > 0.01) console.warn(`Module ${mod.id} does not connect: gap ${(x0 - cursorX).toFixed(2)} m`);
    cursorX = x0 + w;
    const lx = (p) => (p - mod.refX0) / px2m; // module-local meters
    const P = T(x0, 0, mod.z || 0);
    const topY = S.groundFloorTop + (mod.floors - 1) * S.floorHeight;
    const wallTop = topY + 0.75;
    const openings = [];
    const crop = (k) => R(`${mod.id}.${k}`);
    const addOpening = (a, b, c, d) => openings.push([Math.max(0.05, a), Math.min(w - 0.05, b), Math.max(-0.1, c), d]);

    for (const el of mod.elements) {
      if (el.type === 'window') {
        const a = lx(el.x0), b = lx(el.x1), y0 = Y(el.y0), y1 = Y(el.y1);
        addOpening(a, b, y0, y1);
        recess(P, a, b, y0, y1, 0.2, { mat: glowHi[crop(el.crop).atlas], rect: crop(el.crop) });
        if (el.sill) box(P, { w: b - a + 0.18, h: 0.1, d: 0.16, x: (a + b) / 2, y: y0 - 0.05, z: 0.06, mat: T_('stone') });
        if (el.lintel) box(P, { w: b - a + 0.28, h: 0.3, d: 0.1, x: (a + b) / 2, y: y1 + 0.17, z: 0.03, mat: T_('stone') });
      }
      else if (el.type === 'basement') {
        const a = lx(el.x0), b = lx(el.x1), y0 = Y(el.y0 ?? 795), y1 = Y(el.y1 ?? 680);
        addOpening(a, b, y0, y1);
        recess(P, a, b, y0, y1, 0.22, { mat: glowLo[crop(el.crop).atlas], rect: crop(el.crop) }, T_('stone'));
      }
      else if (el.type === 'storefront') buildStorefront(P, mod, el, lx, crop, addOpening, w);
      else if (el.type === 'stoop') buildStoop(P, el, lx, crop, addOpening);
      else if (el.type === 'fence') buildFence(P, lx(el.x0), lx(el.x1), S.fenceZ);
      else if (el.type === 'fireEscape') buildFireEscape(P, lx(el.x0), lx(el.x1), mod.floors);
      else if (el.type === 'ac') {
        const a = lx(el.x0), b = lx(el.x1);
        const y = S.groundFloorTop + (el.floor - 2) * S.floorHeight + S.upperSill + 0.26;
        const side = colorMat('#a9a59b');
        box(P, { w: b - a, h: 0.46, d: 0.6, x: (a + b) / 2, y, z: 0.12, mat: side, faces: { pz: { mat: atlasMat[R('prop.acUnit').atlas], rect: R('prop.acUnit') } } });
      }
    }

    // upper floors
    mod.upperWindows.forEach(([p0, p1], i) => {
      for (let f = 2; f <= mod.floors; f++) {
        const a = lx(p0), b = lx(p1);
        const y0 = S.groundFloorTop + (f - 2) * S.floorHeight + S.upperSill, y1 = y0 + S.upperWinH;
        addOpening(a, b, y0, y1);
        const key = mod.upperCrops[(i + f) % mod.upperCrops.length];
        recess(P, a, b, y0, y1, 0.18, { mat: glowLo[crop(key).atlas], rect: crop(key) });
        box(P, { w: b - a + 0.16, h: 0.09, d: 0.14, x: (a + b) / 2, y: y0 - 0.045, z: 0.05, mat: T_('stone') });
        box(P, { w: b - a + 0.12, h: 0.16, d: 0.05, x: (a + b) / 2, y: y1 + 0.09, z: 0.02, mat: T_('trim') });
      }
    });

    // cornice + party-wall drainpipe
    const corniceCol = colorMat('#4d3f35');
    box(P, { w: w + 0.02, h: 0.7, d: 0.55, x: w / 2, y: topY + 0.45, z: 0.27, mat: corniceCol });
    for (let bx = 0.4; bx < w - 0.2; bx += 1.2) box(P, { w: 0.18, h: 0.45, d: 0.4, x: bx, y: topY - 0.05, z: 0.2, mat: corniceCol });
    if (mod.pipeAtEnd) { geo(P, new THREE.CylinderGeometry(0.05, 0.05, wallTop, 6), colorMat('#3a3633'), T(w - 0.1, wallTop / 2, 0.1)); cyl(x0 + w - 0.1, (mod.z || 0) + 0.1, 0, wallTop, 0.05, 0.05, 6, 'drainpipe'); }

    // the wall itself — shape with holes, uv = meters (wall shader tiles brick/stone from it)
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.3); shape.lineTo(w, -0.3); shape.lineTo(w, wallTop); shape.lineTo(0, wallTop); shape.closePath();
    for (const [a, b, c, d] of openings) {
      const hole = new THREE.Path();
      hole.moveTo(a, c); hole.lineTo(b, c); hole.lineTo(b, d); hole.lineTo(a, d); hole.closePath();
      shape.holes.push(hole);
    }
    const wallGeo = new THREE.ShapeGeometry(shape);
    const wmat = wallMaterial({ brick: tiles.brick, stone: tiles.stone, baseTop: mod.baseTop || 0, tint: mod.tint });
    const wall = new THREE.Mesh(wallGeo, wmat);
    wall.position.set(x0, 0, mod.z || 0);
    wall.castShadow = true; wall.receiveShadow = true;
    wall.userData = { moduleId: mod.id, artSurface: true };
    group.add(wall);

    // corner side walls
    if (mod.cornerLeft) buildSideWall(T(x0, 0, 0), RY(-Math.PI / 2), mod, wallTop, crop, 'left');
    if (mod.cornerRight) buildSideWall(T(x0 + w, 0, 0), RY(Math.PI / 2), mod, wallTop, crop, 'right');
  }

  // ---------------------------------------------------------------- storefront
  function buildStorefront(P, mod, el, lx, crop, addOpening, modW) {
    const a = lx(el.x0), b = lx(el.x1), w = b - a, cx = (a + b) / 2;
    const top = Y(el.top), fb = Y(el.fasciaBottom), ft = Y(el.frontTop ?? el.fasciaBottom);
    const frame = colorMat(el.frameColor || rectMean(`${mod.id}.${el.fasciaCrop}`).multiplyScalar(0.95));
    addOpening(a, b, 0.0, top);
    const fasciaR = crop(el.fasciaCrop), frontR = crop(el.frontCrop);
    // fascia / sign band, proud of the wall
    box(P, { w, h: top - fb, d: 0.22, x: cx, y: (top + fb) / 2, z: 0.11, mat: frame,
      faces: { pz: { mat: atlasMat[fasciaR.atlas], rect: fasciaR } } });
    box(P, { w: w + 0.16, h: 0.12, d: 0.34, x: cx, y: top + 0.06, z: 0.15, mat: frame });
    // glass + door + kickplate photo, recessed
    const inset = 0.14;
    // lower panels (bulkheads, door bottoms) are paintable façade; the glass above glows and isn't
    const kick = Math.min(ft - 0.3, el.kickTop ?? 0.95), kf = (kick - 0.15) / (ft - 0.15);
    plane(P, w - inset * 2, kick - 0.15, T(cx, (kick + 0.15) / 2, -0.16), atlasMat[frontR.atlas], { rect: frontR, vFrom: 0, vTo: kf, cast: false });
    plane(P, w - inset * 2, ft - kick, T(cx, (ft + kick) / 2, -0.16), glowShop[frontR.atlas], { rect: frontR, vFrom: kf, vTo: 1, cast: false });
    if (ft < fb - 0.01) plane(P, w - inset * 2, fb - ft, T(cx, (fb + ft) / 2, -0.12), frame, {});
    // pilasters + head reveal
    for (const px_ of [a + inset / 2, b - inset / 2]) box(P, { w: inset, h: fb - 0.15, d: 0.36, x: px_, y: (fb + 0.15) / 2, z: 0.02, mat: frame });
    plane(P, w - inset * 2, 0.36, mul(T(cx, fb, 0.02), RX(Math.PI / 2)), frame, {});
    // mullion shadows read better with a sill ledge
    box(P, { w: w - inset * 2, h: 0.1, d: 0.12, x: cx, y: 0.2, z: -0.1, mat: T_('stone') });

    if (el.awningCrop) {
      const ar = crop(el.awningCrop);
      const ab = Y(el.awningBottom), drop = fb - ab, depth = 1.35, val = Math.min(0.32, drop * 0.35);
      const slopeH = drop - val;
      const slopeLen = Math.hypot(slopeH, depth);
      const ang = Math.atan2(slopeH, depth);
      const amat = atlasMat[ar.atlas];
      // slope: hinged at the fascia bottom, runs out over the sidewalk
      plane(P, w, slopeLen, mul(T(cx, fb - slopeH / 2, 0.22 + depth / 2), RX(-(Math.PI / 2 - ang))), amat, { rect: ar, vFrom: 0.3, vTo: 1 });
      plane(P, w, val, T(cx, ab + val / 2, 0.22 + depth), amat, { rect: ar, vFrom: 0, vTo: 0.3 });
      const sideCol = colorMat(rectMean(`${mod.id}.${el.awningCrop}`));
      for (const sx of [a, b]) {
        const tri = new THREE.Shape();
        tri.moveTo(0, 0); tri.lineTo(depth, -slopeH); tri.lineTo(depth, -slopeH - val); tri.lineTo(0, -0.05); tri.closePath();
        const tg = new THREE.ShapeGeometry(tri);
        const mat = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
        geo(P, tg, sideCol, mul(T(sx, fb, 0.22), mat), {});
        const tg2 = new THREE.ShapeGeometry(tri);
        geo(P, tg2, sideCol, mul(T(sx, fb, 0.22), new THREE.Matrix4().makeRotationY(-Math.PI / 2), new THREE.Matrix4().makeScale(1, 1, -1)), {});
      }
      // iron arms
      for (const sx of [a + 0.05, b - 0.05]) {
        const g = new THREE.BoxGeometry(0.025, 0.025, Math.hypot(depth, drop * 0.8));
        geo(P, g, IRON, mul(T(sx, fb - drop * 0.4 - 0.1, 0.22 + depth / 2), RX(Math.atan2(drop * 0.8, depth))));
      }
    }

    // corner wrap onto the cross-street side
    if (el.wrapSide) {
      const left = mod.cornerLeft;
      const sx = left ? 0 : modW;           // side face x in module-local coords
      const out = left ? -1 : 1;            // outward normal direction (x)
      const sideR = el.sideCrop ? crop(el.sideCrop) : subRect(frontR, 0, 0.45);
      const len = el.wrapSide;
      // glass on the side
      plane(P, len - 0.2, fb - 0.15, mul(T(sx + out * 0.03, (fb + 0.15) / 2, -len / 2), RY(out * Math.PI / 2)), glowShop[sideR.atlas], { rect: sideR, cast: false });
      // fascia on the side
      box(P, { w: 0.22, h: top - fb, d: len, x: sx + out * 0.11, y: (top + fb) / 2, z: -len / 2, mat: frame,
        faces: { [left ? 'nx' : 'px']: { mat: atlasMat[fasciaR.atlas], rect: subRect(fasciaR, left ? 0 : 0.6, left ? 0.4 : 1) } } });
      // corner post
      box(P, { w: 0.24, h: fb - 0.15, d: 0.24, x: sx + out * 0.02, y: (fb + 0.15) / 2, z: 0.02, mat: frame });
      box(P, { w: 0.12, h: fb - 0.15, d: 0.2, x: sx + out * 0.06, y: (fb + 0.15) / 2, z: -len + 0.1, mat: frame });
    }
  }

  // ---------------------------------------------------------------- stoop + door surround
  function buildStoop(P, el, lx, crop, addOpening) {
    const a = lx(el.x0), b = lx(el.x1);
    const da = lx(el.doorX0), db = lx(el.doorX1);
    const n = S.stoopSteps, rise = S.stoopRise, tread = S.stoopTread, landing = S.stoopLanding;
    const landY = S.sidewalkTop + n * rise;
    const D = landing + (n - 1) * tread;
    const doorTop = Y(el.doorTop), entTop = Y(el.entTop);
    const cheek = 0.32;

    addOpening(da, db, landY, doorTop);
    const dr = crop(el.doorCrop);
    recess(P, da, db, landY, doorTop, 0.3, { mat: glowLo[dr.atlas], rect: dr }, T_('stone'));

    // jambs, pilasters, entablature
    const stone = T_('stone'), trim = T_('trim');
    box(P, { w: da - a, h: doorTop - landY, d: 0.1, x: (a + da) / 2, y: (landY + doorTop) / 2, z: 0.05, mat: stone });
    box(P, { w: b - db, h: doorTop - landY, d: 0.1, x: (db + b) / 2, y: (landY + doorTop) / 2, z: 0.05, mat: stone });
    const pr = crop(el.pilasterCrop), pw = Math.min(0.5, (da - a) * 0.75);
    for (const [px_, flip] of [[a + pw / 2, false], [b - pw / 2, true]]) {
      box(P, { w: pw, h: doorTop - landY + 0.2, d: 0.24, x: px_, y: (landY + doorTop + 0.2) / 2, z: 0.12, mat: trim,
        faces: { pz: { mat: atlasMat[pr.atlas], rect: flip ? { ...pr, u0: pr.u1, u1: pr.u0 } : pr } } });
    }
    const er = crop(el.pedimentCrop);
    box(P, { w: b - a + 0.16, h: entTop - doorTop, d: 0.3, x: (a + b) / 2, y: (doorTop + entTop) / 2, z: 0.15, mat: trim,
      faces: { pz: { mat: atlasMat[er.atlas], rect: er } } });
    box(P, { w: b - a + 0.34, h: 0.14, d: 0.44, x: (a + b) / 2, y: entTop + 0.07, z: 0.2, mat: stone });

    // steps: stacked boxes, each full-height from the sidewalk (hidden overlap = no gaps)
    const sa = a + cheek, sb = b - cheek;
    for (let i = 0; i < n; i++) {
      const h = (i + 1) * rise, dd = D - i * tread;
      box(P, { w: sb - sa, h, d: dd, x: (sa + sb) / 2, y: S.sidewalkTop + h / 2, z: dd / 2, mat: stone, skip: ['nz', 'ny'] });
    }
    // cheek walls (side profile extruded across x)
    const prof = new THREE.Shape();
    const capH = 0.75;
    prof.moveTo(0, S.sidewalkTop);
    prof.lineTo(D + 0.2, S.sidewalkTop);
    prof.lineTo(D + 0.2, S.sidewalkTop + rise + capH + 0.25);
    prof.lineTo(D - 0.15, S.sidewalkTop + rise + capH);
    prof.lineTo(landing + 0.1, landY + capH);
    prof.lineTo(0, landY + capH);
    prof.closePath();
    for (const cx0 of [a, b - cheek]) {
      const g = new THREE.ExtrudeGeometry(prof, { depth: cheek, bevelEnabled: false });
      uvScale(g, 1 / tiles.stone.tile[0], 1 / tiles.stone.tile[1]);
      // shape x → world z, extrude z → world -x
      geo(P, g, tileMat.stone.mat, mul(T(cx0 + cheek, 0, 0), RY(-Math.PI / 2)));
      box(P, { w: cheek + 0.08, h: 0.12, d: 0.42, x: cx0 + cheek / 2, y: S.sidewalkTop + rise + capH + 0.31, z: D, mat: stone });
    }
  }

  // ---------------------------------------------------------------- cast-iron fence
  function buildFence(P, a, b, z) {
    const H = S.fenceH, top = S.sidewalkTop;
    const ironT = T_('iron');
    const parts = [];
    const add = (g, m) => parts.push([g, m]);
    // stone curb under the fence
    box(P, { w: b - a, h: 0.12, d: 0.26, x: (a + b) / 2, y: top + 0.06, z, mat: T_('stone') });
    // rails
    for (const ry of [top + 0.28, top + H - 0.12]) add(new THREE.BoxGeometry(b - a, 0.035, 0.035), T((a + b) / 2, ry, z));
    // pickets with spear tips
    for (let x = a + 0.1; x < b - 0.08; x += 0.13) {
      add(new THREE.BoxGeometry(0.025, H - 0.1, 0.025), T(x, top + 0.12 + (H - 0.1) / 2, z));
      add(new THREE.ConeGeometry(0.035, 0.1, 4), T(x, top + H + 0.07, z));
    }
    // posts + finials at both ends
    for (const x of [a + 0.09, b - 0.09]) {
      add(new THREE.BoxGeometry(0.17, H + 0.25, 0.17), T(x, top + (H + 0.25) / 2, z));
      add(new THREE.IcosahedronGeometry(0.1, 0), T(x, top + H + 0.36, z));
      // short return back to the building line
      add(new THREE.BoxGeometry(0.03, 0.035, z), T(x, top + H - 0.12, z / 2));
      add(new THREE.BoxGeometry(0.03, 0.035, z), T(x, top + 0.28, z / 2));
      for (let zz = 0.15; zz < z - 0.05; zz += 0.13) add(new THREE.BoxGeometry(0.022, H - 0.1, 0.022), T(x, top + 0.12 + (H - 0.1) / 2, zz));
    }
    for (const [g, m] of parts) { uvScale(g, 0.2, 1); geo(P, g, ironT.mat, m); }
  }

  // ---------------------------------------------------------------- fire escape
  function buildFireEscape(P, a, b, floors) {
    const ironT = T_('iron');
    const parts = [];
    const add = (g, m) => parts.push([g, m]);
    const deep = 0.95, railH = 1.0;
    for (let f = 2; f <= floors; f++) {
      const y = S.groundFloorTop + (f - 2) * S.floorHeight + 0.12;
      add(new THREE.BoxGeometry(b - a, 0.05, deep), T((a + b) / 2, y, deep / 2));
      for (const ry of [y + railH, y + railH / 2]) {
        add(new THREE.BoxGeometry(b - a, 0.035, 0.035), T((a + b) / 2, ry, deep));
        for (const ex of [a, b]) add(new THREE.BoxGeometry(0.035, 0.035, deep), T(ex, ry, deep / 2));
      }
      for (let x = a; x <= b + 0.001; x += 0.14) add(new THREE.BoxGeometry(0.02, railH, 0.02), T(x, y + railH / 2, deep));
      for (const ex of [a, b]) for (let zz = 0.12; zz < deep; zz += 0.14) add(new THREE.BoxGeometry(0.02, railH, 0.02), T(ex, y + railH / 2, zz));
      // brackets under the platform
      for (let x = a + 0.15; x < b; x += 1.3) {
        const L = Math.hypot(0.6, deep);
        add(new THREE.BoxGeometry(0.04, 0.04, L), mul(T(x, y - 0.3, deep / 2), RX(Math.atan2(0.6, deep))));
      }
      // stair up to the next platform (rises to the right, like the reference)
      if (f < floors) {
        const run = 2.1, sx0 = a + (b - a) * 0.38, sx1 = sx0 + run;
        const ang = Math.atan2(S.floorHeight, run), L = Math.hypot(run, S.floorHeight);
        for (const zz of [0.2, 0.75]) add(new THREE.BoxGeometry(L, 0.14, 0.03), mul(T((sx0 + sx1) / 2, y + S.floorHeight / 2, zz), RZ(ang)));
        const steps = 11;
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          add(new THREE.BoxGeometry(0.2, 0.02, 0.55), T(sx0 + run * t, y + S.floorHeight * t, 0.475));
        }
        add(new THREE.BoxGeometry(L, 0.03, 0.03), mul(T((sx0 + sx1) / 2, y + S.floorHeight / 2 + 0.9, 0.8), RZ(ang)));
      }
      // drop ladder below the lowest platform
      if (f === 2) {
        const lx_ = b - 0.45, len = 2.0;
        for (const dx of [-0.2, 0.2]) add(new THREE.BoxGeometry(0.03, len, 0.03), T(lx_ + dx, y - len / 2 + 0.6, deep - 0.08));
        for (let ry = y - len + 0.75; ry < y + 0.5; ry += 0.3) add(new THREE.BoxGeometry(0.4, 0.025, 0.025), T(lx_, ry, deep - 0.08));
      }
    }
    for (const [g, m] of parts) { uvScale(g, 0.3, 0.3); geo(P, g, ironT.mat, m); }
  }

  // ---------------------------------------------------------------- corner side walls
  function buildSideWall(Pc, rot, mod, wallTop, crop, side) {
    const P = mul(Pc, rot);
    const cfg = mod.sideWall || { depth: 18, windowBays: [0, 1, 2, 3, 4] };
    const depth = cfg.depth;
    // left: local x from -depth..0 → world z -depth..0 ; right: local x 0..depth → world z 0..-depth
    const x0 = side === 'left' ? -depth : 0, x1 = side === 'left' ? 0 : depth;
    const nearCorner = side === 'left' ? x1 : x0; // local x of the corner
    const away = side === 'left' ? -1 : 1;        // direction from the corner along the wall
    const shape = new THREE.Shape();
    shape.moveTo(x0, -0.3); shape.lineTo(x1, -0.3); shape.lineTo(x1, wallTop); shape.lineTo(x0, wallTop); shape.closePath();
    const wrap = (mod.elements.find((e) => e.wrapSide) || {}).wrapSide || 0;
    const winKeys = mod.upperCrops.map((k) => crop(k));
    const wins = [];
    for (let k = 0; k < 5; k++) {
      const c = nearCorner + away * (1.6 + k * 3.0);
      if (!cfg.windowBays.includes(k)) continue; // blank party-wall bay: room for a mural
      wins.push(c);
      for (let f = 2; f <= mod.floors; f++) {
        const y0 = S.groundFloorTop + (f - 2) * S.floorHeight + S.upperSill, y1 = y0 + S.upperWinH;
        const a = c - 0.5, b = c + 0.5;
        const hole = new THREE.Path(); hole.moveTo(a, y0); hole.lineTo(b, y0); hole.lineTo(b, y1); hole.lineTo(a, y1); hole.closePath();
        shape.holes.push(hole);
        const r = winKeys[(k + f) % winKeys.length];
        recess(P, a, b, y0, y1, 0.18, { mat: glowLo[r.atlas], rect: r });
        box(P, { w: 1.16, h: 0.09, d: 0.14, x: c, y: y0 - 0.045, z: 0.05, mat: T_('stone') });
      }
      // ground floor windows beyond the wrapped storefront
      if (Math.abs(c - nearCorner) > wrap + 0.8) {
        const y0 = 2.7, y1 = 5.1, a = c - 0.55, b = c + 0.55;
        const hole = new THREE.Path(); hole.moveTo(a, y0); hole.lineTo(b, y0); hole.lineTo(b, y1); hole.lineTo(a, y1); hole.closePath();
        shape.holes.push(hole);
        const r = winKeys[k % winKeys.length];
        recess(P, a, b, y0, y1, 0.2, { mat: glowLo[r.atlas], rect: r });
        box(P, { w: 1.3, h: 0.1, d: 0.16, x: c, y: y0 - 0.05, z: 0.06, mat: T_('stone') });
      }
    }
    const g = new THREE.ShapeGeometry(shape);
    // side walls face the cross street, so the façade art layer never lands on them
    const sid = `${mod.id}-side`;
    const m = wallMaterial({ brick: tiles.brick, stone: tiles.stone, baseTop: mod.baseTop || 0, tint: mod.tint.map((v) => v * 0.97) });
    const mesh = new THREE.Mesh(g, m);
    mesh.applyMatrix4(P);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = { moduleId: sid };
    group.add(mesh);
    // cornice on the side
    const cc = colorMat('#4d3f35');
    const topY = S.groundFloorTop + (mod.floors - 1) * S.floorHeight;
    box(P, { w: depth, h: 0.7, d: 0.55, x: (x0 + x1) / 2, y: topY + 0.45, z: 0.27, mat: cc });
  }

  // ---------------------------------------------------------------- ground: sidewalks, street, cross streets
  const Lx = S.leftCornerX, Rx = S.rightCornerX;
  const sd = S.sidewalkDepth, cw = S.crossStreetWidth;
  function sidewalkSlab(pts, arcs) {
    // pts in (x, z); extruded upward by curb height. arcs: indices where to round (handled by caller)
    const sh = new THREE.Shape();
    pts.forEach(([x, z], i) => (i ? sh.lineTo(x, -z) : sh.moveTo(x, -z)));
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: S.sidewalkTop, bevelEnabled: false, curveSegments: 4 });
    // groups: 0 caps (top/bottom), 1 sides (curb face)
    const capIdx = [], sideIdx = [];
    const posAttr = g.attributes.position, uv = g.attributes.uv, nrm = g.attributes.normal;
    // uv: caps are shape coords in meters; scale per material
    for (const grp of g.groups) for (let i = grp.start; i < grp.start + grp.count; i++) (grp.materialIndex === 0 ? capIdx : sideIdx).push(i);
    const split = (idx, tile) => {
      const p = new Float32Array(idx.length * 3), n = new Float32Array(idx.length * 3), u = new Float32Array(idx.length * 2);
      idx.forEach((vi, k) => {
        p.set([posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi)], k * 3);
        n.set([nrm.getX(vi), nrm.getY(vi), nrm.getZ(vi)], k * 3);
        u.set([uv.getX(vi) / tile[0], uv.getY(vi) / tile[1]], k * 2);
      });
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(p, 3));
      out.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(u, 2));
      return out;
    };
    const rot = RX(-Math.PI / 2);
    // side uv from WorldUVGenerator: (x or y, depth) — curb texture stretched along length
    geo(M4(), split(capIdx, tiles.concrete.tile), tileMat.concrete.mat, rot, { cast: false, receive: true });
    const sg = split(sideIdx, [tiles.curb.tile[0], S.sidewalkTop]);
    geo(M4(), sg, tileMat.curb.mat, rot, { cast: false, receive: true });
    g.dispose();
  }
  const arc = (cx, cz, r, a0, a1, segs = 5) => Array.from({ length: segs + 1 }, (_, i) => {
    const t = a0 + (a1 - a0) * (i / segs); return [cx + Math.cos(t) * r, cz + Math.sin(t) * r];
  });
  const far = -90, rr = 2.2;
  // our block's sidewalk, wrapping both corners into the cross streets
  sidewalkSlab([
    [Lx - sd, far], [Lx, far], [Lx, 0], [Rx, 0], [Rx, far], [Rx + sd, far],
    ...arc(Rx + sd - rr, sd - rr, rr, 0, Math.PI / 2),
    ...arc(Lx - sd + rr, sd - rr, rr, Math.PI / 2, Math.PI),
  ]);
  // far corners across each cross street
  const LfarX = Lx - sd - cw, RfarX = Rx + sd + cw;
  sidewalkSlab([[LfarX, far], [LfarX, sd - rr], ...arc(LfarX - rr, sd - rr, rr, 0, Math.PI / 2), [LfarX - 60, sd], [LfarX - 60, 0], [LfarX - sd, 0], [LfarX - sd, far]]);
  sidewalkSlab([[RfarX + sd, far], [RfarX + sd, 0], [RfarX + 60, 0], [RfarX + 60, sd], ...arc(RfarX + rr, sd - rr, rr, Math.PI / 2, Math.PI), [RfarX, far]]);
  // camera-side sidewalk (rarely in frame, closes the world)
  sidewalkSlab([[LfarX - 60, sd + S.streetWidth], [RfarX + 60, sd + S.streetWidth], [RfarX + 60, sd + S.streetWidth + 6], [LfarX - 60, sd + S.streetWidth + 6]]);

  // asphalt: subdivided so affine warping and vertex snap stay gentle
  {
    const w = (RfarX + 70) - (LfarX - 70), d = 140;
    const g = new THREE.PlaneGeometry(w, d, 48, 36);
    uvScale(g, w / tiles.asphalt.tile[0], d / tiles.asphalt.tile[1]);
    geo(M4(), g, tileMat.asphalt.mat, mul(T((RfarX + LfarX) / 2, 0, 30 - d / 2), RX(-Math.PI / 2)), { cast: false, receive: true });
  }
  // crosswalk stripes across each cross street, in front of the corners
  const stripe = colorMat('#cfc8b8');
  for (const [s0, s1] of [[Lx - sd - cw + 0.6, Lx - sd - 0.4], [Rx + sd + 0.6, Rx + sd + cw - 0.4]]) {
    for (let x = s0; x < s1; x += 1.1) geo(M4(), new THREE.PlaneGeometry(0.55, 2.6), stripe, mul(T(x + 0.27, 0.012, sd + 1.9), RX(-Math.PI / 2)), { cast: false });
  }

  // ---------------------------------------------------------------- background buildings down the cross streets
  const bgT = T_('bgFacade'), brickT = T_('brick');
  function bgBuilding(cx, cz, wx, wz, h, frontFaces) {
    const faces = {};
    for (const f of ['pz', 'nz', 'px', 'nx']) faces[f] = frontFaces.includes(f) ? bgT : brickT;
    box(M4(), { w: wx, h, d: wz, x: cx, y: h / 2, z: cz, mat: brickT, faces, skip: ['ny'] });
    // cornice band
    box(M4(), { w: wx + 0.3, h: 0.5, d: wz + 0.3, x: cx, y: h + 0.1, z: cz, mat: colorMat('#4a3c33'), skip: ['ny', 'py'] });
  }
  const rng = mulberry32(7);
  // left: behind A along the cross street (faces -x) and the far row (faces +x)
  for (let z = -18; z > far + 4;) { const d = 6 + rng() * 4; bgBuilding(Lx + 6, z - d / 2, 12, d, 13 + rng() * 6, ['nx']); z -= d; }
  for (let z = 0; z > far + 4;) { const d = 6 + rng() * 4; bgBuilding(LfarX - sd - 8, z - d / 2, 16, d, 12 + rng() * 7, z === 0 ? ['px', 'pz'] : ['px']); z -= d; }
  for (let z = -18; z > far + 4;) { const d = 6 + rng() * 4; bgBuilding(Rx - 6, z - d / 2, 12, d, 13 + rng() * 6, ['px']); z -= d; }
  for (let z = 0; z > far + 4;) { const d = 6 + rng() * 4; bgBuilding(RfarX + sd + 8, z - d / 2, 16, d, 12 + rng() * 7, z === 0 ? ['nx', 'pz'] : ['nx']); z -= d; }
  // fill behind the façade so no sky shows through gaps from oblique corner views
  box(M4(), { w: Rx - Lx - 1, h: 17, d: 17, x: (Lx + Rx) / 2, y: 8.5, z: -9.2, mat: DARK, skip: ['ny', 'pz'], cast: false });

  // ---------------------------------------------------------------- trees (cross streets only, like the reference)
  const bark = colorMat('#3b3029');
  function tree(x, z, s = 1) {
    geo(M4(), new THREE.CylinderGeometry(0.1 * s, 0.16 * s, 5.2 * s, 5), bark, T(x, S.sidewalkTop + 2.6 * s, z));
    cyl(x, z, S.sidewalkTop, 5.2 * s, 0.16 * s, 0.1 * s, 5, 'tree');
    // a few limbs, then many small leaf clumps so the canopy reads as foliage, not a gem
    for (const [ax, az, ay] of [[0.9, 0.2, 4.2], [-0.8, -0.3, 4.6], [0.2, 0.9, 5.0]]) {
      const a = V(x, ay * s, z), b = V(x + ax * 1.6 * s, (ay + 1.4) * s, z + az * 1.6 * s);
      const g = new THREE.CylinderGeometry(0.04 * s, 0.07 * s, a.distanceTo(b), 4);
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
      geo(M4(), g, bark, M4().compose(a.clone().add(b).multiplyScalar(0.5), q, V(1, 1, 1)));
    }
    const rnd = mulberry32(Math.round(x * 31 + z * 17));
    for (let i = 0; i < 6; i++) {
      const ang = rnd() * Math.PI * 2, rad = 0.3 + rnd() * 1.3, r = 1.0 + rnd() * 0.55;
      const g = new THREE.IcosahedronGeometry(r * s, 1);
      uvScale(g, 1.6, 1.6);
      geo(M4(), g, tileMat.leaves.mat, T(x + Math.cos(ang) * rad * s, (5.4 + rnd() * 2.6) * s, z + Math.sin(ang) * rad * s));
    }
  }
  [[Lx - sd + 0.7, -2.2], [Lx - sd + 0.7, -6], [Lx - sd + 0.7, -15], [Lx - sd + 0.7, -25], [Lx - sd + 0.7, -36],
   [LfarX - 0.8, -9], [LfarX - 0.8, -20], [LfarX - 0.8, -33],
   [Rx + sd - 0.7, -3], [Rx + sd - 0.7, -12], [Rx + sd - 0.7, -22], [Rx + sd - 0.7, -33],
   [RfarX + 0.8, -7], [RfarX + 0.8, -18], [RfarX + 0.8, -30]].forEach(([x, z], i) => tree(x, z, 0.78 + ((i * 37) % 10) / 50));

  // ---------------------------------------------------------------- props
  for (const p of block.PROPS) buildProp(p);

  function buildProp(p) {
    const top = S.sidewalkTop;
    if (p.type === 'hydrant') {
      const r = R('prop.' + p.crop), mat = atlasMat[r.atlas];
      const total = 0.85;
      const part = (g, y0, h, m) => { uvRect(g, r, y0 / total, (y0 + h) / total); geo(M4(), g, mat, mul(T(p.x, top, p.z), m)); };
      part(new THREE.CylinderGeometry(0.17, 0.19, 0.08, 8), 0, 0.08, T(0, 0.04, 0));
      part(new THREE.CylinderGeometry(0.125, 0.135, 0.5, 8), 0.08, 0.5, T(0, 0.33, 0));
      cyl(p.x, p.z, top + 0.08, 0.5, 0.135, 0.125, 8, 'hydrant');
      part(new THREE.CylinderGeometry(0.155, 0.155, 0.06, 8), 0.58, 0.06, T(0, 0.61, 0));
      part(new THREE.CylinderGeometry(0.05, 0.135, 0.15, 8), 0.64, 0.15, T(0, 0.715, 0));
      part(new THREE.CylinderGeometry(0.03, 0.03, 0.07, 5), 0.79, 0.06, T(0, 0.82, 0));
      part(new THREE.CylinderGeometry(0.055, 0.055, 0.36, 6), 0.45, 0.1, mul(T(0, 0.5, 0), RZ(Math.PI / 2)));
      part(new THREE.CylinderGeometry(0.065, 0.065, 0.16, 6), 0.42, 0.12, mul(T(0, 0.46, 0.13), RX(Math.PI / 2)));
    }
    else if (p.type === 'mailbox') {
      const r = R('prop.' + p.crop), mat = atlasMat[r.atlas];
      const blue = colorMat(rectMean('prop.' + p.crop).multiplyScalar(0.9));
      const k = p.scale || 1;
      const legH = 0.42 * k, bw = 0.52 * k, bh = 0.62 * k, bd = 0.56 * k;
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) geo(M4(), new THREE.BoxGeometry(0.045 * k, legH, 0.045 * k), blue, T(p.x + dx * (bw / 2 - 0.04), top + legH / 2, p.z + dz * (bd / 2 - 0.04)));
      box(M4(), { w: bw, h: bh, d: bd, x: p.x, y: top + legH + bh / 2, z: p.z, mat: blue, faces: { pz: { mat, rect: subRect(r, 0, 1, 0.22, 0.82) } } });
      const cap = new THREE.CylinderGeometry(bw / 2, bw / 2, bd, 7, 1, false, -Math.PI / 2, Math.PI);
      geo(M4(), cap, blue, mul(T(p.x, top + legH + bh, p.z), RX(Math.PI / 2), RY(Math.PI / 2)));
      plane(M4(), bw, bw / 2, T(p.x, top + legH + bh + bw / 4, p.z + bd / 2 + 0.005), mat, { rect: subRect(r, 0, 1, 0.82, 1) });
    }
    else if (p.type === 'signPole') {
      const r = R('prop.' + p.crop), mat = atlasMat[r.atlas];
      const poleCol = colorMat(p.dir < 0 ? '#26221f' : '#c9c3b7');
      geo(M4(), new THREE.CylinderGeometry(0.055, 0.06, 4.2, 7), poleCol, T(p.x, top + 2.1, p.z));
      geo(M4(), new THREE.CylinderGeometry(0.11, 0.15, 0.55, 7), poleCol, T(p.x, top + 0.27, p.z));
      cyl(p.x, p.z, top, 4.2, 0.06, 0.055, 7, 'sign pole'); cyl(p.x, p.z, top, 0.55, 0.15, 0.11, 7, 'sign pole base');
      geo(M4(), new THREE.CylinderGeometry(0.07, 0.07, 0.1, 7), poleCol, T(p.x, top + 4.25, p.z));
      box(M4(), { w: 0.9, h: 0.32, d: 0.025, x: p.x + p.dir * 0.05, y: p.signY, z: p.z + 0.08, mat: colorMat('#e9e4d8'), faces: { pz: { mat, rect: r }, nz: { mat, rect: { ...r, u0: r.u1, u1: r.u0 } } } });
    }
    else if (p.type === 'bike') buildBike(p.x, p.z, p.scale || 1);
    else if (p.type === 'icebox') buildIcebox(p);
    else if (p.type === 'cratedProp') {
      const r = R('prop.' + p.crop), mat = atlasMat[r.atlas];
      box(M4(), { w: p.w, h: p.h, d: p.d, x: p.x, y: top + p.h / 2, z: p.z, mat: colorMat(rectMean('prop.' + p.crop).multiplyScalar(0.8)), faces: { pz: { mat, rect: r } } });
    }
    else if (p.type === 'cellarPlate') {
      const r = R('prop.' + p.crop);
      plane(M4(), p.w, p.d, mul(T(p.x, top + 0.004, p.z), RX(-Math.PI / 2)), atlasMat[r.atlas], { rect: r, cast: false });
    }
    else if (p.type === 'wallLamp') {
      const shade = colorMat('#3d4440');
      geo(M4(), new THREE.BoxGeometry(0.04, 0.04, 0.5), shade, T(p.x, p.y + 0.25, 0.25));
      geo(M4(), new THREE.BoxGeometry(0.04, 0.3, 0.04), shade, T(p.x, p.y + 0.12, 0.02));
      const cone = new THREE.ConeGeometry(0.22, 0.18, 7, 1, true);
      geo(M4(), cone, colorMat('#3d4440', { side: THREE.DoubleSide }), T(p.x, p.y + 0.12, 0.5));
      geo(M4(), new THREE.IcosahedronGeometry(0.07, 0), colorMat('#ffe2a0', { basic: true }), T(p.x, p.y + 0.02, 0.5), { cast: false, receive: false });
    }
  }

  // Outdoor ice merchandiser, built to the front-view photo (icebox-front.png):
  // lower ICE chest, upper body with a gray inset door, ICE header box on top.
  // Proportions are measured off that photo in units of the body width.
  function buildIcebox(p) {
    const k = p.scale || 1, top = S.sidewalkTop;
    const W = 1.0 * k, D = 0.8 * k, H0 = 0.56 * k, H1 = 1.2 * k;      // lower top, upper top
    const Rl = R('prop.iceLower'), Ru = R('prop.iceUpper'), Rh = R('prop.iceHeader'), Rs = R('prop.iceSide');
    const white = colorMat(rectMean('prop.iceLower').multiplyScalar(1.08));
    const sideFace = (h0, h1) => ({ mat: atlasMat[Rs.atlas], rect: subRect(Rs, 0, 1, h0 / H1, h1 / H1) });
    const P = T(p.x, top, p.z);
    // lower chest
    box(P, { w: W, h: H0, d: D, y: H0 / 2, mat: white, skip: ['ny', 'py'],
      faces: { pz: { mat: atlasMat[Rl.atlas], rect: Rl }, px: sideFace(0, H0), nx: sideFace(0, H0) } });
    // upper body (a hair shallower, so the seam between the two boxes reads)
    box(P, { w: W, h: H1 - H0, d: D - 0.03 * k, y: (H0 + H1) / 2, z: -0.015 * k, mat: white, skip: ['ny'],
      faces: { pz: { mat: atlasMat[Ru.atlas], rect: Ru }, px: sideFace(H0, H1), nx: sideFace(H0, H1) } });
    // the gray door stands slightly proud of the body (door area of the same crop) + two hinges
    const dx0 = (152 - 48) / 492, dx1 = (453 - 48) / 492, dy0 = 1 - (526 - 238) / 308, dy1 = 1 - (242 - 238) / 308;
    const dw = (dx1 - dx0) * W, dh = (dy1 - dy0) * (H1 - H0);
    const dcx = -W / 2 + (dx0 + dx1) / 2 * W, dcy = H0 + (dy0 + dy1) / 2 * (H1 - H0);
    box(P, { w: dw, h: dh, d: 0.03 * k, x: dcx, y: dcy, z: D / 2 - 0.015 * k + 0.012 * k, mat: colorMat('#8d8c86'), skip: ['nz'],
      faces: { pz: { mat: atlasMat[Ru.atlas], rect: subRect(Ru, dx0, dx1, dy0, dy1) } } });
    for (const hy of [0.72, 0.28]) box(P, { w: 0.04 * k, h: 0.1 * k, d: 0.04 * k, x: dcx + dw / 2 + 0.02 * k, y: H0 + hy * (H1 - H0), z: D / 2, mat: colorMat('#77736b') });
    // ICE header box, sitting a little back and right of centre as in the photo
    const hw = 0.6 * W, hh = 0.24 * k, hd = 0.34 * k;
    box(P, { w: hw, h: hh, d: hd, x: 0.03 * W, y: H1 + hh / 2, z: D / 2 - hd / 2 - 0.12 * k, mat: white, skip: ['ny'],
      faces: { pz: { mat: atlasMat[Rh.atlas], rect: Rh } } });
    // rusty base rail
    box(P, { w: W + 0.02, h: 0.04, d: D + 0.02, y: 0.02, mat: colorMat('#5a3d2a'), skip: ['ny'] });
  }

  function buildBike(cx, cz, k = 1) {
    const frame = colorMat('#4b3f31'), tire = colorMat('#191716');
    const top = S.sidewalkTop, wr = 0.34;
    const P = mul(T(cx, top, cz), RX(-0.09), M4().makeScale(k, k, k)); // leaning slightly back against the fence
    for (const dx of [-0.56, 0.56]) {
      geo(P, new THREE.TorusGeometry(wr, 0.028, 4, 14), tire, T(dx, wr, 0));
      geo(P, new THREE.TorusGeometry(wr - 0.05, 0.008, 3, 14), frame, T(dx, wr, 0));
      geo(P, new THREE.CylinderGeometry(0.03, 0.03, 0.08, 6), frame, mul(T(dx, wr, 0), RX(Math.PI / 2)));
    }
    const tube = (a, b, r = 0.018) => {
      const va = V(...a), vb = V(...b), len = va.distanceTo(vb), mid = va.clone().add(vb).multiplyScalar(0.5);
      const g = new THREE.CylinderGeometry(r, r, len, 5);
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), vb.clone().sub(va).normalize());
      geo(P, g, frame, M4().compose(mid, q, V(1, 1, 1)));
    };
    const bb = [-0.02, wr - 0.02, 0], seat = [-0.18, 0.92, 0], head = [0.38, 0.88, 0], rear = [-0.56, wr, 0], frontH = [0.56, wr, 0];
    tube(bb, seat); tube(seat, head); tube(bb, head, 0.022); tube(bb, rear); tube(seat, rear); tube(head, frontH);
    tube(head, [0.33, 1.06, 0]); tube([0.33, 1.06, -0.24], [0.33, 1.06, 0.24]);
    geo(P, new THREE.BoxGeometry(0.24, 0.05, 0.1), tire, T(-0.2, 0.97, 0));
    geo(P, new THREE.CylinderGeometry(0.06, 0.06, 0.04, 8), frame, mul(T(bb[0], bb[1], 0.04), RX(Math.PI / 2)));
  }

  // ---------------------------------------------------------------- street lamps (1980s NYC cobra-heads) + light rigs
  const lights = { lamps: [], spill: [], neon: [] };
  const lampGrey = colorMat('#5d5c57');
  const lensMat = basic({ color: '#3b3a36' });
  // poles don't cast: their shadow would stripe the façade (and the art) from top to bottom
  const NOCAST = { cast: false, receive: true };
  function streetLamp(x, z, dirZ, shadow, basketDX = 0.75) {
    // pole at the curb, arm reaching over the street, head angled back toward the buildings
    const H = 7.6;
    geo(M4(), new THREE.CylinderGeometry(0.08, 0.13, H, 7), lampGrey, T(x, S.sidewalkTop + H / 2, z), NOCAST);
    geo(M4(), new THREE.CylinderGeometry(0.17, 0.2, 0.7, 7), lampGrey, T(x, S.sidewalkTop + 0.35, z), NOCAST);
    cyl(x, z, S.sidewalkTop, H, 0.13, 0.08, 7, 'lamp post'); cyl(x, z, S.sidewalkTop, 0.7, 0.2, 0.17, 7, 'lamp post base');
    const armL = 1.7;
    geo(M4(), new THREE.BoxGeometry(0.07, 0.07, armL), lampGrey, mul(T(x, S.sidewalkTop + H + 0.12, z + dirZ * armL / 2), RX(-dirZ * 0.12)), NOCAST);
    const hz = z + dirZ * (armL + 0.25), hy = S.sidewalkTop + H + 0.28;
    geo(M4(), new THREE.BoxGeometry(0.42, 0.16, 0.7), lampGrey, T(x, hy, hz), NOCAST);
    plane(M4(), 0.34, 0.55, mul(T(x, hy - 0.085, hz), RX(Math.PI / 2)), lensMat, { cast: false, receive: false });
    lights.lamps.push({ x, y: hy - 0.15, z: hz, tz: hz - dirZ * 2.6, shadow });
    // litter basket beside the pole, on whichever side is clear of a hydrant
    const clash = block.PROPS.some((q) => q.type === 'hydrant' && Math.abs(q.x - (x + basketDX)) < 1.2);
    litterBasket(x + (clash ? -basketDX : basketDX), z - 0.15);
  }

  // NYC wire-mesh litter basket (the green-black steel kind on every 1980s corner).
  // Not in the reference photos, so its mesh texture is generated; colour matches the iron railings.
  const meshTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d');
    g.strokeStyle = '#2c3a31'; g.lineWidth = 2.2;
    for (let i = -32; i <= 64; i += 8) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 32, 32); g.stroke();
      g.beginPath(); g.moveTo(i, 32); g.lineTo(i + 32, 0); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const meshMat = lambert({ map: meshTex, alphaTest: 0.5, side: THREE.DoubleSide, affine: 0.3 });
  const basketRim = colorMat('#25302a');
  const litter = [colorMat('#d9d2bf'), colorMat('#8a6a45'), colorMat('#b8432f'), colorMat('#3f5f7a')];
  function litterBasket(x, z) {
    const top = S.sidewalkTop, h = 0.82, rt = 0.3, rb = 0.25;
    const g = new THREE.CylinderGeometry(rt, rb, h, 12, 1, true);
    cyl(x, z, top + 0.03, h, rb, rt, 12, 'litter basket');
    uvScale(g, 5, 2.4);
    geo(M4(), g, meshMat, T(x, top + h / 2 + 0.03, z), { cast: false, receive: true });
    geo(M4(), new THREE.TorusGeometry(rt, 0.022, 4, 12), basketRim, mul(T(x, top + h + 0.03, z), RX(Math.PI / 2)));
    geo(M4(), new THREE.TorusGeometry(rt * 0.94, 0.015, 4, 12), basketRim, mul(T(x, top + h * 0.55, z), RX(Math.PI / 2)), { cast: false });
    geo(M4(), new THREE.CylinderGeometry(rb, rb, 0.04, 12), basketRim, T(x, top + 0.05, z));
    // a few crumpled papers and a bag poking over the rim
    const rnd = mulberry32(Math.round(x * 13));
    for (let i = 0; i < 6; i++) {
      const a = rnd() * Math.PI * 2, rr = rnd() * 0.17;
      geo(M4(), new THREE.IcosahedronGeometry(0.06 + rnd() * 0.06, 0), litter[i % litter.length],
        T(x + Math.cos(a) * rr, top + h - 0.12 + rnd() * 0.16, z + Math.sin(a) * rr), { cast: false });
    }
  }
  const curbLampZ = sd - 0.45;
  // between stoops/shops, ~21 m apart
  [[12.95, true], [35.6, true], [56.4, true]].forEach(([x, sh]) => streetLamp(x, curbLampZ, 1, sh));
  streetLamp(Lx - sd + 0.45, -12, 1, false);
  streetLamp(Rx + sd - 0.45, -12, 1, false, -0.75);
  // shop interiors spilling onto the sidewalk: fluorescent for bodega / dry goods, tungsten for bakery / candy
  const FLUO = '#BFF7EC', TUNG = '#FFAE52';
  for (const mod of block.MODULES) {
    const sf = mod.elements.find((e) => e.type === 'storefront'); if (!sf) continue;
    const cx = mod._x0 + ((sf.x0 + sf.x1) / 2 - mod.refX0) / px2m;
    const warm = mod.id === 'E' || mod.id === 'G';
    lights.spill.push({ x: cx, y: 2.3, z: 1.3, color: warm ? TUNG : FLUO });
  }
  // neon OPEN sign hanging in the bodega window
  const neonMat = basic({ color: '#5a2a22' });
  {
    const C = block.MODULES.find((m) => m.id === 'C');
    const nx = C._x0 + 1.7, ny = 3.55, nz = -0.08;
    const tubes = [[0, 0, 0.9, 0.05], [0, 0.32, 0.9, 0.05], [-0.425, 0.16, 0.05, 0.37], [0.425, 0.16, 0.05, 0.37], [-0.2, 0.16, 0.05, 0.22], [0.0, 0.16, 0.05, 0.22], [0.2, 0.16, 0.05, 0.22]];
    for (const [dx, dy, w, h] of tubes) geo(M4(), new THREE.BoxGeometry(w, h, 0.04), neonMat, T(nx + dx, ny + dy, nz), { cast: false, receive: false });
    lights.neon.push({ x: nx, y: ny + 0.15, z: 0.5 });
  }
  lights.lensMat = lensMat; lights.neonMat = neonMat;

  const drawCalls = batch.build(group);
  // dolly stops: the corner building and a slice of the cross street stay in frame, matching Mo's framing
  const minX = Lx + 3.15, maxX = Rx - 2.3;
  const topY = S.groundFloorTop + (Math.max(...block.MODULES.map((m) => m.floors)) - 1) * S.floorHeight + 0.75;
  return { group, drawCalls, curved, facade: { x0: Lx, x1: Rx, height: topY }, glow: { shop: glowShop, parlor: glowHi, upper: glowLo }, lights, bounds: { minX, maxX, startX: block.START_X ?? 9.5 } };
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
