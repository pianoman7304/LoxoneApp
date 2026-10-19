# Villa Bramasole 3D model - inspection notes

Source: `Bramasole_3D_v2/` (read-only, iCloud). Blender 5.1 file, opened here with Blender 5.0.1 (works, prints
"written by newer Blender" warning). Scene unit scale 1.0 (metres), Z-up. Plan coordinates: X along the back wall,
Y along the left wing; the back wall is at Y = 0, the front (street, garage) is at -Y. Levels: UG -3.20, EG 0.00,
OG +2.86 (OG ceiling slab top +5.06, eaves +5.41, ridges +7.19..7.45).

## Collections (triangles = after triangulation, in the source .blend)

| Collection | Objects | Tris | Notes |
|---|---|---|---|
| House_Roof | 7 | 2 978 | Roof_Main, Roof_Skirt (EG skirt roofs), Roof_GarageCanopy, Gutters, Downpipes, Rafters, Chimney |
| House_Walls | 5 | 1 228 | Walls_UG (z -3.4..0.88), Walls_EG (-0.3..2.86), Walls_OG (2.86..7.15 incl. gables), Parapet_Band, Coping_UGfront |
| House_Structure | 1 | 388 | `Slabs`: one mesh for all floor/ceiling slabs (tops at -3.2, 0.0, 2.86, 5.06) |
| House_Balcony | 3 | 2 302 | Balcony, Balcony_Railing, GlassBox (EG sliding-glass enclosure under the balcony) |
| House_Interior | 4 | 10 319 | Interior_UG/EG/OG (traced interior walls, one mesh per level) + Pool |
| House_Openings | 233 | 9 380 | 35 opening empties (EG_x_y, OG_x_y, UG_x_y: 20/12/3) each with children `_frame/_glass/_sill/_blind/_handle/_surround` |
| Terrain | 6 | 9 711 | Terrain_Lawn/Asphalt/Pavers/Meadow (~140 x 144 m disc around the house), Site_Lawn, Site_Beds |
| Hardscape | 26 | 27 677 | walls, paving, pond (+18 100 tris of pond rocks), cascade, canopy, railings, lamps, pots ... |
| Planting | 6 | 70 920 | Foliage 64 381 tris (!), conifers, hedges, grasses, trunks, SiteFix_Agaves |
| Neighbours | 6 | 3 624 | 5 simple massing houses + terrace |
| Backdrop | 1 | 75 600 | `Backdrop_Terrain`, 180 x 180 km mountain DEM, orthophoto texture 1200x1200 (packed jpg) |
| Cameras / Lighting | 10 + 1 | - | 10 cameras, 1 sun (not exported) |

Also 2 FONT objects (site name signs) - not exported. 55 materials, almost all procedural node trees
(noise/voronoi/brick maths, no image textures except the backdrop). Procedural nodes do not survive glTF export, so the
export script replaces every material by a plain Principled material using the average colour the generator stamped on
`material.diffuse_color` (e.g. Stucco_Cream #e3d9b4, Roof_Tile #5a3426), roughness/metallic from the node defaults
(metallic capped at 0.25 so metals do not render black without an environment map), glass/water with alpha.

Object transforms are identity (geometry is in world coordinates) except the opening children, which are
placed through their parent empties.

## Interior geometry quality

`interior_geom.json` is the raster trace of the plan wall hatching. It contains the real walls but also dimension
lines, furniture outlines and stair hatch fragments, and has door gaps. It is fine as 3D "clutter" but it cannot be
polygonised into rooms. See README for how rooms were derived instead.

## Floor-plan PDFs

`Grundrissplan UG/EG/DG`: scanned raster plans (tiles of one image, no vector walls) with only a few text objects
(UG has the "m2" text of its labels, EG only dimensions) - so room names were read from the rendered plans.
"DG" = the upper floor modelled as OG. The page -> model registration is the one used by the original
generator (`gen_interior.py`: 300 dpi render, 118.1 px/m, EG origin (850,1615) px, UG origin (824,1112) px, OG a small
scale/offset relative to EG); overlays in `previews/plan_overlay_*.png` show it is accurate to a few centimetres.

Plan annotations (2022 renovation set): EG "Abbruch bestehende Wand" (yellow, wall between Geraete and Buero, removed
in the model), "Neu Aufbau Aussenwand" (red), "Neue Glas-Schieberanlage" (glass box); UG "Neu Leichtbauwand" (red
walls between Bestehende Garage / Hobbyraeume / Velo-Keller).

## What the exported GLB contains / drops

Kept: house shell split per level, roof (incl. OG gables above the ceiling slab and the OG ceiling slab), openings merged
per level, near site (terrain cropped to x -45..55, y -60..40 m, hardscape, planting with foliage and rocks decimated).
Optional `bramasole_site.glb`: terrain outside that box, 5 neighbours, mountain backdrop (cropped to +-25 km, decimated,
with the orthophoto). Dropped: cameras, sun, font objects, original materials.
