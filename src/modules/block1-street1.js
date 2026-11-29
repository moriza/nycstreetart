// Block 1, Street 1 — Lower East Side block reconstructed from the stitched reference.
//
// Every number with a "px" comment is measured in the ORIGINAL stitched image
// (6771 × 1024). The helpers below turn those into:
//   • normalized crop rects  (0..1 of the image, what texture-atlas.js reads)
//   • world meters           (what scene.js builds with)
// so you can read coordinates straight off the reference in any image editor.
//
// To retune a crop: press C in the running scene to see every crop drawn on the
// reference, then edit the px numbers here and reload.

export const REFERENCE = {
  id: 'block1',
  // 50% working copy of Block1Street1Stiched.png (the single-file build swaps in an embedded copy)
  src: globalThis.__NYC_REF_SRC__ || 'assets/reference/block1-street1-ref.jpg',
  width: 6771,   // logical px (original stitched size) — crops are normalized against this
  height: 1024,
  pxPerMeter: 100, // ~100 px per meter on the façade plane (a stoop door ≈ 1.5 m ≈ 150 px)
  baseY: 800,      // image y where façade meets the sidewalk
};

// ---- coordinate helpers -------------------------------------------------
const W = REFERENCE.width, H = REFERENCE.height;
/** crop rect from image px → normalized {u0,v0,u1,v1} (v measured from image top) */
export const px = (x0, y0, x1, y1) => ({ u0: x0 / W, v0: y0 / H, u1: x1 / W, v1: y1 / H });
/** image x px → block meters */
export const X = (p) => p / REFERENCE.pxPerMeter;
/** image y px → height above the street in meters (sidewalk top = 0.15 m) */
export const Y = (p) => 0.15 + (REFERENCE.baseY - p) / REFERENCE.pxPerMeter;

// ---- extra reference photos (props that aren't in the street panorama) -----------
export const EXTRA_REFS = {
  icebox: { src: globalThis.__NYC_ASSETS__?.icebox || 'assets/reference/icebox.png', width: 194, height: 259 },           // 3/4 view: sides
  iceboxFront: { src: globalThis.__NYC_ASSETS__?.iceboxFront || 'assets/reference/icebox-front.jpg', width: 848, height: 894 }, // front view
};
const pxI = (x0, y0, x1, y1) => ({ u0: x0 / 194, v0: y0 / 259, u1: x1 / 194, v1: y1 / 259 });
const pxF = (x0, y0, x1, y1) => ({ u0: x0 / 848, v0: y0 / 894, u1: x1 / 848, v1: y1 / 894 });

// ---- shared street dimensions (all modules snap to these) -------------------
export const STREET = {
  sidewalkTop: 0.15,     // curb height
  sidewalkDepth: 4.5,    // façade (z=0) to curb face
  curbWidth: 0.25,
  streetWidth: 14,       // across to the camera's side
  groundFloorTop: 6.0,   // parlor/storefront level top; upper floors start here
  floorHeight: 3.1,
  upperSill: 0.2,        // window sill above each upper floor line
  upperWinH: 1.9,
  stoopRise: 0.27, stoopSteps: 7, stoopTread: 0.28, stoopLanding: 0.55,
  fenceZ: 2.2, fenceH: 1.2,
  // cross streets at each end of the block
  leftCornerX: X(185), rightCornerX: X(6400),
  crossStreetWidth: 10,
};

// ---- block-wide tiling textures (repeat across many surfaces) -------------
// size: texture px; tile: meters one repeat covers
export const TILES = {
  brick:    { rect: px(1205, 20, 1345, 160),  size: [64, 64],  tile: [1.4, 1.4] },
  stone:    { rect: px(1150, 590, 1215, 790), size: [32, 64],  tile: [0.8, 1.7], contrast: 0.5 }, // peeling stoop cheek wall
  trim:     { rect: px(940, 600, 985, 790),   size: [16, 64],  tile: [0.45, 1.9], contrast: 0.7 },
  concrete: { rect: px(3600, 812, 4200, 895), size: [64, 32],  tile: [3.0, 1.5] },
  asphalt:  { rect: px(3000, 940, 3600, 1015),size: [64, 32],  tile: [6.0, 3.0] },
  curb:     { rect: px(3000, 897, 3600, 928), size: [64, 8],   tile: [3.0, 0.25] },
  iron:     { rect: px(507, 640, 537, 800),   size: [8, 32],   tile: [0.3, 1.6] },
  leaves:   { rect: px(0, 0, 160, 250),       size: [32, 32],  tile: [2.5, 2.5], procedural: 'foliage' }, // colours from the corner tree
  // background façades down the cross streets: one bay = brick + upper window
  bgFacade: { rect: px(3180, 0, 3500, 200),   size: [64, 40],  tile: [3.2, 3.1] },
};

// ---- block-level props (crops + placement) -----------------------------------
export const PROP_CROPS = {
  hydrantBlack: { rect: px(1928, 685, 1985, 895), size: [32, 64] },
  hydrantRed:   { rect: px(5752, 700, 5808, 885), size: [32, 64] },
  mailbox:      { rect: px(6395, 628, 6510, 855), size: [64, 128] },
  oneWayLeft:   { rect: px(140, 368, 230, 416),   size: [64, 32] },
  gumball:      { rect: px(5300, 620, 5380, 800), size: [64, 128] },
  newsrack:     { rect: px(5160, 665, 5285, 800), size: [128, 128] },
  acUnit:       { rect: px(1105, 130, 1180, 185), size: [32, 32] },
  cellarPlate:  { rect: px(1700, 835, 1835, 862), size: [64, 16] },
  // outdoor ice merchandiser: fronts from icebox-front.jpg (848×894), sides from icebox.png (194×259)
  iceLower:     { ref: 'iceboxFront', rect: pxF(48, 553, 538, 828), size: [256, 144] }, // sharper: it's a zoom target
  iceUpper:     { ref: 'iceboxFront', rect: pxF(48, 238, 540, 546), size: [256, 160] },
  iceHeader:    { ref: 'iceboxFront', rect: pxF(160, 113, 453, 226), size: [128, 48] },
  iceSide:      { ref: 'icebox', rect: pxI(122, 82, 172, 214), size: [48, 128] },
};

export const PROPS = [
  { type: 'signPole', x: X(190), z: 3.85, crop: 'oneWayLeft', signY: Y(392), dir: -1 },
  { type: 'hydrant', x: X(1952), z: 3.75, crop: 'hydrantBlack' },
  { type: 'hydrant', x: X(5780), z: 3.7, crop: 'hydrantRed' },
  // scale 1 = real USPS collection box (~1.3 m); the reference draws props ~1.5–2× real
  { type: 'mailbox', x: X(6450) + 0.1, z: 2.9, crop: 'mailbox', scale: 1.4 },
  // same black pole + ONE WAY ← as the left end (a one-way street's signs all point the same way)
  { type: 'signPole', x: X(6560) + 0.4, z: 3.85, crop: 'oneWayLeft', signY: Y(392), dir: -1 },
  { type: 'bike', x: X(4745), z: STREET.fenceZ + 0.3, scale: 1.2 },
  { type: 'cratedProp', x: X(5340), z: 0.35, w: 0.8, h: 1.8, d: 0.4, crop: 'gumball' },
  { type: 'cratedProp', x: X(5222), z: 0.4, w: 1.25, h: 1.35, d: 0.5, crop: 'newsrack' },
  { type: 'cellarPlate', x: X(1767), z: 3.2, w: 1.35, d: 0.45, crop: 'cellarPlate' },
  { type: 'cellarPlate', x: X(3040), z: 3.2, w: 1.45, d: 0.45, crop: 'cellarPlate' },
  { type: 'cellarPlate', x: X(4410), z: 3.2, w: 1.45, d: 0.45, crop: 'cellarPlate' },
  // in front of the bodega's left window (ice chests sat outside bodegas and delis)
  { type: 'icebox', x: X(2230), z: 0.82, scale: 1.44 },
  { type: 'wallLamp', x: X(5150), y: Y(255) },
  { type: 'wallLamp', x: X(6200), y: Y(290) },
];

// ---- façade modules ----------------------------------------------------------
// Each module is one building. refX0/refX1 are where it starts/ends in the
// reference (px). Element coordinates are reference px; scene.js converts them
// relative to the module so you can slide a module to a new x0 without
// re-measuring. `crops` is the module's own crop set (unique per module).
//
// Storefront kickTop: height (m) of the solid panels under the shop windows (paintable; glass above isn't).
// Element types: storefront, window, basement, stoop, fence, fireEscape, ac
// upperWindows: x ranges (px) repeated on every floor above the ground floor.

const parlorWin = (x0, x1, crop, extra = {}) => ({ type: 'window', x0, x1, y0: 545, y1: 300, crop, sill: true, lintel: true, ...extra });

export const MODULES = [
  {
    id: 'A', name: 'Corner bay shop + stoop', refX0: 185, refX1: 1215, floors: 5, tint: [1.0, 1.0, 1.0],
    baseTop: Y(560), cornerLeft: true, sideWall: { depth: 18, windowBays: [0, 1, 2, 3, 4] }, // drop bays here to leave blank brick
    crops: {
      front:    { rect: px(200, 330, 500, 790),  size: [128, 192] },
      fascia:   { rect: px(185, 255, 500, 330),  size: [128, 32] },
      win1:     { rect: px(585, 308, 690, 555),  size: [64, 128] },
      win2:     { rect: px(770, 308, 878, 555),  size: [64, 128] },
      bsmt:     { rect: px(590, 680, 690, 795),  size: [32, 32] },
      door:     { rect: px(980, 340, 1130, 635), size: [64, 128] },
      pilaster: { rect: px(922, 345, 978, 600),  size: [16, 64] },
      pediment: { rect: px(920, 262, 1205, 340), size: [128, 32] },
      up1:      { rect: px(340, 0, 430, 190),    size: [32, 64] },
      up2:      { rect: px(835, 0, 935, 190),    size: [32, 64] },
    },
    elements: [
      { type: 'storefront', x0: 185, x1: 500, top: 255, fasciaBottom: 330, frontCrop: 'front', fasciaCrop: 'fascia', wrapSide: 2.6, frameColor: '#8d988a', kickTop: 1.45 },
      parlorWin(585, 690, 'win1'), parlorWin(770, 878, 'win2'),
      { type: 'basement', x0: 590, x1: 690, crop: 'bsmt' }, { type: 'basement', x0: 775, x1: 875, crop: 'bsmt' },
      { type: 'fence', x0: 505, x1: 935 },
      { type: 'stoop', x0: 935, x1: 1205, doorX0: 980, doorX1: 1130, doorTop: 340, entTop: 262, doorCrop: 'door', pilasterCrop: 'pilaster', pedimentCrop: 'pediment' },
      { type: 'fireEscape', x0: 505, x1: 1035 },
      { type: 'ac', x0: 1105, x1: 1180, floor: 2 },
    ],
    upperWindows: [[340, 430], [585, 690], [835, 935], [1090, 1195]], upperCrops: ['up1', 'up2'],
  },
  {
    id: 'B', name: 'Stoop house', refX0: 1215, refX1: 2075, floors: 5, tint: [0.96, 0.95, 0.95],
    baseTop: Y(560),
    crops: {
      win1:     { rect: px(1355, 300, 1480, 540), size: [64, 128] },
      win2:     { rect: px(1600, 300, 1715, 540), size: [64, 128] },
      bsmt:     { rect: px(1360, 680, 1475, 795), size: [32, 32] },
      door:     { rect: px(1825, 255, 1995, 585), size: [64, 128] },
      pilaster: { rect: px(1745, 195, 1800, 585), size: [16, 64] },
      pediment: { rect: px(1740, 160, 2070, 258), size: [128, 32] },
      up1:      { rect: px(1605, 0, 1710, 190),   size: [32, 64] },
      up2:      { rect: px(1840, 0, 1960, 190),   size: [32, 64] },
    },
    elements: [
      parlorWin(1355, 1480, 'win1'), parlorWin(1600, 1715, 'win2'),
      { type: 'basement', x0: 1360, x1: 1475, crop: 'bsmt' }, { type: 'basement', x0: 1605, x1: 1715, crop: 'bsmt' },
      { type: 'fence', x0: 1225, x1: 1740 },
      { type: 'stoop', x0: 1745, x1: 2065, doorX0: 1825, doorX1: 1995, doorTop: 255, entTop: 160, doorCrop: 'door', pilasterCrop: 'pilaster', pedimentCrop: 'pediment' },
    ],
    upperWindows: [[1355, 1460], [1605, 1710], [1840, 1960]], upperCrops: ['up1', 'up2'],
  },
  {
    id: 'C', name: 'Bodega', refX0: 2075, refX1: 2870, floors: 5, tint: [1.02, 0.98, 0.96],
    baseTop: 0,
    crops: {
      front:  { rect: px(2085, 348, 2850, 775), size: [256, 128] },
      fascia: { rect: px(2080, 268, 2850, 348), size: [256, 32] },
      up1:    { rect: px(2700, 0, 2800, 190),   size: [32, 64] },
      up2:    { rect: px(2115, 0, 2210, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'storefront', x0: 2080, x1: 2850, top: 268, fasciaBottom: 348, frontCrop: 'front', fasciaCrop: 'fascia', frameColor: '#9c9a92', kickTop: 1.25 },
      { type: 'fireEscape', x0: 2090, x1: 2560 },
      { type: 'ac', x0: 2560, x1: 2630, floor: 2 },
    ],
    upperWindows: [[2115, 2210], [2315, 2405], [2535, 2635], [2700, 2800]], upperCrops: ['up1', 'up2'],
    pipeAtEnd: true,
  },
  {
    id: 'D', name: 'Stoop house (pediment medallion)', refX0: 2870, refX1: 3565, floors: 5, tint: [0.97, 0.97, 1.0],
    baseTop: Y(560),
    crops: {
      win1:     { rect: px(3200, 300, 3310, 540), size: [64, 128] },
      win2:     { rect: px(3375, 300, 3485, 540), size: [64, 128] },
      bsmt:     { rect: px(3205, 670, 3310, 795), size: [32, 32] },
      door:     { rect: px(2970, 255, 3115, 595), size: [64, 128] },
      pilaster: { rect: px(2900, 195, 2945, 590), size: [16, 64] },
      pediment: { rect: px(2890, 165, 3175, 258), size: [128, 32] },
      up1:      { rect: px(3185, 0, 3295, 190),   size: [32, 64] },
      up2:      { rect: px(2945, 0, 3050, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'stoop', x0: 2885, x1: 3170, doorX0: 2970, doorX1: 3115, doorTop: 255, entTop: 165, doorCrop: 'door', pilasterCrop: 'pilaster', pedimentCrop: 'pediment' },
      parlorWin(3200, 3310, 'win1'), parlorWin(3375, 3485, 'win2'),
      { type: 'basement', x0: 3205, x1: 3310, crop: 'bsmt' }, { type: 'basement', x0: 3380, x1: 3490, crop: 'bsmt' },
      { type: 'fence', x0: 3180, x1: 3560 },
      { type: 'ac', x0: 3400, x1: 3470, floor: 2 },
    ],
    upperWindows: [[2945, 3050], [3185, 3295], [3385, 3490]], upperCrops: ['up1', 'up2'],
  },
  {
    id: 'E', name: 'Bakery', refX0: 3565, refX1: 4235, floors: 5, tint: [1.0, 0.97, 0.94],
    baseTop: 0,
    crops: {
      front:  { rect: px(3570, 445, 4215, 790), size: [256, 128] },
      fascia: { rect: px(3565, 275, 4220, 345), size: [256, 32] },
      awning: { rect: px(3580, 345, 4220, 445), size: [128, 32] },
      up1:    { rect: px(3605, 0, 3705, 190),   size: [32, 64] },
      up2:    { rect: px(4050, 0, 4160, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'storefront', x0: 3565, x1: 4220, top: 275, fasciaBottom: 345, frontTop: 445, frontCrop: 'front', fasciaCrop: 'fascia', awningCrop: 'awning', awningBottom: 445, frameColor: '#d6caa6', kickTop: 1.3 },
      { type: 'fireEscape', x0: 3540, x1: 4045 },
    ],
    upperWindows: [[3605, 3705], [3825, 3925], [4050, 4160]], upperCrops: ['up1', 'up2'],
    pipeAtEnd: true,
  },
  {
    id: 'F', name: 'Stoop house (barred parlor)', refX0: 4235, refX1: 4900, floors: 5, tint: [0.98, 0.96, 0.97],
    baseTop: Y(560),
    crops: {
      win1:     { rect: px(4565, 300, 4680, 540), size: [64, 128] },
      win2:     { rect: px(4745, 300, 4855, 540), size: [64, 128] },
      door:     { rect: px(4340, 255, 4485, 595), size: [64, 128] },
      pilaster: { rect: px(4262, 195, 4305, 590), size: [16, 64] },
      pediment: { rect: px(4255, 165, 4545, 258), size: [128, 32] },
      bsmt:     { rect: px(3205, 670, 3310, 795), size: [32, 32] },
      up1:      { rect: px(4310, 0, 4420, 190),   size: [32, 64] },
      up2:      { rect: px(4755, 0, 4860, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'stoop', x0: 4255, x1: 4545, doorX0: 4340, doorX1: 4485, doorTop: 255, entTop: 165, doorCrop: 'door', pilasterCrop: 'pilaster', pedimentCrop: 'pediment' },
      parlorWin(4565, 4680, 'win1'), parlorWin(4745, 4855, 'win2'),
      { type: 'basement', x0: 4580, x1: 4680, crop: 'bsmt' }, { type: 'basement', x0: 4755, x1: 4855, crop: 'bsmt' },
      { type: 'fence', x0: 4550, x1: 4895 },
      { type: 'ac', x0: 4560, x1: 4640, floor: 2 },
    ],
    upperWindows: [[4310, 4420], [4555, 4665], [4755, 4860]], upperCrops: ['up1', 'up2'],
  },
  {
    id: 'G', name: 'Candy · Soda · Coffee', refX0: 4900, refX1: 5595, floors: 5, tint: [1.0, 0.98, 0.97],
    baseTop: Y(640),
    crops: {
      front:  { rect: px(4905, 455, 5455, 790), size: [256, 128] },
      fascia: { rect: px(4910, 285, 5450, 362), size: [256, 32] },
      awning: { rect: px(4935, 370, 5465, 455), size: [128, 32] },
      shopWin:{ rect: px(5470, 370, 5590, 630), size: [64, 128] },
      up1:    { rect: px(4975, 0, 5075, 190),   size: [32, 64] },
      up2:    { rect: px(5420, 0, 5530, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'storefront', x0: 4905, x1: 5455, top: 285, fasciaBottom: 362, frontTop: 455, frontCrop: 'front', fasciaCrop: 'fascia', awningCrop: 'awning', awningBottom: 455, frameColor: '#2f5444', kickTop: 1.4 },
      { type: 'window', x0: 5470, x1: 5590, y0: 630, y1: 370, crop: 'shopWin', sill: true, lintel: true },
      { type: 'fireEscape', x0: 4905, x1: 5415 },
    ],
    upperWindows: [[4975, 5075], [5200, 5300], [5420, 5530]], upperCrops: ['up1', 'up2'],
  },
  {
    id: 'H', name: 'Teal corner dry-goods', refX0: 5595, refX1: 6400, floors: 5, tint: [0.99, 0.97, 0.96],
    baseTop: Y(645), cornerRight: true, sideWall: { depth: 18, windowBays: [0, 1, 2, 3, 4] }, // drop bays here to leave blank brick
    crops: {
      front:  { rect: px(5890, 390, 6400, 780), size: [256, 192] },
      fascia: { rect: px(5890, 262, 6400, 390), size: [256, 64] },
      side:   { rect: px(6400, 290, 6530, 780), size: [64, 128] },
      shopWin:{ rect: px(5700, 370, 5825, 630), size: [64, 128] },
      vent:   { rect: px(5700, 720, 5755, 785), size: [16, 16] },
      up1:    { rect: px(5800, 0, 5905, 190),   size: [32, 64] },
      up2:    { rect: px(6200, 0, 6300, 190),   size: [32, 64] },
    },
    elements: [
      { type: 'window', x0: 5700, x1: 5825, y0: 630, y1: 370, crop: 'shopWin', sill: true, lintel: true },
      { type: 'basement', x0: 5700, x1: 5755, crop: 'vent', y0: 785, y1: 720 },
      { type: 'storefront', x0: 5890, x1: 6400, top: 262, fasciaBottom: 390, frontCrop: 'front', fasciaCrop: 'fascia', sideCrop: 'side', wrapSide: 3.2, frameColor: '#7da59e', kickTop: 1.55 },
      { type: 'ac', x0: 5995, x1: 6080, floor: 2 },
    ],
    upperWindows: [[5600, 5700], [5800, 5905], [5995, 6100], [6200, 6300]], upperCrops: ['up1', 'up2'],
  },
];
