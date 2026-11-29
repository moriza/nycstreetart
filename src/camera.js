// Fixed, frontal "shift-lens" camera.
//
// The optical axis stays exactly perpendicular to the façade (pitch/yaw/roll = 0)
// so verticals stay parallel. To frame the façade from hip height without tilting,
// the lens is shifted vertically (like an architectural tilt-shift / view camera):
// we offset the projection matrix instead of rotating the camera.
//
// Presets:
//   spec      — 0.9 m high, 50 mm, across the street (what the brief asks for)
//   reference — higher eye so the sidewalk reads as large as in the reference photos

import * as THREE from 'three';

export const CAMERA_PRESETS = {
  spec: {
    label: 'Spec · 0.9 m · 50 mm',
    height: 0.9,       // meters above the street
    distance: 22,      // meters from the façade plane (z = 0) — across the street
    focalMm: 50,       // full-frame equivalent focal length
    frameBottom: -0.4, // world height at the façade plane that sits on the bottom frame edge
  },
  reference: {
    label: 'Reference match · 3.2 m · 50 mm',
    height: 3.2,
    distance: 22,
    focalMm: 50,
    frameBottom: -0.9,
  },
};

const SENSOR_W = 36; // mm, full frame

export class ShiftCamera extends THREE.PerspectiveCamera {
  constructor(preset, aspect) {
    super(30, aspect, 0.3, 400);
    this.shiftY = 0;
    this.applyPreset(preset);
  }

  applyPreset(p) {
    this.preset = p;
    // horizontal FOV from the focal length on a 36 mm-wide sensor, measured for a 16:9 frame
    const hHalf = Math.atan(SENSOR_W / 2 / p.focalMm);
    const vHalf = Math.atan(Math.tan(hHalf) * 9 / 16);
    this.fov = THREE.MathUtils.radToDeg(vHalf * 2);
    const halfH = p.distance * Math.tan(vHalf);
    const centerY = p.frameBottom + halfH;
    this.shiftY = (centerY - p.height) / halfH;
    this.base = { y: p.height, z: p.distance, shift: this.shiftY };
    this.focusZ = 0;
    this.position.y = p.height;
    this.position.z = p.distance;
    this.rotation.set(0, 0, 0); // never rotates — dolly only
    this.updateProjectionMatrix();
  }

  updateProjectionMatrix() {
    super.updateProjectionMatrix();
    if (this.shiftY) {
      // y_ndc = P11*y/(-z) - P9  → P9 = shift moves the frame up without tilting
      this.projectionMatrix.elements[9] = this.shiftY;
      this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
    }
  }

  /**
   * Zoom = dolly straight in. t = 0 is the preset street view, t = 1 is a view centred on
   * `target` (world point) from `dist` metres away. Still no rotation: only y, z and lens shift change.
   */
  setZoom(t, target, dist) {
    const k = t * t * (3 - 2 * t); // ease in-out
    const zy = target ? target.y : this.base.y, zz = target ? target.z + dist : this.base.z;
    this.position.y = THREE.MathUtils.lerp(this.base.y, zy, k);
    this.position.z = THREE.MathUtils.lerp(this.base.z, zz, k);
    this.shiftY = THREE.MathUtils.lerp(this.base.shift, 0, k);
    this.focusZ = THREE.MathUtils.lerp(0, target ? target.z : 0, k);
    this.updateProjectionMatrix();
  }

  /** Half the visible width (m) at the surface being looked at, for drag-to-pan. */
  get facadeHalfWidth() {
    const vHalf = THREE.MathUtils.degToRad(this.fov / 2);
    return (this.position.z - (this.focusZ || 0)) * Math.tan(vHalf) * this.aspect;
  }
}
