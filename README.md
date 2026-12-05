# Lower East Side Wall: a PS1-style NYC street you can put art on

A Three.js reconstruction of a 1980s Lower East Side block, rebuilt from the reference photos in `assets/reference/`. It renders the way an original PlayStation would. Visitors upload art, click a brick wall, and the piece takes on the brick, the soot, the late-afternoon sun and the fire-escape shadows.

## Run it

**Easiest:** double-click `dist/nyc-street-art.html`. It's one self-contained file with Three.js, the code and the reference image inside, so it works offline with no server.

**For editing the source:** double-click `Open NYC Street.command`. It starts a small local web server (`python3 -m http.server 8642`) and opens `http://localhost:8642/`. Close the Terminal window to stop it.
A server is needed because browsers won't let a page read pixels from an image opened straight off disk, and the texture atlas is cut from the reference image at load time.

After changing anything in `src/`, rebuild the single file:

```
npm i esbuild@0.24.0   # once
node tools/build-single.mjs
```

### Controls

| Key | What it does |
|---|---|
| Scroll / swipe / drag the street | Walk the block (the camera only slides, never rotates) |
| `A`/`D` or `←`/`→` | Walk the block with keys |
| `N` or the **Night** button | Fade between late-afternoon day and PS1 urban night |
| `Shift` | Faster |
| `R` | Back to the start position |
| `V` | Camera preset: **Spec** (0.9 m high, 50 mm) ↔ **Reference match** (3.2 m high) |
| `P` or the resolution button | Internal resolution: 852×480 (default) → 1280×720 → 640×360 → 426×240 (pure PS1) → 320×240 |
| `X` or **Textures** | Textures on/off: off shows the bare geometry in flat-shaded clay |
| `J` / `G` | Vertex jitter on/off · output dither 35% → 100% → off |
| `T` | Show the generated texture atlases |
| `C` | Show every crop rectangle drawn on the reference |
| `H` | Hide the panel |
| Art | **Add art** opens the panel and the art library · click a building front to place · drag art to move · `Option`+scroll or `[` `]` to resize · `Del` to remove · drop an image file straight onto the wall |
| `Z`, **Zoom**, or double-click | Zoom in on a spot · scroll for closer/further · drag to pan · `Esc` to zoom out |

## The art library

Artists' work lives in `art source/`, one folder per artist:

```
art source/
  Some Artist/
    artist.json              optional: {"name": "Some Artist", "url": "https://…", "note": "permission on file 2026-12-01", "kind": "sticker"}
    big-throwup@3.5m.png     graffiti (the default kind)
    stickers/eye.png         a folder named stickers / posters / wheatpaste / graffiti sets the kind
    posters/show@1.2m.png    "@1.2m" or "@30cm" in a file name sets its default size on the wall
```

- **Kinds:** graffiti, wheatpaste and sticker. The indexer decides from the folder name first, then words in the file name (`sticker`, `slap`, `poster`, `paste`, `flyer`, `tag`, `throwup`, `mural`…), then the artist's `"kind"` in `artist.json`, then graffiti.
- **Files:** PNG with a transparent background works best. JPG, WebP and GIF also work. The app shows art at up to 512 px, so resize anything over about 1024 px; the indexer prints a note for big files.
- **Indexing:** `python3 tools/build_art_library.py` scans the folders and writes `art-library.json`. The launcher runs it every time it opens, and `node tools/build-single.mjs` runs it and embeds every piece in the one-file build. No extra Python packages are needed.
- **Credit:** a piece placed from the library shows "by *artist*" in the panel and is saved by reference (`libKey`), not as pixels, so it stays tied to the artist's file.
- **Permission:** get each artist's OK before the site is public, and note it in their `artist.json`.
- `art source/Example Crew/` holds original test pieces made for the prototype. Delete it once real artists are in.

## How the art blends in

There are two ways art goes on the street, depending on its kind.

**Graffiti and wheatpaste** go on one shared art layer that covers the whole block front: two canvases at 40 texels per metre, laid out in metres along the block (`src/art.js`).

- **colour canvas**: the art, with alpha
- **params canvas**: per pixel, how much the paint follows the surface relief (R) and how much soot bleeds through (G)

Every surface in the **façade layer** blends that layer into its colour **before lighting** (`FACADE_ART` and `facadeArt()` in `src/ps1-materials.js`):

```
rel   = surface luminance / that surface's mean     // mortar > 1, brick faces < 1
paint = art × mix(1, rel, follow)                    // paint picks up the brick or panel relief
paint = mix(paint, paint × surface/mean, grime)      // stains and soot show through
final = mix(surface, paint, art.alpha)
```

The façade layer is every face that looks at the street and sits within about 35 cm behind or 42 cm in front of the wall (`FACADE_ART.zMin` / `zMax`). That covers the **brick and stone**, window **sills and lintels**, the **shop sign bands**, **shop frames and pilasters**, the **solid panels under the shop windows** (set per shop with `kickTop` in the module file), and the **stoop door surrounds**. It leaves out the **shop glass**, apartment windows, doors, awnings, fences, fire escapes and props. A material opts in with `artReceiver: true`. Because the blend happens before lighting, sun, shadows, street lamps, fog and the dither all treat the art as part of the building.

**Stickers** are too small for a 40 px/m layer (a 10 cm sticker would be 4 texels), so each one is its own lit card a few millimetres proud of the surface. It sticks to whatever street-facing surface you click: a wall, shop glass, the ice box, the mailbox, the gumball machine, a sign band. On round surfaces (lamp posts, sign poles, litter baskets, the hydrant, tree trunks, drainpipes) a sticker bends around the surface, following its flat low-poly sides a few millimetres proud; one that would wrap more than about 90% of the way round is scaled down evenly. Round surfaces are registered with `cyl(...)` in `src/scene.js`, so any new round prop needs one line to take curved stickers. Cards take the same sun, shadows and lamp light, get a white die-cut border, and use a 128 px texture so they stay sharp when zoomed but still look PS1.

Styles in `ART_STYLES`: **Graffiti / painted**, **Wheatpaste poster** (thin paper margin), **Sticker**, and **Ghost sign** (faded). Uploads can use any of them.

Placed art is saved in the visitor's browser (`localStorage`), so it stays on that machine only. For a shared wall that everyone sees, the saved list (`id, libKey or src, x, y, z, w, style, opacity`) needs to go to a server or database instead. That's the next step if this goes public.

## Zoom

Click **Zoom** and then a spot, or double-click the scene. The camera slides straight in toward that point, still facing the street square-on with no rotation, and stops about 3 m away. Scroll to move closer (to 0.8 m) or further, drag to pan sideways and up or down, and press `Esc` or **Zoom out** to go back. Zoomed in, the camera can reach a little past the normal scroll stops, so the mailbox and the corner signs can be centred. Zoom is the way to place stickers on props and shop windows; at street distance a real-size sticker is about 5 pixels wide.

Prop textures that are likely zoom targets (ice box, mailbox, gumball machine, news rack) are cut at higher resolution than the rest of the scene.

## Phones, tablets and tall windows

On touch devices, and in any window taller than it is wide (narrower than 7:5), the street fills the whole screen instead of sitting in a 16:9 letterbox: the render keeps its pixel height and its width follows the screen's shape. The scroll stops adapt so the two ends of the block frame the same way on any screen shape. Phones and tablets start at the lighter 360-pixel-high setting.

- **Touch:** drag to walk the block · double-tap to zoom in on a spot (double-tap again to come back) · pinch to zoom in, closer or out · tap a piece to select it, drag to move it, pinch it to resize · tap to place a piece.
- **Panel:** a bottom sheet on phones in portrait, a slim side panel on phones held sideways. While you place or select a piece it slides down to a strip with its title; tap the strip to open it again.
- **Toolbar:** Night, Zoom and Add art. The Textures and resolution buttons are build-time tools and are hidden on touch devices.
- **Desktop trackpad:** a pinch (which browsers send as ctrl+scroll) zooms instead of walking the block.

## Night mode

Night follows the late-1990s PS1 pre-rendered urban night spec: slate-indigo ambient (`#1B2332` fog, `#151C28` sky, `0x2A374C` hemisphere), sodium street lamps (`#FFA647`) with crisp 512 px shadow maps, cool fluorescent spill from the bodega and dry-goods store (`#BFF7EC`), tungsten from the bakery, candy store and apartment windows (`#FFAE52`), a red neon OPEN sign (`#FF4E2A`), and Reinhard tone mapping at exposure 0.95. Values marked *(filled)* in `src/lighting.js` were missing from the spec as received and are best guesses in the same palette.

The spec's roughness/metalness rule is met by construction: every surface is a Lambert material, which has no shine at all. Art is lit by the lamps and shop spill exactly like the brick around it.

## Where to put the reference image

- Originals: `references/Block1Street1/` in this folder (the five façade photos plus the stitched panorama)
- Working copy the app reads: `assets/reference/block1-street1-ref.jpg`, a 50% JPEG of `Block1Street1Stiched.png`

To swap in a new stitched image, replace the working copy and update `REFERENCE` in `src/modules/block1-street1.js` (`width`/`height` of the **original**, `pxPerMeter`, and `baseY`, the image row where the façade meets the sidewalk).

## How to configure crop rectangles

All crops live in `src/modules/block1-street1.js`, written in **original-image pixels** so you can read them off the reference in any image editor:

```js
door: { rect: px(1825, 255, 1995, 585), size: [64, 128] },
//            x0    y0    x1    y1        texture px
```

`px()` turns them into normalized 0–1 rectangles, which is what the atlas builder actually uses, so the working copy can be any resolution. Press **C** in the app to see every rectangle drawn and labelled on the reference.

- `TILES`: repeating materials (brick, stone, trim, concrete, asphalt, curb, iron, leaves, background façade). Each has a `tile` size in metres. `contrast` < 1 calms blotchy crops. `procedural: 'foliage'` keeps only the crop's leaf colours, for crops that can't tile.
- `PROP_CROPS`: hydrants, mailbox, signs, AC unit, gumball machine, news rack, cellar plates.
- `MODULES[n].crops`: each building's own storefront, fascia, awning, windows, door, pilaster and pediment.
- `EXTRA_REFS`: extra photos for props that aren't in the street panorama (the ice chest comes from `assets/reference/icebox.png`). A prop crop with `ref: 'icebox'` is cut from that photo instead of the street.

## How texture atlases are generated

`src/texture-atlas.js`, at load time:

1. Each rectangle is drawn from the reference into a canvas of its target size. The browser averages pixels on the way down, which keeps grime and loses fine detail, like PS1 VRAM did.
2. Tiles get an offset-and-blend pass so their edges wrap without seams.
3. Every texture is quantized to 32 levels per channel with a light (40%) 4×4 Bayer ordered dither.
4. Tiles become their own repeating textures. Everything else is shelf-packed into a few **512×256** atlases (5 for this block) and addressed by UV rectangles.
5. All textures use `NearestFilter`, no mipmaps, no anisotropy, sRGB.

`assets/textures/` holds a PNG export of the generated atlases and tiles plus `rects.json`, for inspection. The app rebuilds them from the reference every time, so editing those PNGs does nothing. Edit the crops instead.

## How to add another building module

1. Put the new reference image in `assets/reference/`. If it's a separate photo, add it as another reference, give the module `ref: '<id>'` and load it in `main.js` next to block 1.
2. Copy a module object in `MODULES` and set:
   - `refX0`/`refX1`: where the building starts and ends in its reference (px)
   - `x0` (optional): where it sits on the block in metres. If you leave it out, `refX0 / pxPerMeter` is used. Modules must touch end to end; the console warns about gaps.
   - `floors`, `tint`, `baseTop` (height of the painted stone base)
   - `crops`: this module's own rectangles
   - `elements`: `storefront`, `window`, `basement`, `stoop`, `fence`, `fireEscape`, `ac`, all positioned in that reference's px
   - `upperWindows`: x ranges repeated on every floor above the ground floor
3. Shared dimensions (floor height, sidewalk depth, curb, stoop rise and tread, fence line) come from `STREET`, so every module lines up on the same sidewalk and brick scale.

The street, sidewalk and cross streets are built from `STREET.leftCornerX` and `rightCornerX`. Move those if the block gets longer.

## How to adjust the camera's distance and height

`src/camera.js`, `CAMERA_PRESETS`:

```js
spec: { height: 0.9, distance: 22, focalMm: 50, frameBottom: -0.4 }
```

- `height`: eye height above the street (m)
- `distance`: from the façade plane (m)
- `focalMm`: full-frame-equivalent lens; horizontal field of view is measured on a 36 mm sensor across a 16:9 frame
- `frameBottom`: the height on the façade that sits at the bottom edge of the frame

The camera never tilts. To frame the façade from hip height it uses a **shift lens**: the projection matrix is offset vertically, like an architectural view camera, so verticals stay parallel and the optical axis stays perpendicular to the wall. Dolly limits come from the block bounds in `scene.js`.

**About the 0.9 m spec:** at 0.9 m and 50 mm from across the street, the sidewalk is only about 5 pixels tall at 240p. The reference photos show it much larger, so they can't have been taken from that height. **Spec** follows the brief; **Reference match** (3.2 m) follows the photos. Press `V` to compare.

## How to tune pixel resolution, dithering, fog and vertex jitter

| What | Where |
|---|---|
| Internal resolutions | `RENDER.resolutions` in `src/main.js` |
| Output colour levels / dither strength | `RENDER.colorLevels` (48 now; 32 = strict PS1 15-bit), `RENDER.dither` (0.35 now; 1 = full Bayer) |
| Jitter grid | `RENDER.jitterGrid` (640×360: caps the vertex wobble at any render size; set 426×240 for full PS1 wobble) |
| Texture levels / dither | `ATLAS_SETTINGS.levels`, `.dither` in `src/texture-atlas.js` |
| Fog | `RENDER.fog` (`color`, `near`, `far`) |
| Day and night lighting | `LIGHTING.day` / `LIGHTING.night` in `src/lighting.js` (colours, intensities, fog, tone mapping, window glow, lamps, shop spill, neon) |
| Street lamp positions | `streetLamp(...)` calls near the end of `src/scene.js` |
| Vertex jitter | `PS1.settings.jitter` in `src/ps1-materials.js`. 1 snaps to the 426×240 pixel grid; 2 snaps to half as many steps (wobblier) |
| Affine texture warp | `PS1.settings.affineBase` (at rest), `.affineMotion` (extra while dollying); per material via the `affine` option |

## Files

```
index.html, styles.css         page + panel
src/main.js                    render pipeline (low-res target → dither pass), UI, keys
src/scene.js                   modules, storefronts, stoops, fences, fire escapes, street, props
src/camera.js                  shift-lens camera + presets
src/controls.js                dolly-only controls (keys, wheel, drag)
src/lighting.js                day ↔ night presets and fade
src/ps1-materials.js           vertex snap, affine UVs, wall + art shader, dither pass
src/texture-atlas.js           crop → quantize → dither → pack
src/art.js                     façade art layer, sticker cards, styles, library loading, persistence
src/modules/block1-street1.js  this block: reference, crops, modules, props
vendor/                        Three.js r169 (bundled so nothing loads from the internet)
tools/build-single.mjs         makes dist/nyc-street-art.html (embeds the art library)
tools/build_art_library.py     indexes art source/ into art-library.json
art source/                    one folder per artist (the art library)
tests/screenshots.mjs          Playwright smoke test + screenshots
```
