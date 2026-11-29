// Day ↔ night lighting.
//
// NIGHT follows the "Late-1990s PS1 pre-rendered urban night / dusk" spec:
//   ambient / sky shadow base   #1B2332  deep slate-indigo
//   exterior key (street lamps) #FFA647  high-pressure sodium, ~2100 K
//   interior spill              #BFF7EC  cool phosphor fluorescent
//   accents                     #FF4E2A  neon, #FFAE52 tungsten
//   background #151C28, hemisphere sky 0x2A374C
//   Reinhard tone mapping, exposure 0.95, crisp low-res shadow maps
// Values marked (filled) were not in the part of the spec received and are best guesses
// in the same palette — change them here.
//
// "Roughness 0.82–0.96 / metalness ≤ 0.15" is met by construction: every surface is
// MeshLambertMaterial, which has no specular term at all — pure chalky diffuse.

import * as THREE from 'three';

export const LIGHTING = {
  day: {
    background: '#d6c2a0',
    fog: { color: '#c9b08e', near: 45, far: 175 },
    hemi: { sky: '#ffeedd', ground: '#6b5040', intensity: 2.05 },
    sun: { color: '#ffe0b8', intensity: 2.3 },
    toneMap: 0, exposure: 1.0,
    glow: { shop: ['#ffffff', 0.42], parlor: ['#ffffff', 0.42], upper: ['#ffffff', 0.14] },
    lamps: 0, spill: 0, neon: 0,
  },
  night: {
    background: '#151C28',
    fog: { color: '#1B2332', near: 20, far: 105 },                   // fog near/far (filled)
    hemi: { sky: '#2A374C', ground: '#0D0B0C', intensity: 0.95 },     // ground colour + intensity (filled)
    sun: { color: '#7d90b8', intensity: 0.22 },                      // faint cool moonlight (filled)
    toneMap: 1, exposure: 0.95,
    glow: {
      shop: ['#BFF7EC', 1.55],    // fluorescent storefront interiors
      parlor: ['#FFAE52', 0.95],  // tungsten parlor-floor lamps
      upper: ['#FFAE52', 0.38],   // dimmer upstairs apartments
    },
    lamps: { color: '#FFA647', intensity: 175 },  // sodium cobra-heads (intensity filled)
    spill: { intensity: 24 },                      // shop light pooling on the sidewalk (filled)
    neon: { color: '#FF4E2A', intensity: 6 },
  },
  fadeSeconds: 1.2,
};

/**
 * Creates every light up front (adding/removing lights later forces shader recompiles),
 * then blends day ↔ night by changing colours and intensities only.
 */
export function createLighting({ scene, hemi, sun, post, built }) {
  const spots = [], spills = [], neons = [];
  for (const l of built.lights.lamps) {
    const s = new THREE.SpotLight(LIGHTING.night.lamps.color, 0, 30, 1.1, 0.3, 1.6);
    s.position.set(l.x, l.y, l.z);
    s.target.position.set(l.x, 0, l.tz);
    s.castShadow = l.shadow;
    if (l.shadow) {
      s.shadow.mapSize.set(512, 512);      // modest, crisp — 1998 scanline look
      s.shadow.bias = -0.0008; s.shadow.normalBias = 0.04;
      s.shadow.camera.near = 0.5; s.shadow.camera.far = 28;
    }
    scene.add(s, s.target);
    spots.push(s);
  }
  for (const p of built.lights.spill) {
    const l = new THREE.PointLight(p.color, 0, 8.5, 1.4);
    l.position.set(p.x, p.y, p.z);
    l.userData.color = p.color;
    scene.add(l); spills.push(l);
  }
  for (const n of built.lights.neon) {
    const l = new THREE.PointLight(LIGHTING.night.neon.color, 0, 5, 1.6);
    l.position.set(n.x, n.y, n.z);
    scene.add(l); neons.push(l);
  }

  const day = LIGHTING.day, night = LIGHTING.night;
  const c = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
  const lensOff = new THREE.Color('#3b3a36'), lensOn = new THREE.Color('#ffd08a');
  const neonOff = new THREE.Color('#5a2a22'), neonOn = new THREE.Color('#ff6a45');

  let t = 0, target = 0;
  function apply(v) {
    t = v;
    scene.background.copy(c(day.background, night.background, t));
    scene.fog.color.copy(c(day.fog.color, night.fog.color, t));
    scene.fog.near = THREE.MathUtils.lerp(day.fog.near, night.fog.near, t);
    scene.fog.far = THREE.MathUtils.lerp(day.fog.far, night.fog.far, t);
    hemi.color.copy(c(day.hemi.sky, night.hemi.sky, t));
    hemi.groundColor.copy(c(day.hemi.ground, night.hemi.ground, t));
    hemi.intensity = THREE.MathUtils.lerp(day.hemi.intensity, night.hemi.intensity, t);
    sun.color.copy(c(day.sun.color, night.sun.color, t));
    sun.intensity = THREE.MathUtils.lerp(day.sun.intensity, night.sun.intensity, t);
    // lamps and spill come up late in the fade, like lights switching on at dusk
    const on = THREE.MathUtils.smoothstep(t, 0.35, 0.9);
    spots.forEach((s) => { s.intensity = night.lamps.intensity * on; });
    spills.forEach((l) => { l.intensity = night.spill.intensity * on; });
    neons.forEach((l) => { l.intensity = night.neon.intensity * on; });
    for (const key of ['shop', 'parlor', 'upper']) {
      const [dc, dk] = day.glow[key], [nc, nk] = night.glow[key];
      const k = THREE.MathUtils.lerp(dk, nk, on);
      const col = c(dc, nc, on).multiplyScalar(k);
      built.glow[key].forEach((m) => m.emissive.copy(col));
    }
    built.lights.lensMat.color.copy(lensOff).lerp(lensOn, on);
    built.lights.neonMat.color.copy(neonOff).lerp(neonOn, on);
    post.uniforms.uToneMap.value = THREE.MathUtils.lerp(day.toneMap, night.toneMap, t);
    post.uniforms.uExposure.value = THREE.MathUtils.lerp(day.exposure, night.exposure, t);
  }
  apply(0);

  return {
    get isNight() { return target === 1; },
    set(night, instant = false) { target = night ? 1 : 0; if (instant) apply(target); },
    toggle() { this.set(target === 0); return target === 1; },
    update(dt) {
      if (t === target) return;
      const step = dt / LIGHTING.fadeSeconds;
      apply(target > t ? Math.min(target, t + step) : Math.max(target, t - step));
    },
  };
}
