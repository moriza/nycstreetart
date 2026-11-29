// PS1-style materials.
//
// All materials are stock MeshLambertMaterial / MeshBasicMaterial (so Three's
// lights, shadow maps and fog keep working) patched with onBeforeCompile:
//   • vertex snapping: clip → NDC → snap XY to a low-res grid → back to clip
//   • affine texture mapping: uv interpolated in screen space, mixed in by uAffine
// The façade walls add one more thing: the user's art is blended into the brick
// colour BEFORE lighting, so sun, shadows, fog and dithering all act on it.

import * as THREE from 'three';

export const PS1 = {
  // shared uniforms (mutated by main.js every frame)
  uniforms: {
    uSnapRes: { value: new THREE.Vector2(213, 120) }, // grid cells per NDC unit (= res/2/jitter)
    uJitterOn: { value: 1 },
    uAffineGlobal: { value: 0.15 },
  },
  settings: {
    jitter: 1.0,        // 1 = snap to the internal pixel grid; 2 = half as many grid steps (wobblier)
    affineBase: 0.12,   // resting affine amount
    affineMotion: 0.35, // extra affine while the camera dollies
  },
};

// ---- façade-wide art layer (see art.js) -------------------------------------
// Any material made with { artReceiver: true } blends this layer into its colour
// before lighting, on faces that look at the street and sit in the façade layer.
export const FACADE_ART = {
  uniforms: {
    uFArt: { value: null },
    uFParams: { value: null },
    uFOrigin: { value: new THREE.Vector2(0, 0) },
    uFSize: { value: new THREE.Vector2(1, 1) },
    uFOn: { value: 1 },
  },
  zMin: -0.35, zMax: 0.42,   // façade layer depth (m): wall at 0, sign bands and frames up to ~0.3
};

const FACADE_GLSL = `
uniform sampler2D uFArt;
uniform sampler2D uFParams;
uniform vec2 uFOrigin;
uniform vec2 uFSize;
uniform float uFOn;
varying vec3 vFWorld;
varying vec3 vFNormal;
// base = surface colour after its texture; meanC = that surface's average colour;
// followScale = how strongly paint picks up this surface's relief
vec3 facadeArt(vec3 base, vec3 meanC, float followScale, out float artA) {
  artA = 0.0;
  if (uFOn < 0.5 || vFNormal.z < 0.7 || vFWorld.z < ${FACADE_ART.zMin.toFixed(2)} || vFWorld.z > ${FACADE_ART.zMax.toFixed(2)}) return base;
  vec2 uv = (vFWorld.xy - uFOrigin) / uFSize;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return base;
  vec4 art = texture2D(uFArt, uv);
  if (art.a < 0.004) return base;
  vec4 prm = texture2D(uFParams, uv);
  float follow = prm.r * followScale, grime = prm.g;
  float meanL = dot(meanC, vec3(0.2126, 0.7152, 0.0722));
  float baseL = dot(base, vec3(0.2126, 0.7152, 0.0722));
  float rel = clamp(baseL / max(meanL, 0.001), 0.3, 1.9);
  vec3 paint = art.rgb * mix(1.0, rel, follow);
  vec3 stain = clamp(base / max(meanC, vec3(0.02)), 0.0, 1.6);
  paint = mix(paint, paint * stain, grime);
  artA = art.a;
  return mix(base, paint, art.a);
}`;

const FACADE_VERT_DECL = `
varying vec3 vFWorld;
varying vec3 vFNormal;`;
const FACADE_VERT_MAIN = `
vFWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vFNormal = normalize(mat3(modelMatrix) * objectNormal);`;

function patchCommon(shader, affineScale) {
  Object.assign(shader.uniforms, PS1.uniforms);
  shader.uniforms.uAffineScale = { value: affineScale };

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
uniform vec2 uSnapRes;
uniform float uJitterOn;
#ifdef USE_MAP
varying vec3 vAffineUv;
#endif`)
    .replace('#include <project_vertex>', `#include <project_vertex>
if (uJitterOn > 0.5 && gl_Position.w > 0.05) {
  vec4 ps = gl_Position;
  ps.xy /= ps.w;
  ps.xy = floor(ps.xy * uSnapRes + 0.5) / uSnapRes;
  ps.xy *= ps.w;
  gl_Position = ps;
}
#ifdef USE_MAP
vAffineUv = vec3(vMapUv * gl_Position.w, gl_Position.w);
#endif`);

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform float uAffineGlobal;
uniform float uAffineScale;
#ifdef USE_MAP
varying vec3 vAffineUv;
#endif`)
    .replace('#include <map_fragment>', `
#ifdef USE_MAP
  float psAff = clamp(uAffineGlobal * uAffineScale, 0.0, 1.0);
  vec2 psUv = mix(vMapUv, vAffineUv.xy / vAffineUv.z, psAff);
  vec4 sampledDiffuseColor = texture2D(map, psUv);
  diffuseColor *= sampledDiffuseColor;
#endif`);
}

/** Patch any Lambert/Basic material in place. */
export function ps1ify(material, { affine = 1.0, key = '', artReceiver = false, artMean = null, artFollow = 0.5 } = {}) {
  if (!artReceiver) {
    material.onBeforeCompile = (shader) => patchCommon(shader, affine);
    material.customProgramCacheKey = () => 'ps1|' + affine + '|' + key;
    return material;
  }
  const mean = { value: artMean ? artMean.clone() : (material.color ? material.color.clone() : new THREE.Color(0.4, 0.4, 0.4)) };
  material.userData.artReceiver = true;
  material.userData.artMean = mean;
  material.onBeforeCompile = (shader) => {
    patchCommon(shader, affine);
    Object.assign(shader.uniforms, FACADE_ART.uniforms);
    shader.uniforms.uFMean = mean;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + FACADE_VERT_DECL)
      .replace('#include <project_vertex>', '#include <project_vertex>' + FACADE_VERT_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>' + FACADE_GLSL + '\nuniform vec3 uFMean;\nfloat psArtA = 0.0;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  diffuseColor.rgb = facadeArt(diffuseColor.rgb, uFMean, ${artFollow.toFixed(2)}, psArtA);
  totalEmissiveRadiance *= 1.0 - psArtA;`);
  };
  material.customProgramCacheKey = () => 'ps1r|' + affine + '|' + key + '|' + artFollow;
  return material;
}

export function lambert(opts = {}, ps = {}) {
  const { affine, artReceiver, artMean, artFollow, ...rest } = opts;
  const m = new THREE.MeshLambertMaterial({ ...rest });
  return ps1ify(m, { affine: affine ?? 1.0, artReceiver, artMean, artFollow, ...ps });
}

export function basic(opts = {}, ps = {}) {
  const { affine, ...rest } = opts;
  const m = new THREE.MeshBasicMaterial({ ...rest });
  return ps1ify(m, { affine: affine ?? 1.0, ...ps });
}

/**
 * Façade wall material: brick above, worn stone base below `baseTop`,
 * plus the art layer.
 *
 * Art blending (all before lighting):
 *   rel   = wall luminance / mean wall luminance     (mortar > 1, brick faces < 1)
 *   paint = art.rgb * mix(1, rel, follow)            (paint picks up the brick relief)
 *   paint = mix(paint, paint * wall/mean, grime)     (soot and stains bleed through)
 *   final = mix(wall, paint, art.a)
 * `follow` and `grime` come per-pixel from the params canvas, so a paste-up poster
 * and a painted mural can sit side by side on one wall.
 */
export function wallMaterial({ brick, stone, baseTop, tint = [1, 1, 1] }) {
  const m = new THREE.MeshLambertMaterial({ map: brick.texture, color: new THREE.Color(...tint) });
  m.side = THREE.FrontSide;
  m.shadowSide = THREE.DoubleSide;
  // vMapUv = uv / tile  (uv is in meters for wall geometry)
  brick.texture.repeat.set(1, 1);
  const uniforms = {
    uStoneMap: { value: stone.texture },
    uBrickTile: { value: new THREE.Vector2(...brick.tile) },
    uStoneTile: { value: new THREE.Vector2(...stone.tile) },
    uBaseTop: { value: baseTop },
    uWallMean: { value: brick.mean.clone() },
    uStoneMean: { value: stone.mean.clone() },
  };
  m.userData.wallUniforms = uniforms;

  m.onBeforeCompile = (shader) => {
    patchCommon(shader, 0.0);
    Object.assign(shader.uniforms, uniforms, FACADE_ART.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vWallUv;` + FACADE_VERT_DECL)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vWallUv = uv;`)
      .replace('#include <project_vertex>', '#include <project_vertex>' + FACADE_VERT_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uStoneMap;
uniform vec2 uBrickTile;
uniform vec2 uStoneTile;
uniform float uBaseTop;
uniform vec3 uWallMean;
uniform vec3 uStoneMean;
varying vec2 vWallUv;` + FACADE_GLSL)
      .replace(/#ifdef USE_MAP\s*float psAff[\s\S]*?#endif/, `
  vec4 brickC = texture2D(map, vWallUv / uBrickTile);
  vec4 stoneC = texture2D(uStoneMap, vWallUv / uStoneTile);
  float stoneL = dot(stoneC.rgb, vec3(0.2126, 0.7152, 0.0722));
  // ragged edge where the painted stone base meets the brick
  float isBase = step(vWallUv.y, uBaseTop + (stoneL - 0.35) * 0.35);
  vec4 wallC = mix(brickC, stoneC, isBase);
  vec3 meanC = mix(uWallMean, uStoneMean, isBase);
  diffuseColor *= wallC;

  float wallArtA;
  diffuseColor.rgb = facadeArt(diffuseColor.rgb, meanC, 1.0, wallArtA);`);
  };
  m.customProgramCacheKey = () => 'ps1-wall2';
  return m;
}

/** Final pass: linear → sRGB, quantize to N levels with 4×4 Bayer, at the internal resolution. */
export function makeDitherPass() {
  return new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      uLevels: { value: 32 },
      uDither: { value: 1.0 },
      uToneMap: { value: 0 },   // 0 = none (day), 1 = Reinhard (night spec)
      uExposure: { value: 1.0 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tScene; uniform float uLevels; uniform float uDither; uniform float uToneMap; uniform float uExposure;
      varying vec2 vUv;
      float bayer4(vec2 p){
        int x = int(mod(p.x, 4.0)); int y = int(mod(p.y, 4.0));
        int i = y * 4 + x;
        float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
        return (m[i] + 0.5) / 16.0;
      }
      vec3 toSRGB(vec3 c){
        c = clamp(c, 0.0, 1.0);
        return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c));
      }
      void main(){
        vec3 lin = texture2D(tScene, vUv).rgb * uExposure;
        lin = mix(lin, lin / (1.0 + lin), uToneMap);   // Reinhard
        vec3 c = toSRGB(lin);
        float t = 0.5 + (bayer4(gl_FragCoord.xy) - 0.5) * uDither;
        float L = uLevels - 1.0;
        c = floor(c * L + t) / L;
        gl_FragColor = vec4(c, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  });
}
