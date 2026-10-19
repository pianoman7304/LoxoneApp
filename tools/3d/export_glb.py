"""Blender (headless) export of Villa Bramasole for the three.js "House" view.

Usage:
  Blender -b <copy of Bramasole_3D_v2.blend> --python export_glb.py -- <rooms.json> <out_dir>

Writes (uncompressed, Y-up) into <out_dir>:
  bramasole.raw.glb       house shell + near site + room floor meshes
  bramasole_site.raw.glb  optional far site: far terrain, neighbours, mountain backdrop
  build_stats.json
The Makefile-style wrapper build_all.sh then runs gltf-transform (dedup/weld/meshopt) to produce the final GLBs.

Scene structure (glTF nodes, all at world origin, model metres, Y-up):
  Level_UG / Level_EG / Level_OG   walls, interior walls, slab, openings (+ Room_<LEVEL>_<slug> children)
  Roof                             roofs, gutters, rafters, chimney, gables above the OG ceiling, OG ceiling slab
  Site                             near terrain (cropped), hardscape, planting (decimated)
Blender is Z-up; the glTF exporter converts to Y-up (x, y, z) -> (x, z, -y).
"""
import bpy, bmesh, json, sys, os, math, re
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
ROOMS_JSON, OUT_DIR = argv[0], argv[1]
os.makedirs(OUT_DIR, exist_ok=True)

NEAR_BOX = (-45.0, 55.0, -60.0, 40.0)        # x0, x1, y0, y1 (Blender/plan metres): terrain kept in the house file
BACKDROP_HALF = 25000.0                      # crop the mountain backdrop to +-25 km
OG_CEILING_Z = 5.06
FLOOR_LIFT = 0.02                            # room floor prisms sit 1..3 cm above the finished floor
D = bpy.data

# ---------------------------------------------------------------------------------------------
# simple real-time materials (colour = viewport average colour set by the original generator)
# ---------------------------------------------------------------------------------------------
GLASS = {"Glass": 0.35, "Glass_Clear": 0.25, "Pool_Water": 0.65, "Water": 0.80}   # name -> alpha
ROUGH_OVERRIDE = {"Glass": 0.05, "Glass_Clear": 0.05, "Pool_Water": 0.1, "Water": 0.1}
METAL_CAP = 0.25         # no environment map guaranteed in the app -> keep metals from rendering black

def principled_defaults(mat):
    rough, metal, col = 0.7, 0.0, tuple(mat.diffuse_color)
    if mat.use_nodes and mat.node_tree:
        for n in mat.node_tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                rough = n.inputs["Roughness"].default_value
                metal = n.inputs["Metallic"].default_value
                bc = n.inputs["Base Color"]
                if not bc.is_linked:
                    c = tuple(bc.default_value)
                    # generator stamped real colours on unlinked ones; the 0.8 grey default means "procedural"
                    if abs(c[0] - 0.8) > 1e-3 or abs(c[1] - 0.8) > 1e-3:
                        col = c
                break
    return rough, metal, col

_simple = {}
_simple_names = set()
def simple_material(orig):
    name = orig.get("_clean", orig.name)
    if name in _simple:
        return _simple[name]
    rough, metal, col = principled_defaults(orig)
    orig["_clean"] = name
    orig.name = name + "_src"                  # free the clean name for the real-time material
    m = D.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = (col[0], col[1], col[2], 1.0)
    bsdf.inputs["Roughness"].default_value = ROUGH_OVERRIDE.get(name, max(0.35, rough))
    bsdf.inputs["Metallic"].default_value = min(metal, METAL_CAP)
    if name in GLASS:
        bsdf.inputs["Alpha"].default_value = GLASS[name]
        for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try: setattr(m, attr, val)
            except Exception: pass
        try: m.use_backface_culling = False
        except Exception: pass
    m.diffuse_color = (col[0], col[1], col[2], 1.0)
    _simple[name] = m
    _simple_names.add(m.name)
    return m

def apply_simple_materials(objs):
    for o in objs:
        if o.type != "MESH": continue
        for slot in o.material_slots:
            if slot.material and slot.material.name not in _simple_names:
                slot.material = simple_material(slot.material)

# ---------------------------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------------------------
def tri_count(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons) if o.type == "MESH" else 0

def linked_scene(o):
    if o.name not in bpy.context.scene.collection.objects:
        for c in list(o.users_collection): c.objects.unlink(o)
        bpy.context.scene.collection.objects.link(o)
    return o

def clear_parent_keep(o):
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw

def bake_world(o):
    """Move the object's world transform into its mesh (identity object transform)."""
    clear_parent_keep(o)
    if o.type == "MESH":
        o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.matrix_world.identity()
    return o

def new_empty(name, parent=None):
    e = D.objects.new(name, None); e.empty_display_type = "PLAIN_AXES"
    bpy.context.scene.collection.objects.link(e)
    if parent: e.parent = parent
    return e

def faces_filter(src, name, pred, keep=True):
    """Copy of `src` containing only faces where pred(face_centre)==keep (src untouched)."""
    me = src.data.copy()
    bm = bmesh.new(); bm.from_mesh(me)
    kill = [f for f in bm.faces if bool(pred(f.calc_center_median())) != keep]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bm.to_mesh(me); bm.free()
    o = D.objects.new(name, me)
    for m in src.data.materials: o.data.materials.append(m)
    bpy.context.scene.collection.objects.link(o)
    o.matrix_world = src.matrix_world.copy()
    me.update()
    return o

def bisect_obj(o, planes):
    """Split mesh faces at planes [(co, normal)] (no clearing)."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    for co, no in planes:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no, dist=1e-5)
    bm.to_mesh(o.data); bm.free(); o.data.update()

def drop_empty(o):
    if o and tri_count(o) == 0:
        D.objects.remove(o, do_unlink=True)
        return None
    return o

def decimate(o, ratio):
    if ratio >= 1: return
    md = o.modifiers.new("dec", "DECIMATE"); md.ratio = ratio
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg)
    me = D.meshes.new_from_object(ev)
    o.modifiers.remove(md)
    o.data = me

def join(objs, name):
    objs = [o for o in objs if o]
    for o in objs: clear_parent_keep(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = name; j.data.name = name
    return j

def attach(objs, parent):
    for o in objs:
        if o:
            linked_scene(o); o.parent = parent

# ---------------------------------------------------------------------------------------------
# 1. collect source objects
# ---------------------------------------------------------------------------------------------
def _unhide(lc):
    lc.exclude = False; lc.hide_viewport = False
    for c in lc.children: _unhide(c)
_unhide(bpy.context.view_layer.layer_collection)
for _o in D.objects:
    _o.hide_viewport = False; _o.hide_select = False
    try: _o.hide_set(False)
    except Exception: pass
S = {o.name: o for o in D.objects}
meshes = [o for o in D.objects if o.type == "MESH"]
stats = {}

# remove non-geometry
for o in list(D.objects):
    if o.type in {"CAMERA", "LIGHT", "FONT", "CURVE"}:
        D.objects.remove(o, do_unlink=True)

opening_objs = {"UG": [], "EG": [], "OG": []}
for o in meshes:
    if o.name not in D.objects: continue
    m = re.match(r"^(UG|EG|OG)_\d+_\d+_", o.name)
    if m: opening_objs[m.group(1)].append(o)

for lv in opening_objs:                          # bake local opening geometry into world space, merge per level
    for o in opening_objs[lv]: bake_world(o)
openings = {lv: join(opening_objs[lv], f"Openings_{lv}") for lv in opening_objs if opening_objs[lv]}

# delete the (now childless) opening empties
for o in list(D.objects):
    if o.type == "EMPTY" and re.match(r"^(UG|EG|OG)_\d+_\d+$", o.name):
        D.objects.remove(o, do_unlink=True)

for o in D.objects:
    if o.type == "MESH" and o.parent: bake_world(o)

G = {"UG": [], "EG": [], "OG": [], "Roof": [], "Site": [], "SiteFar": []}
for lv, o in openings.items(): G[lv].append(o)

for n in ("Walls_UG", "Interior_UG", "Pool", "Parapet_Band", "Coping_UGfront"): G["UG"].append(S[n])
for n in ("Walls_EG", "Interior_EG", "GlassBox"): G["EG"].append(S[n])
for n in ("Interior_OG", "Balcony", "Balcony_Railing"): G["OG"].append(S[n])

# slabs by height: <-2 UG floor slab, -2..1 EG floor slab (also UG ceiling), 1..4 OG floor slab, >4 OG ceiling -> Roof
slabs = S["Slabs"]
slab_parts = {
    "UG": faces_filter(slabs, "Slab_UG", lambda c: c.z < -2.0),
    "EG": faces_filter(slabs, "Slab_EG", lambda c: -2.0 <= c.z < 1.0),
    "OG": faces_filter(slabs, "Slab_OG", lambda c: 1.0 <= c.z < 4.0),
    "Roof": faces_filter(slabs, "Slab_OG_Ceiling", lambda c: c.z >= 4.0),
}
for k, o in slab_parts.items(): G[k].append(o)

# OG walls: keep up to the OG ceiling, gables above -> Roof
wog = S["Walls_OG"]
w_tmp = D.objects.new("Walls_OG_tmp", wog.data.copy()); bpy.context.scene.collection.objects.link(w_tmp)
for m in wog.data.materials: w_tmp.data.materials.append(m)
bisect_obj(w_tmp, [((0, 0, OG_CEILING_Z), (0, 0, 1))])
walls_og_low = faces_filter(w_tmp, "Walls_OG", lambda c: c.z < OG_CEILING_Z)
walls_og_up = faces_filter(w_tmp, "Gables_OG", lambda c: c.z >= OG_CEILING_Z)
D.objects.remove(w_tmp, do_unlink=True)
G["OG"].append(walls_og_low); G["Roof"].append(walls_og_up)

for n in ("Roof_Main", "Roof_Skirt", "Roof_GarageCanopy", "Gutters", "Downpipes", "Rafters", "Chimney"):
    G["Roof"].append(S[n])

# near site
meshes = [o for o in D.objects if o.type == "MESH"]
HARDSCAPE_DECIMATE = {"Site_Pond_Rocks": 0.35, "Site_Cascade_Rocks": 0.6}
for o in meshes:
    colls = [c.name for c in o.users_collection]
    if any(c in colls for c in ("Hardscape",)) or o.name.startswith("SiteFix_Gravel") or o.name in ("Site_Beds", "Site_Lawn"):
        G["Site"].append(o)
    elif "Planting" in colls:
        G["Site"].append(o)
for name in ("Site_Lawn",):                      # already named Site_*
    pass
for o in G["Site"]:
    if o.name in HARDSCAPE_DECIMATE: decimate(o, HARDSCAPE_DECIMATE[o.name])
for o in G["Site"]:
    if o.name == "Planting_Foliage": decimate(o, 0.3)
    if o.name == "SiteFix_Agaves": pass

# terrain: split near (house file) / far (site file)
x0, x1, y0, y1 = NEAR_BOX
planes = [((x0, 0, 0), (1, 0, 0)), ((x1, 0, 0), (1, 0, 0)), ((0, y0, 0), (0, 1, 0)), ((0, y1, 0), (0, 1, 0))]
inside = lambda c: x0 <= c.x <= x1 and y0 <= c.y <= y1
for n in ("Terrain_Lawn", "Terrain_Asphalt", "Terrain_Pavers", "Terrain_Meadow"):
    t = S[n]
    tm = D.objects.new(n + "_tmp", t.data.copy()); bpy.context.scene.collection.objects.link(tm)
    for m in t.data.materials: tm.data.materials.append(m)
    bisect_obj(tm, planes)
    near = drop_empty(faces_filter(tm, n, inside, True))
    far = drop_empty(faces_filter(tm, n + "_Far", inside, False))
    D.objects.remove(tm, do_unlink=True)
    if near: G["Site"].append(near)
    if far: G["SiteFar"].append(far)

for n in [o.name for o in D.objects if re.match(r"^Nb\d?_|^Nb_", o.name)]:
    G["SiteFar"].append(D.objects[n])

# backdrop (mountains): crop + decimate
if "Backdrop_Terrain" in S:
    b = S["Backdrop_Terrain"]
    bb = D.objects.new("Backdrop_tmp", b.data.copy()); bpy.context.scene.collection.objects.link(bb)
    for m in b.data.materials: bb.data.materials.append(m)
    h = BACKDROP_HALF
    bisect_obj(bb, [((-h, 0, 0), (1, 0, 0)), ((h, 0, 0), (1, 0, 0)), ((0, -h, 0), (0, 1, 0)), ((0, h, 0), (0, 1, 0))])
    bd = faces_filter(bb, "Backdrop_Mountains", lambda c: abs(c.x) <= h and abs(c.y) <= h)
    D.objects.remove(bb, do_unlink=True)
    decimate(bd, 0.35)
    G["SiteFar"].append(bd)

# ---------------------------------------------------------------------------------------------
# 2. materials
# ---------------------------------------------------------------------------------------------
all_objs = [o for k in ("UG", "EG", "OG", "Roof", "Site") for o in G[k]]
apply_simple_materials(all_objs)
apply_simple_materials([o for o in G["SiteFar"] if o.name != "Backdrop_Mountains"])
# backdrop: orthophoto texture
if G["SiteFar"] and any(o.name == "Backdrop_Mountains" for o in G["SiteFar"]) and "Site_Region_Ortho" in D.images:
    bd = [o for o in G["SiteFar"] if o.name == "Backdrop_Mountains"][0]
    img = D.images["Site_Region_Ortho"]
    m = D.materials.new("Backdrop_Ortho"); m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes): nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial"); bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage"); tex.image = img
    nt.links.new(tex.outputs["Color"], bs.inputs["Base Color"]); nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    bs.inputs["Roughness"].default_value = 0.95
    bd.data.materials.clear(); bd.data.materials.append(m)

# ---------------------------------------------------------------------------------------------
# 3. hierarchy
# ---------------------------------------------------------------------------------------------
level_node = {lv: new_empty(f"Level_{lv}") for lv in ("UG", "EG", "OG")}
roof_node = new_empty("Roof")
site_node = new_empty("Site")
far_node = new_empty("SiteFar")
for lv in ("UG", "EG", "OG"): attach(G[lv], level_node[lv])
attach(G["Roof"], roof_node); attach(G["Site"], site_node); attach(G["SiteFar"], far_node)
for o in D.objects:                                   # anything else left over (e.g. unassigned meshes) is dropped
    if o.type == "MESH" and o.parent is None:
        D.objects.remove(o, do_unlink=True)

for o in list(D.objects):                             # tidy ".001" suffixes left over from the working copies
    m_ = re.match(r"^(.+)\.\d{3}$", o.name)
    if m_ and m_.group(1) not in D.objects: o.name = m_.group(1)

# ---------------------------------------------------------------------------------------------
# 4. room floor meshes
# ---------------------------------------------------------------------------------------------
room_mat = D.materials.new("Room_Floor")
room_mat.use_nodes = True
bsdf = [n for n in room_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"][0]
bsdf.inputs["Base Color"].default_value = (0.25, 0.62, 0.95, 1.0)
bsdf.inputs["Alpha"].default_value = 0.35
bsdf.inputs["Roughness"].default_value = 0.9
for attr, val in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
    try: setattr(room_mat, attr, val)
    except Exception: pass

rooms = json.load(open(ROOMS_JSON))
room_objs = []
for r in rooms:
    poly = r["polygon"]                                  # [x, z_gltf]  ->  blender (x, -z)
    n = len(poly)
    z0 = r["floorY"] + FLOOR_LIFT * 0.5
    z1 = r["floorY"] + FLOOR_LIFT * 1.5
    verts = [(x, -z, z1) for x, z in poly] + [(x, -z, z0) for x, z in poly]
    faces = [list(range(n)), list(range(2 * n - 1, n - 1, -1))]
    faces += [[i + n, (i + 1) % n + n, (i + 1) % n, i] for i in range(n)]
    me = D.meshes.new(r["id"]); me.from_pydata(verts, [], faces); me.update()
    me.materials.append(room_mat)
    o = D.objects.new(r["id"], me)
    bpy.context.scene.collection.objects.link(o)
    o.parent = level_node[r["level"]]
    o["level"] = r["level"]; o["slug"] = r["slug"]; o["displayName"] = r["displayName"]
    o["areaM2"] = float(r["areaM2"]); o["centroid"] = [float(c) for c in r["centroid"]]
    o["floorY"] = float(r["floorY"])
    room_objs.append(o)
# make sure room normals point up (top face first, CCW seen from +Z)
for o in room_objs:
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()

# ---------------------------------------------------------------------------------------------
# 5. export
# ---------------------------------------------------------------------------------------------
def export(path, root_empties, texcoords):
    sel = []
    def walk(e):
        sel.append(e)
        for c in e.children: walk(c)
    for e in root_empties: walk(e)
    bpy.ops.object.select_all(action="DESELECT")
    for o in sel: o.select_set(True)
    bpy.context.view_layer.objects.active = sel[0]
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
        export_extras=True, export_materials="EXPORT", export_texcoords=texcoords, export_normals=True,
        export_cameras=False, export_lights=False, export_animations=False, export_skins=False,
        export_morph=False, export_image_format="JPEG", export_jpeg_quality=80,
        export_draco_mesh_compression_enable=False, export_vertex_color="NONE", export_attributes=False)
    tris = sum(tri_count(o) for o in sel if o.type == "MESH")
    return tris, len(sel)

house_roots = [level_node["UG"], level_node["EG"], level_node["OG"], roof_node, site_node]
t_house, n_house = export(os.path.join(OUT_DIR, "bramasole.raw.glb"), house_roots, False)
t_site, n_site = export(os.path.join(OUT_DIR, "bramasole_site.raw.glb"), [far_node], True)

per = {}
for o in D.objects:
    if o.type == "MESH":
        root = o
        while root.parent: root = root.parent
        per.setdefault(root.name, 0)
        per[root.name] += tri_count(o)
stats = {"house_triangles": t_house, "house_nodes": n_house, "site_triangles": t_site, "site_nodes": n_site,
         "triangles_per_root": per, "rooms": len(room_objs)}
json.dump(stats, open(os.path.join(OUT_DIR, "build_stats.json"), "w"), indent=1)
print("STATS", json.dumps(stats))
