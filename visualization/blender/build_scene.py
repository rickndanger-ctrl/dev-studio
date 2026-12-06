"""Deterministic, texture-free Blender source for the live Dev Studio observatory.

Run: Blender --background --factory-startup --python visualization/blender/build_scene.py
Use -- --render to also produce preview.png. Coordinates in layout are glTF/Three Y-up.
The model represents architecture only; the browser supplies live agents and traffic.
"""
from pathlib import Path
import json
import math
import sys
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
PUBLIC.mkdir(exist_ok=True, parents=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
for collection in list(bpy.data.collections):
    if collection.name != "Collection":
        bpy.data.collections.remove(collection)
root = bpy.data.collections.get("Collection")
root.name = "Studio architecture"


def collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def move(obj, col):
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def rgb(code):
    return tuple(int(code[i:i+2], 16) / 255 for i in (1, 3, 5))


def material(name, color, metallic=0, rough=.45, emission=0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb(color), 1)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*rgb(color), 1)
    p.inputs["Metallic"].default_value = metallic
    p.inputs["Roughness"].default_value = rough
    if emission:
        p.inputs["Emission Color"].default_value = (*rgb(color), 1)
        p.inputs["Emission Strength"].default_value = emission
    return mat


INK = material("Ceramic · midnight navy", "#182638", .5, .35)
EDGE = material("Titanium · machined edges", "#526777", .75, .3)
FLOOR = material("Deck · blue slate", "#334656", .5, .42)
WHITE = material("Ivory · instrument casing", "#C2D4D7", .5, .32)
BLACK = material("Display · obsidian glass", "#071420", .35, .22)
CYAN = material("Machine A · ice cyan", "#49D9ED", .25, .28, 1.8)
AMBER = material("Machine B · solar amber", "#FFA662", .25, .28, 1.5)
MINT = material("Indicator · soft mint", "#8CE1B8", .1, .4, 1.2)
GOLD = material("Routing core · anodized brass", "#B89E64", .7, .3)
GLASS = material("Screen · smoked cyan", "#153D50", .45, .25)


def convert(position):
    x, y, z = position
    return (x, -z, y)


def finish(obj, name, mat, col, bevel=0):
    obj.name = name
    move(obj, col)
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new("Machined radius", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if obj.type == "MESH":
        for poly in obj.data.polygons:
            poly.use_smooth = len(poly.vertices) == 4 and obj.name.startswith("ring")
    return obj


def box(name, position, size, mat, col, bevel=.05):
    bpy.ops.mesh.primitive_cube_add(size=1, location=convert(position))
    obj = bpy.context.object
    obj.scale = (size[0], size[2], size[1])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj, name, mat, col, bevel)


def cylinder(name, position, radius, depth, mat, col, vertices=48, bevel=.04):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=convert(position))
    return finish(bpy.context.object, name, mat, col, bevel)


def ring(name, position, radius, tube, mat, col):
    bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=6, location=convert(position), major_radius=radius, minor_radius=tube)
    return finish(bpy.context.object, "ring · " + name, mat, col)


def line(name, start, end, width, height, mat, col):
    a, b = Vector(convert(start)), Vector(convert(end))
    mid = (a+b)/2
    length = (a-b).length
    bpy.ops.mesh.primitive_cube_add(size=1, location=mid)
    obj = bpy.context.object
    obj.scale = (width, length, height)
    obj.rotation_euler = (b-a).to_track_quat("Y", "Z").to_euler()
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj, name, mat, col, min(.03, width/3))


def text(name, content, position, size, mat, col, rotation=(0,0,0)):
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = content
    curve.align_x = "CENTER"
    curve.size = size
    curve.extrude = .002
    curve.resolution_u = 5
    obj = bpy.data.objects.new(name, curve)
    col.objects.link(obj)
    obj.location = convert(position)
    obj.rotation_euler = rotation
    curve.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj.select_set(False)
    return obj


def console(name, x, pad_y, z, tint, col, scale=1):
    # The instrument shelf sits behind the avatar, preserving the center pad.
    box(name+" · stem", (x,pad_y+.45,z-.62), (.12,.85,.16), EDGE,col,.025)
    screen = box(name+" · instrument housing",(x,pad_y+.98,z-.82),(1.5*scale,.12,.74),WHITE,col,.06)
    screen.rotation_euler.x = math.radians(18)
    glass = box(name+" · screen",(x,pad_y+1.05,z-.81),(1.35*scale,.02,.60),BLACK,col,.02)
    glass.rotation_euler.x = math.radians(18)
    # Fixed UI geometry is architectural decoration, not fabricated telemetry.
    for i in range(3):
        box(name+" · etched key "+str(i),(x-.35+i*.35,pad_y+1.09,z-.66),(.22,.014,.04),tint,col,.007)


layout = {"version":1,"units":"meters","axes":"Y-up, right-handed", "nodes":{},
          "machineCenters":{"alpha":[-9,0,0],"beta":[9,0,0]},
          "bounds":{"min":[-16.6,-1.2,-7.6],"max":[16.6,4.3,11.0]}}
offsets = {"architect":[-2.7,.64,-3.5],"main":[-3,.44,.15],
           "worker-1":[-2.8,.44,3.9],"worker-2":[2.8,.44,3.9],"router":[2.6,.84,-.6]}
for machine, center in layout["machineCenters"].items():
    cx = center[0]
    title = "Machine A" if machine == "alpha" else "Machine B"
    tint = CYAN if machine == "alpha" else AMBER
    col = collection(title+" · observatory deck")
    # Layered chamfered octagon: visible thickness, floating mechanical underside.
    cylinder(title+" · structural hull",(cx,-.59,0),7.35,.72,INK,col,vertices=8,bevel=.16)
    cylinder(title+" · titanium perimeter",(cx,-.19,0),7.45,.10,EDGE,col,vertices=8,bevel=.06)
    cylinder(title+" · deck plate",(cx,-.055,0),7.23,.20,FLOOR,col,vertices=8,bevel=.09)
    cylinder(title+" · recessed underside",(cx,-1.03,0),5.5,.25,BLACK,col,vertices=8,bevel=.08)
    # Rear hardware crown is open rather than enclosing the architecture.
    for sx in [-4.5,0,4.5]:
        box(title+" · support footing",(cx+sx,.12,-5.95),(.52,.28,.64),EDGE,col,.07)
        box(title+" · crown pillar",(cx+sx,1.9,-5.95),(.20,3.7,.26),WHITE,col,.04)
        box(title+" · pillar marker",(cx+sx,2.0,-5.80),(.065,2.8,.035),tint,col,.012)
    box(title+" · overhead rear beam",(cx,3.83,-5.95),(9.4,.20,.40),INK,col,.08)
    box(title+" · overhead rear light",(cx,3.72,-5.72),(8.6,.045,.055),tint,col,.015)
    # Three rear racks, each a readable family of manufactured hardware.
    for j, rx in enumerate([-1.45,.05,1.55]):
        x = cx+rx
        box(title+f" · rack {j} case",(x,1.15,-5.35),(1.13,2.25,.75),INK,col,.08)
        box(title+f" · rack {j} face",(x,1.15,-4.95),(.97,2.07,.035),BLACK,col,.015)
        for slot in range(6):
            yy=.32+slot*.32
            box(title+f" · rack {j} cartridge {slot}",(x,yy,-4.89),(.89,.23,.10),EDGE,col,.018)
            box(title+f" · rack {j} status {slot}",(x-.32,yy,-4.83),(.06,.045,.025),tint,col,.005)
            for vent in range(3):
                box(title+f" · vent {j}-{slot}-{vent}",(x+.03+vent*.13,yy,-4.828),(.07,.08,.014),BLACK,col,.003)
    # Small edge service rails, with gaps for the central bridge and inspection.
    for side in [-1,1]:
        x=cx+side*6.25
        for z in [-2.9,2.4]:
            box(title+" · guard foot",(x,.17,z),(.32,.32,.32),EDGE,col,.03)
            box(title+" · guard post",(x,.61,z),(.11,.88,.11),WHITE,col,.02)
        line(title+" · guard top",(x,1.05,-2.9),(x,1.05,2.4),.10,.10,EDGE,col)
        line(title+" · guard light",(x,1.065,-2.6),(x,1.065,2.1),.025,.02,tint,col)
    # Floor segmentation and brushed service seams.
    for z in [-2.0,2.0]:
        box(title+" · deck seam",(cx,.052,z),(10,.012,.035),INK,col,.004)
    for dx in [-5.2,5.2]:
        box(title+" · floor direction light",(cx+dx,.066,1.2),(.065,.025,5.2),tint,col,.015)
    text(title+" · deck wordmark",title,(cx,.073,5.95),.6,WHITE,col)
    text(title+" · rear name",title.upper(),(cx,3.85,-5.7),.48,WHITE,col,rotation=(math.pi/2,0,0))
    for role, offset in offsets.items():
        x, y, z = cx+offset[0],offset[1],offset[2]
        layout["nodes"][machine+":"+role]={"position":[x,y,z]}
        name = title+" · "+role
        radius=1.68 if role=="router" else (1.45 if role=="architect" else 1.25)
        cylinder(name+" · foundation",(x,y/2-.02,z),radius,y+.04,INK,col,vertices=48,bevel=.08)
        cylinder(name+" · top disc",(x,y-.045,z),radius-.1,.09,EDGE,col,vertices=48,bevel=.025)
        cylinder(name+" · inset",(x,y+.002,z),radius-.22,.025,BLACK,col,vertices=48,bevel=.015)
        ring(name+" · identification rim",(x,y+.025,z),radius-.15,.027,tint,col)
        ring(name+" · foot ring",(x,.11,z),radius-.02,.025,WHITE,col)
        if role == "router":
            # Three outboard braces create a reactor silhouette while keeping center free.
            for a in [30,150,270]:
                ang=math.radians(a)
                dx,dz=math.cos(ang)*1.42,math.sin(ang)*1.42
                box(name+" · brace",(x+dx,y+.48,z+dz),(.17,.9,.2),GOLD,col,.04)
                box(name+" · brace light",(x+dx,y+.97,z+dz),(.22,.06,.23),tint,col,.025)
            text(name+" · mark","JEV",(x,y+.022,z+.80),.32,WHITE,col)
        else:
            console(name,x,y,z,tint,col,1.1 if role=="architect" else .9)
            tag={"architect":"OPUS","main":"SONNET","worker-1":"WORKER 1","worker-2":"WORKER 2"}[role]
            text(name+" · mark",tag,(x,y+.024,z+.67),.19,WHITE,col)

# Central service bridge: no data pulses are baked into these physical structures.
bridge=collection("Shared access · physical walkways")
box("Spine · transverse walkway",(0,-.13,.7),(5.5,.28,2.3),INK,bridge,.09)
box("Spine · titanium walking surface",(0,.025,.7),(5.6,.07,2.1),EDGE,bridge,.02)
for z in [-.22,1.62]:
    box("Spine · edge illumination",(0,.072,z),(5.45,.025,.04),WHITE,bridge,.01)
for x in [-1.8,-.9,0,.9,1.8]:
    box("Spine · rib",(x,.066,.7),(.06,.025,1.70),INK,bridge,.007)
line("Controller · access bridge left",(-4.4,.025,4.9),(-.8,.025,8.4),1.15,.20,INK,bridge)
line("Controller · access bridge right",(4.4,.025,4.9),(.8,.025,8.4),1.15,.20,INK,bridge)
for sign in [-1,1]:
    line("Controller · access marker",(sign*4.4,.14,4.9),(sign*.8,.14,8.4),.045,.025,WHITE,bridge)
controller=collection("controller control station")
cylinder("controller · pedestal",(0,.27,9.1),1.85,.54,INK,controller,vertices=8,bevel=.10)
cylinder("controller · top",(0,.58,9.1),1.72,.20,EDGE,controller,vertices=8,bevel=.06)
ring("controller · architectural rim",(0,.73,9.1),1.51,.03,WHITE,controller)
layout["nodes"]["controller"]={"position":[0,.74,9.1]}
box("controller · desk",(0,1.27,9.1),(2.4,.12,1.1),WHITE,controller,.07)
for x in [-.8,.8]:
    box("controller · desk support",(x,1.0,9.1),(.12,.53,.50),INK,controller,.025)
box("controller · laptop base",(0,1.36,9.10),(1.16,.055,.72),INK,controller,.035)
box("controller · keyboard",(0,1.40,9.15),(.88,.015,.38),EDGE,controller,.012)
lid=box("controller · laptop lid",(0,1.74,8.78),(1.17,.76,.05),INK,controller,.035)
lid.rotation_euler.x = math.radians(-10)
screen=box("controller · laptop display",(0,1.74,8.818),(1.03,.63,.018),GLASS,controller,.012)
screen.rotation_euler.x=math.radians(-10)
text("controller · station mark","OMARCHY",(0,.70,10.2),.23,WHITE,controller)

# Render-only lighting and camera; geometry remains texture-free and runtime-lit.
lighting=collection("Presentation · render lights")
def area(name, position, energy, color, size, target=(0,0,0)):
    data=bpy.data.lights.new(name,"AREA")
    data.energy=energy
    data.color=rgb(color)
    data.shape="DISK"
    data.size=size
    obj=bpy.data.objects.new(name,data)
    lighting.objects.link(obj)
    obj.location=convert(position)
    obj.rotation_euler=(Vector(convert(target))-obj.location).to_track_quat("-Z","Y").to_euler()
area("Key · softbox",(-5,20,12),3400,"#D6E8FF",16)
area("Rim · cyan",(-15,8,-8),2200,"#3EE4FF",10)
area("Rim · amber",(15,8,-8),2600,"#FFAE73",10)
area("Fill · overhead",(0,18,-5),1900,"#FFFFFF",12)
camera_data=bpy.data.cameras.new("Production camera")
camera=bpy.data.objects.new("Production camera",camera_data)
lighting.objects.link(camera)
camera.location=convert((27,27,34))
target=Vector(convert((0,.2,1.0)))
camera.rotation_euler=(target-camera.location).to_track_quat("-Z","Y").to_euler()
camera_data.type="ORTHO"
camera_data.ortho_scale=43
bpy.context.scene.camera=camera
scene=bpy.context.scene
scene.world.use_nodes=True
background=scene.world.node_tree.nodes.get("Background")
background.inputs["Color"].default_value=(.008,.015,.027,1)
background.inputs["Strength"].default_value=.25
scene.render.engine="CYCLES"
scene.cycles.samples=32
scene.cycles.use_denoising=True
scene.render.resolution_x=1800
scene.render.resolution_y=1100
scene.render.resolution_percentage=100
scene.view_settings.view_transform="AgX"
scene.render.image_settings.file_format="PNG"
scene.render.filepath=str(HERE/"preview.png")

# Asset audit is generated from evaluated final meshes, not estimated primitives.
meshes=[o for o in scene.objects if o.type=="MESH"]
triangles=0
for obj in meshes:
    obj.data.calc_loop_triangles()
    triangles += len(obj.data.loop_triangles)
assert triangles < 100000, triangles
for node in layout["nodes"].values():
    assert len(node["position"])==3
layout["meshTriangles"]=triangles
layout["meshObjects"]=len(meshes)
layout["camera"]={"position":[27,27,34],"target":[0,.2,1.0]}
(PUBLIC/"studio-layout.json").write_text(json.dumps(layout,indent=2)+"\n")
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"dev-studio.blend"))
# Keep editable per-part source in .blend, but batch the runtime mesh by material.
# This avoids hundreds of draw calls for the detailed instrument/rack geometry.
bpy.ops.object.select_all(action="DESELECT")
export_collection=collection("Runtime export · temporary")
by_material={}
for obj in meshes:
    copy=obj.copy()
    copy.data=obj.data.copy()
    export_collection.objects.link(copy)
    by_material.setdefault(copy.data.materials[0].name,[]).append(copy)
export_objects=[]
for name, objects in by_material.items():
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    bpy.ops.object.join()
    merged=bpy.context.object
    merged.name="Architecture · "+name
    export_objects.append(merged)
bpy.ops.object.select_all(action="DESELECT")
for obj in export_objects:
    obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(PUBLIC/"studio.glb"),export_format="GLB",use_selection=True,
                          export_apply=True,export_yup=True,export_cameras=False,export_lights=False,
                          export_materials="EXPORT",export_extras=True)
print("STUDIO_ASSET_AUDIT "+json.dumps({"meshObjects":len(meshes),"triangles":triangles,
                                       "runtimeMeshes":len(export_objects),
                                       "glbBytes":(PUBLIC/"studio.glb").stat().st_size,
                                       "blendBytes":(HERE/"dev-studio.blend").stat().st_size}))
for obj in export_objects:
    bpy.data.objects.remove(obj,do_unlink=True)
bpy.data.collections.remove(export_collection)
if "--render" in sys.argv:
    bpy.ops.render.render(write_still=True)
