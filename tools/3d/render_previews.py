"""Render verification previews of the exported GLB (re-imported into an empty Blender scene).

Usage: Blender -b --python render_previews.py -- <model.glb> <out_dir>
Produces overview.png, peel_*.png (roof hidden, level-by-level), level_<L>.png (single level isolated),
rooms_<L>.png (top-down, rooms coloured) and rooms_all.png.
Uses the Workbench engine (no GPU/denoise dependencies) so it works headless on any machine.
"""
import bpy, sys, os, math, colorsys, random
from mathutils import Vector

_a = sys.argv[sys.argv.index("--") + 1:]
glb, out = _a[:2]
site_glb = _a[2] if len(_a) > 2 else None
os.makedirs(out, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb)
D = bpy.data
scene = bpy.context.scene
far = None
if site_glb:
    bpy.ops.import_scene.gltf(filepath=site_glb)
    far = D.objects.get("SiteFar")

def find(name):
    return D.objects.get(name)

levels = {k: find(f"Level_{k}") for k in ("UG", "EG", "OG")}
roof, site = find("Roof"), find("Site")
rooms = [o for o in D.objects if o.name.startswith("Room_")]

# unique opaque colour per room
random.seed(7)
for i, o in enumerate(sorted(rooms, key=lambda o: o.name)):
    h = (i * 0.61803) % 1.0
    r, g, b = colorsys.hsv_to_rgb(h, 0.55, 0.95)
    m = D.materials.new("preview_" + o.name)
    m.diffuse_color = (r, g, b, 1.0)
    m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (r, g, b, 1.0)
    o.data.materials.clear(); o.data.materials.append(m)

# glTF import: make sure viewport colour follows the base colour
for m in D.materials:
    if m.use_nodes and not m.name.startswith("preview_"):
        for n in m.node_tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                c = n.inputs["Base Color"].default_value
                m.diffuse_color = (c[0], c[1], c[2], n.inputs["Alpha"].default_value)

def descendants(o):
    yield o
    for c in o.children:
        yield from descendants(c)

def show(o, vis):
    if o is None: return
    for d in descendants(o):
        d.hide_render = not vis
        d.hide_viewport = not vis

def set_room_vis(vis):
    for r in rooms: r.hide_render = not vis; r.hide_viewport = not vis

scene.render.engine = "BLENDER_WORKBENCH"
sh = scene.display.shading
sh.light = "STUDIO"; sh.color_type = "MATERIAL"; sh.show_cavity = True; sh.cavity_type = "BOTH"
sh.show_shadows = True; sh.shadow_intensity = 0.35; sh.show_object_outline = False
scene.display.render_aa = "8"
scene.render.resolution_x, scene.render.resolution_y = 1200, 840
scene.render.image_settings.file_format = "PNG"; scene.render.image_settings.compression = 100
scene.render.image_settings.color_mode = "RGB"
scene.render.film_transparent = False
w = D.worlds.new("w"); scene.world = w; w.color = (0.80, 0.86, 0.92)
scene.view_settings.view_transform = "Standard"

cam_data = D.cameras.new("cam"); cam = D.objects.new("cam", cam_data); scene.collection.objects.link(cam); scene.camera = cam
target = D.objects.new("target", None); scene.collection.objects.link(target)
tc = cam.constraints.new("TRACK_TO"); tc.target = target; tc.track_axis = "TRACK_NEGATIVE_Z"; tc.up_axis = "UP_Y"

def shot(name, loc, look, ortho=None, lens=35):
    cam.location = loc; target.location = look
    cam_data.type = "ORTHO" if ortho else "PERSP"
    if ortho: cam_data.ortho_scale = ortho
    else: cam_data.lens = lens
    cam_data.clip_end = 50000
    scene.render.filepath = os.path.join(out, name + ".png")
    bpy.ops.render.render(write_still=True)

CENTRE = Vector((7.5, -9.0, 0.0))
OBLIQUE = CENTRE + Vector((-22, -34, 24))

def state(levels_on, roof_on, site_on, rooms_on, far_on=False):
    show(far, far_on)
    for k, o in levels.items(): show(o, k in levels_on)
    show(roof, roof_on); show(site, site_on)
    set_room_vis(rooms_on)
    # rooms live under the levels: when rooms_on is False they stay hidden, else follow their level
    if rooms_on:
        for r in rooms:
            lv = r.name.split("_")[1]
            vis = lv in levels_on
            r.hide_render = not vis; r.hide_viewport = not vis

# 1. overview (everything, rooms hidden)
state({"UG", "EG", "OG"}, True, True, False)
shot("overview", CENTRE + Vector((-30, -48, 30)), CENTRE + Vector((0, 0, 0)), lens=32)
shot("overview_rear", CENTRE + Vector((35, 40, 28)), CENTRE, lens=32)

# 2. roof peeled
state({"UG", "EG", "OG"}, False, True, False)
shot("peel_roof_off", OBLIQUE, CENTRE + Vector((0, 0, 1)), lens=30)

# 3. levels isolated (roof hidden, upper levels hidden, site hidden)
for k, upto in (("UG", {"UG"}), ("EG", {"UG", "EG"}), ("OG", {"UG", "EG", "OG"})):
    state(upto, False, False, False)
    shot(f"level_{k}_upto", OBLIQUE, CENTRE + Vector((0, 0, 0)), lens=30)
for k in ("UG", "EG", "OG"):
    state({k}, False, False, False)
    shot(f"level_{k}", OBLIQUE + Vector((0, 0, 4)), CENTRE, lens=30)

# 4. rooms coloured, top-down + oblique per level
zc = {"UG": -3.2, "EG": 0.0, "OG": 2.86}
for k in ("UG", "EG", "OG"):
    state({k}, False, False, True)
    for lvl_o in [levels[k]]:
        pass
    shot(f"rooms_{k}", Vector((7.5, -9.0, 60)), Vector((7.5, -9.0, zc[k])), ortho=26)
    shot(f"rooms_{k}_oblique", OBLIQUE, CENTRE + Vector((0, 0, zc[k])), lens=30)
state({"UG", "EG", "OG"}, False, False, True)
shot("rooms_all_oblique", CENTRE + Vector((-18, -30, 26)), CENTRE + Vector((0, 0, 0)), lens=30)
if far is not None:
    state({"UG", "EG", "OG"}, True, True, False, far_on=True)
    shot("site_overview", CENTRE + Vector((-60, -90, 60)), CENTRE, lens=28)
    shot("site_far_mountains", CENTRE + Vector((-250, -650, 220)), CENTRE + Vector((0, 1500, 300)), lens=28)
print("PREVIEWS DONE", sorted(os.listdir(out)))
