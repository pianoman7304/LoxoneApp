#!/usr/bin/env bash
# One-command regeneration of the Villa Bramasole web model.
#   tools/3d/build_all.sh            (set BRAMASOLE_SRC to override the source folder, BLENDER for another Blender)
# Outputs -> public/models/bramasole/{bramasole.glb, bramasole_site.glb, rooms.json, floorplan_*.svg}
#           tools/3d/previews/*.png, tools/3d/validation.txt
set -euo pipefail
cd "$(dirname "$0")"
HERE="$PWD"
OUT="$HERE/../../public/models/bramasole"
SRC="${BRAMASOLE_SRC:-$HOME/Library/Mobile Documents/com~apple~CloudDocs/_WyrschFamily-Files/House/2021 Langmuriweg & Refin-ZG/Maienfeld Langmuriweg/Create 3D Model of Bramasole/Bramasole_3D_v2}"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT" previews

# 0. tooling (python venv for shapely, node deps for gltf-transform / validator)
[ -d .venv ] || { python3 -m venv .venv && .venv/bin/pip -q install shapely numpy pymupdf matplotlib opencv-python-headless; }
[ -d node_modules ] || npm install --no-audit --no-fund --silent

# 1. rooms: polygonise wall centre-lines -> rooms.json + floorplan SVGs
BRAMASOLE_SRC="$SRC" .venv/bin/python build_rooms.py

# 2. Blender: house shell, roof, near site, room floors -> raw GLBs (source .blend is copied, never modified)
cp "$SRC/Bramasole_3D_v2.blend" "$WORK/src.blend"
"$BLENDER" -b "$WORK/src.blend" --python export_glb.py -- "$OUT/rooms.json" "$WORK" 2>&1 | grep -E "STATS|Error|Traceback" || true
cp "$WORK/build_stats.json" "$HERE/build_stats.json"

# 3. optimise (dedup, weld, prune, meshopt + quantisation) and validate
node postprocess.mjs optimize "$WORK/bramasole.raw.glb" "$OUT/bramasole.glb"
node postprocess.mjs optimize "$WORK/bramasole_site.raw.glb" "$OUT/bramasole_site.glb"
{ node postprocess.mjs validate "$OUT/bramasole.glb"; node postprocess.mjs validate "$OUT/bramasole_site.glb";
  node postprocess.mjs stats "$OUT/bramasole.glb"; node postprocess.mjs stats "$OUT/bramasole_site.glb"; } | tee validation.txt

# 4. previews from the (uncompressed, identical-content) raw export
"$BLENDER" -b --python render_previews.py -- "$WORK/bramasole.raw.glb" "$HERE/previews" "$WORK/bramasole_site.raw.glb" 2>&1 | grep -E "PREVIEWS|Error|Traceback" || true
# 5. overlay of the room polygons on the original plan PDFs (sanity check, needs the PDFs next to the source folder)
.venv/bin/python plan_overlay.py 2>&1 | grep -v -i warn || true
ls -la "$OUT"
