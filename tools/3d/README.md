# Villa Bramasole - web model pipeline

Regenerates everything in `public/models/bramasole/` from the Blender source.

```
tools/3d/build_all.sh
```

Requirements: macOS with `/Applications/Blender.app` (tested 5.0.1; `BLENDER=` to override), `python3`, `node`/`npm`.
The script creates `tools/3d/.venv` (shapely, pymupdf, opencv, numpy) and `tools/3d/node_modules`
(gltf-transform, meshoptimizer, gltf-validator) on first run; both are git-ignored and can be deleted.
Source folder defaults to the iCloud `Bramasole_3D_v2` folder; override with `BRAMASOLE_SRC=/path/to/Bramasole_3D_v2`.
The source is only read (the .blend is copied to a temp dir).

## Outputs (`public/models/bramasole/`)

| File | What |
|---|---|
| `bramasole.glb` | House + near site, meshopt-compressed, ~0.8 MB, ~74k triangles. Y-up, metres. |
| `bramasole_site.glb` | Optional far site: terrain outside the near box, 5 neighbours, mountain backdrop with orthophoto (extent +-25 km, needs camera far >= 60 000). ~0.6 MB. Same coordinate frame, load it next to the house. |
| `rooms.json` | Room mapping (see below). |
| `floorplan_{UG,EG,OG}.svg` | Clean top-down plans for phones. `id` of each `<path>` = room id; groups `rooms`, `partition-walls`, `outer-walls`, `labels`. viewBox in model metres, **svg y = glTF z** (= -plan Y), so a point (x, z) of rooms.json is drawn at (x, z). |

### glTF scene graph

```
Level_UG   walls, interior walls, slab, pool, openings, Room_UG_*        (13 rooms)
Level_EG   walls, interior walls, slab, glass box, openings, Room_EG_*   (10 rooms)
Level_OG   walls, interior walls, slab, balcony, openings, Room_OG_*     (9 rooms)
Roof       roofs, gutters, downpipes, rafters, chimney, OG gables above ceiling, OG ceiling slab  -> hide to "peel"
Site       cropped terrain, hardscape, planting
```
Hide levels above the one you want to show; hiding `Roof` + `Level_OG` shows the EG from above (the EG ceiling
slab belongs to Level_OG, the UG ceiling = EG floor slab belongs to Level_EG).

`Room_<LEVEL>_<slug>` meshes are 2 cm thick floor prisms at floor level +1..+3 cm, material `Room_Floor`
(translucent blue, alpha 0.35 - replace/clone it per room for highlighting, or set `visible=false` by default).
Each has glTF `extras`: `{level, slug, displayName, areaM2, centroid:[x,y,z], floorY}`
(three.js: `node.userData`).

Materials are flat colours (no textures in the house file). Glass/water use `alphaMode: BLEND`.
Compression is `EXT_meshopt_compression` + `KHR_mesh_quantization`: drei `useGLTF` and three's `GLTFLoader` +
`MeshoptDecoder` handle it with no external decoder files (works offline in Tauri). Draco was avoided because its
decoder is normally fetched from a CDN.

### rooms.json

```jsonc
{ "id": "Room_EG_wohnen",      // == glTF node name == SVG path id
  "level": "EG", "slug": "wohnen", "displayName": "Wohnen",
  "polygon": [[x, z], ...],    // model metres, glTF/three.js frame (z = -plan Y), CCW in plan
  "floorY": 0.0, "centroid": [x, floorY, z],
  "areaM2": 34.2, "labelAreaM2": 36,   // area printed on the plan, if any
  "confidence": "high|medium|low", "note": "...",
  "loxoneRoomName": null }     // to be filled by the app / manual mapping
```

## Pipeline

1. `build_rooms.py` - polygonises the level footprints (inset by wall thickness) with hand-cleaned partition
   centre-lines (`DIVIDERS`, kinds `wall|virtual|removed`) using shapely; each polygon gets its name from a seed point
   placed where the plan label sits (`ROOMS`). Writes `rooms.json` and the SVGs. Open-plan zones use `virtual` dividers.
   `plan_geom.py` holds footprints/levels/registration.
2. `export_glb.py` (Blender headless) - splits slabs/walls per level, merges openings, crops terrain, decimates
   foliage/rocks, swaps in simple materials, builds room meshes with extras, writes raw GLBs.
3. `postprocess.mjs` - dedup, weld, prune, meshopt + quantisation; `validate` runs the Khronos glTF-Validator;
   `stats` prints per-node triangle counts. Results are in `validation.txt`.
4. `render_previews.py` - re-imports the raw GLB into an empty Blender scene (Workbench engine) and renders `previews/`.
5. `plan_overlay.py` - overlays rooms on the original plan PDFs (`previews/plan_overlay_*.png`).

To tweak a room: edit `DIVIDERS` / `ROOMS` in `build_rooms.py` and re-run `build_all.sh` (about 30 s). Check
`previews/plan_overlay_<L>.png` and `previews/floorplan_<L>_svg.png`.

Notes: the interior-wall meshes are the raster-traced walls from the original model (noisy clutter, no doors);
they are only decoration in the 3D view, rooms do not depend on them.
