"""Deterministic Blender-authored, open-front Dev Studio loft office.

Run Blender --background --factory-startup --python visualization/blender/build_office.py
Add -- --render for a render-only office-preview.png. Agents, work lamps and
routing are supplied by the live viewer; this file never fabricates activity.
All helper positions and sizes use the viewer's Y-up axes, in metres.
"""
from pathlib import Path
import json
import math
import random
import sys
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
rng = random.Random(20261027)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
for col in list(bpy.data.collections):
    if col.name != "Collection":
        bpy.data.collections.remove(col)
root = bpy.data.collections.get("Collection")
root.name = "Office · architecture"


def collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def xyz(v):
    return (v[0], -v[2], v[1])


def rgb(h):
    # Blender shader values are linear; hex palette values are sRGB, just like
    # Three.Color hex inputs. Convert once so exported materials retain intent.
    channels = [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
                 for c in channels)


def mat(name, color, rough=.72, metal=0, emission=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb(color), 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = (*rgb(color), 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emission:
        p.inputs["Emission Color"].default_value = (*rgb(color), 1)
        p.inputs["Emission Strength"].default_value = emission
    return m


OAK = mat("Oak · honey", "#AD8054")
OAK_LIGHT = mat("Oak · golden grain", "#C79A69")
OAK_DARK = mat("Oak · roasted grain", "#956C48")
CREAM = mat("Plaster · warm ivory", "#E0D3B7")
BRICK = mat("Brick · dusty terracotta", "#A35E4C")
MORTAR = mat("Brick joints · sand", "#B88C75")
DARK = mat("Powdercoat · charcoal", "#26332F", .52, .15)
SAGE = mat("Upholstery · sage", "#667D69")
RUST = mat("Upholstery · burnt orange", "#B66942")
GOLD = mat("Soft mustard", "#D4AC55")
CORK = mat("Cork · pinboard", "#9B7955", .96)
MOSS = mat("Leaves · olive", "#4B6B43")
LEAF = mat("Leaves · fresh sage", "#78935B")
TEAL = mat("Ceramic · petrol", "#346B6C")
PINK = mat("Ceramic · blush", "#CC9188")
GLASS = mat("Window · dusk blue", "#6A969B", .25, .15, .12)
LIGHT = mat("Bulbs · warm always-on ambient", "#FFCD85", .4, 0, 2.2)
BLACK = mat("Laptop display · sleeping", "#1B2526", .35)
WHITE = mat("Print · oat paper", "#ECE4CC")


def finish(obj, name, material, col, bevel=0):
    obj.name = name
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    col.objects.link(obj)
    obj.data.materials.append(material)
    if bevel:
        modifier = obj.modifiers.new("Soft furniture edges", "BEVEL")
        modifier.width = bevel
        modifier.segments = 2
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return obj


def box(name, pos, size, material, col=root, bevel=.02):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(pos))
    obj = bpy.context.object
    obj.scale = (size[0], size[2], size[1])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj, name, material, col, bevel)


def cylinder(name, pos, radius, depth, material, col=root, vertices=16, bevel=.015):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=xyz(pos))
    return finish(bpy.context.object, name, material, col, bevel)


def sphere(name, pos, scale, material, col=root, subdivisions=1):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdivisions, radius=1, location=xyz(pos))
    obj = bpy.context.object
    obj.scale = (scale[0], scale[2], scale[1])
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj, name, material, col)


def rod(name, start, end, radius, material, col=root, vertices=8):
    a, b = Vector(xyz(start)), Vector(xyz(end))
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=(b-a).length, location=(a+b)/2)
    obj = bpy.context.object
    obj.rotation_euler = (b-a).to_track_quat("Z", "Y").to_euler()
    return finish(obj, name, material, col)


def label(name, content, pos, size, material, col=root, wall=True):
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = content
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.size = size
    curve.extrude = .0015
    curve.resolution_u = 3
    obj = bpy.data.objects.new(name, curve)
    col.objects.link(obj)
    obj.location = xyz(pos)
    if wall:
        obj.rotation_euler.x = math.pi / 2
    curve.materials.append(material)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj.select_set(False)
    return obj


def plant(name, x, z, scale=1, base=0):
    col = vegetation
    cylinder(name+" · pot", (x, base+.29*scale, z), .3*scale, .58*scale, RUST, col, 12)
    cylinder(name+" · soil", (x, base+.585*scale, z), .26*scale, .025*scale, OAK_DARK, col, 12, 0)
    rod(name+" · stalk", (x,base+.55*scale,z), (x,base+1.45*scale,z), .028*scale, MOSS,col)
    for i in range(7):
        a = i*2.399
        yy = base+(.8+i*.12)*scale
        tip=(x+math.cos(a)*.38*scale, yy+.12*scale, z+math.sin(a)*.38*scale)
        rod(name+f" · leaf stem {i}", (x,yy-.15*scale,z),tip,.012*scale,MOSS,col,6)
        leaf=sphere(name+f" · leaf {i}",tip,(.25*scale,.07*scale,.12*scale),LEAF if i%2 else MOSS,col,1)
        leaf.rotation_euler.z=-a
        leaf.rotation_euler.x=.25


def mug(name, x, y, z, color=TEAL):
    cylinder(name+" · mug",(x,y+.11,z),.115,.22,color,decor,12)
    cylinder(name+" · coffee",(x,y+.223,z),.087,.007,OAK_DARK,decor,12,0)
    bpy.ops.mesh.primitive_torus_add(major_segments=12,minor_segments=5,major_radius=.07,minor_radius=.022,location=xyz((x+.13,y+.12,z)))
    handle=bpy.context.object
    handle.rotation_euler.x=math.pi/2
    finish(handle,name+" · handle",color,decor)


def coffee_ring(name, x, y, z, radius=.12):
    # Broken, flat stain: no transparent decals, extra materials or coplanar faces.
    vertices, faces = [], []
    for i in range(29):
        angle = i * math.tau / 32
        for r in [radius-.007, radius+.007]:
            vertices.append(xyz((x+math.cos(angle)*r,y,z+math.sin(angle)*r)))
        if i: faces.append((2*i-2,2*i-1,2*i+1,2*i))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    uv = mesh.uv_layers.new(name="Surface UV")
    for loop in mesh.loops:
        v = mesh.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = ((v.x-x)/(radius*2)+.5,(-v.y-z)/(radius*2)+.5)
    obj = bpy.data.objects.new(name,mesh)
    decor.objects.link(obj)
    finish(obj,name,OAK_DARK,decor)


def wear(name, x, y, z, width, depth, material=OAK):
    for i in range(7):
        length = rng.uniform(.10,.45)*width
        box(name+f" · worn grain {i}",(x+rng.uniform(-.22,.22)*width,y,z+rng.uniform(-.43,.43)*depth),
            (length,.0015,rng.uniform(.002,.006)),material,decor,0)


shell=collection("01 · open-front loft shell")
furniture=collection("02 · shared furniture")
vegetation=collection("03 · greenery")
decor=collection("04 · office details")
# One continuous floor, not separate decks. Dark plinth makes the cutaway legible.
box("Continuous structural floor",(0,-.245,-2.5),(33,.39,30),DARK,shell,.12)
# Long joined planks have restrained alternating grain colors.
for row in range(37):
    z=-17.08+row*.81
    for col in range(5):
        x=-13.2+col*6.6
        wood=[OAK,OAK_LIGHT,OAK_DARK][(row*7+col*3)%7%3]
        box(f"Oak floor plank {row}-{col}",(x,-.025,z),(6.57,.05,.785),wood,shell,.005)
# Front original-provider neighborhoods. Dynamic rear team rugs belong to the viewer.
for cx, color, name in [(-9,SAGE,"Machine A"),(9,RUST,"Machine B")]:
    box(name+" · woven rug",(cx,.008,.0),(12.1,.016,12.2),color,shell,.035)
    for x in [-5.83,5.83]:
        box(name+" · rug edge",(cx+x,.019,0),(.035,.005,11.84),CREAM,shell,0)
    for z in [-5.92,5.92]:
        box(name+" · rug edge",(cx,.019,z),(11.7,.005,.035),CREAM,shell,0)
    label(name+" · rug legend",name.upper(),(cx,.025,5.4),.37,CREAM,shell,False)
# Honest rear window openings between brick sill / lintel / structural posts.
box("Rear brick sill",(0,.5,-17.36),(33,1,.28),MORTAR,shell,.015)
for row in range(3):
    for col in range(43):
        x=-16.2+col*.77+(row%2)*.385
        if x>16.2: continue
        box(f"Sill brick {row}-{col}",(x,.16+row*.32,-17.19),(.72,.285,.04),BRICK,shell,.014)
box("Window lintel",(0,4.05,-17.36),(33,.3,.3),DARK,shell,.02)
for i in range(7):
    x=-16.5+i*5.5
    box(f"Rear window post {i}",(x,2.5,-17.35),(.16,3.1,.32),DARK,shell,.015)
for i in range(6):
    x=-13.75+i*5.5
    box(f"Dusk window pane {i}",(x,2.51,-17.36),(5.31,2.84,.035),GLASS,shell,.0)
    for dx in [-.88,.88]:
        box(f"Window mullion {i}-{dx}",(x+dx,2.5,-17.23),(.055,2.86,.065),DARK,shell,.003)
    box(f"Window transom {i}",(x,2.56,-17.22),(5.36,.055,.065),DARK,shell,.003)
    # Broad reflected sky stripes stay architectural, with no activity semantics.
    box(f"Window reflection {i}",(x-1.67,3.29,-17.18),(.035,.75,.018),CREAM,shell,0)
# Low side returns maintain a room boundary without hiding characters.
for side in [-1,1]:
    box(f"Side cutaway base {side}",(side*16.38,.32,-3.2),(.24,.64,28.2),CREAM,shell,.035)
    box(f"Side cutaway oak cap {side}",(side*16.38,.68,-3.2),(.29,.08,28.2),OAK_DARK,shell,.015)
    box(f"Rear side return {side}",(side*16.38,1.2,-15.1),(.24,2.4,4.4),BRICK,shell,.025)
# A raised rear sign and restrained hanging warm bulbs.
box("Studio wall sign",(0,3.45,-17.03),(7.2,.95,.10),CREAM,decor,.06)
label("Studio name","MERGE & MELLOW",(0,3.48,-16.96),.56,DARK,decor)
label("Studio subtitle","a very productive hangout",(0,3.1,-16.94),.17,DARK,decor)
# Cables run at the rear, clear of the production camera and fly-through center.
for x in [-13.3,-8,-2.7,2.7,8,13.3]:
    rod("Rear pendant cord",(x,4.02,-16.5),(x,3.22,-16.5),.014,DARK,decor,6)
    cylinder("Pendant shade",(x,3.22,-16.5),.22,.15,GOLD,decor,16)
    sphere("Pendant bulb",(x,3.07,-16.5),(.11,.12,.11),LIGHT,decor,1)
# Center coffee kitchen; no station footprints intersect these fixtures.
box("Coffee bar countertop",(0,1.05,-15.8),(4.4,.16,1.18),OAK_LIGHT,furniture,.055)
box("Coffee bar cabinet",(0,.52,-15.86),(4.25,.98,1.03),SAGE,furniture,.035)
for x in [-1.57,-.52,.52,1.57]:
    box("Coffee cabinet door",(x,.54,-15.32),(.98,.87,.035),SAGE,furniture,.015)
    box("Coffee cabinet pull",(x,.84,-15.28),(.3,.03,.035),DARK,furniture,.008)
box("Espresso machine",(-.75,1.48,-15.83),(.96,.74,.64),CREAM,decor,.07)
box("Espresso machine inset",(-.75,1.42,-15.48),(.77,.45,.04),DARK,decor,.025)
box("Espresso drip tray",(-.75,1.16,-15.4),(.82,.04,.27),DARK,decor,.01)
for x in [-.96,-.55]:
    cylinder("Espresso knob",(x,1.86,-15.8),.055,.04,DARK,decor,12)
    mug("Espresso cup",x,1.19,-15.42,CREAM)
cylinder("Cookie jar",(1.35,1.4,-15.82),.22,.55,GOLD,decor,12)
cylinder("Cookie lid",(1.35,1.69,-15.82),.25,.07,OAK_DARK,decor,12)
mug("Abandoned brew",.52,1.14,-15.45,PINK)
# Coffee conversation island and two stools.
cylinder("Cafe pedestal",(0,.48,-10.5),.17,.96,DARK,furniture,12)
cylinder("Cafe round table",(0,1.0,-10.5),.85,.12,OAK_LIGHT,furniture,24,.025)
for x in [-1.25,1.25]:
    cylinder("Cafe stool seat",(x,.64,-10.5),.34,.14,RUST,furniture,16)
    for dz in [-.17,.17]:
        for dx in [-.17,.17]:
            rod("Cafe stool leg",(x+dx,.04,-10.5+dz),(x+dx*.7,.6,-10.5+dz*.7),.033,DARK,furniture)
mug("Cafe half-finished coffee",-.32,1.07,-10.25,TEAL)
box("Cafe book",(.24,1.085,-10.6),(.52,.045,.37),PINK,decor,.01)
# Reading nook at center. Sofa faces its coffee table (+z), and a beanbag is askew.
box("Lounge woven rug",(0,.016,-2.5),(4.65,.032,6.2),GOLD,furniture,.08)
for side in [-1,1]:
    for z in [-4.65,-3.65]:
        cylinder("Sofa short foot",(side*1.45,.15,z),.08,.30,DARK,furniture,8)
box("Lounge sofa base",(0,.43,-4.15),(3.4,.45,1.42),RUST,furniture,.16)
box("Lounge sofa back",(0,.98,-4.75),(3.4,1.1,.28),RUST,furniture,.12)
for x in [-1.54,1.54]:
    box("Sofa rolled arm",(x,.78,-4.12),(.3,.8,1.42),RUST,furniture,.13)
for x in [-.94,0,.94]:
    box("Sofa cushion",(x,.72,-4.06),(.91,.19,1.05),RUST,furniture,.075)
box("Sofa throw pillow",(-1.02,1.04,-4.47),(.58,.52,.18),GOLD,decor,.09)
box("Sofa throw pillow",(.96,1.04,-4.47),(.58,.52,.18),SAGE,decor,.09)
# Coffee table and scattered domestic developer life.
box("Coffee table top",(0,.54,-2.3),(2.4,.14,1.18),OAK_DARK,furniture,.17)
for x in [-.83,.83]:
    for z in [-2.64,-1.96]:
        rod("Coffee table foot",(x,.05,z),(x,.5,z),.045,DARK,furniture)
box("Pizza box",(.52,.65,-2.29),(.75,.08,.67),CREAM,decor,.02)
label("Pizza box printing","MERGE FUEL",(.52,.696,-2.29),.095,RUST,decor,False)
mug("Sofa coffee",-.64,.62,-2.17,TEAL)
box("Paperback stack",(-.13,.65,-2.39),(.44,.08,.6),PINK,decor,.015)
box("Paperback top",(-.1,.71,-2.34),(.44,.035,.6),SAGE,decor,.01)
sphere("Beanbag",(1.08,.46,.35),(.76,.46,.88),SAGE,furniture,2)
sphere("Beanbag upper cushion",(1.14,.77,.06),(.61,.42,.47),SAGE,furniture,2)
# A tiny sleeping office cat, sculpted from simple matte forms, beside the sofa.
sphere("Office cat curled body",(-1.4,.27,-.2),(.42,.25,.31),CREAM,decor,2)
sphere("Office cat head",(-1.64,.41,-.1),(.2,.2,.2),CREAM,decor,1)
for x in [-1.76,-1.51]:
    bpy.ops.mesh.primitive_cone_add(vertices=4,radius1=.10,depth=.16,location=xyz((x,.6,-.1)))
    finish(bpy.context.object,"Office cat ear",CREAM,decor)
rod("Office cat tucked tail",(-1.17,.2,-.42),(-1.02,.25,-.09),.085,CREAM,decor,8)
# controller is the sole controller, with a visible actual laptop desk. Runtime adds its work lamp.
box("controller rug",(0,.018,9.1),(5.0,.035,4.0),TEAL,furniture,.055)
box("controller desktop",(0,1.0,9.65),(3.0,.12,1.4),OAK_LIGHT,furniture,.055)
for x in [-1.28,1.28]:
    for z in [9.13,10.17]:
        rod("controller desk leg",(x,.04,z),(x,.95,z),.055,DARK,furniture)
box("controller laptop base",(-.25,1.09,9.72),(1.06,.045,.71),DARK,decor,.025)
box("controller laptop keyboard",(-.25,1.118,9.63),(.88,.008,.36),SAGE,decor,.008)
laptop=box("controller laptop screen",(-.25,1.45,10.04),(1.06,.68,.05),DARK,decor,.025)
laptop.rotation_euler.x=math.radians(-8)
box("controller laptop asleep display",(-.25,1.46,10.001),(.93,.55,.009),BLACK,decor,.01)
box("controller desk notepad",(-1.0,1.075,9.58),(.35,.027,.45),CREAM,decor,.01)
mug("controller mug",.48,1.06,9.86,CREAM)
# Empty chair makes the laptop's role clear without inventing a controller avatar.
cylinder("controller chair base",(0,.15,8.25),.45,.09,DARK,furniture,5)
cylinder("controller chair post",(0,.42,8.25),.075,.54,DARK,furniture,10)
box("controller chair seat",(0,.71,8.25),(.83,.16,.76),SAGE,furniture,.12)
box("controller chair back",(0,1.1,7.91),(.83,.83,.16),SAGE,furniture,.12)
# Front left and right arrival corners: tall plants and restrained wall-free signs.
for name,x,z,s in [
    ("Rear left monstera",-15.6,-16,1.25),("Rear right monstera",15.6,-16,1.2),
    ("Side left fern",-15.5,-6.9,1.1),("Side right fern",15.5,-6.9,1.0),
    ("Entry left fern",-14.6,10.7,1.3),("Entry right fern",14.6,10.7,1.3),
    ("Coffee plant",2.3,-15.6,.75),("Lounge plant",-2.0,-5.4,.9),
    ("controller fern",2.7,9.9,.85),
]:
    plant(name,x,z,s)
# Front lounge wings balance the primary stations' reserved footprints.
for cx,tint in [(-9,SAGE),(9,RUST)]:
    box("Low storage bench",(cx,.44,9.5),(5.1,.88,.78),OAK_DARK,furniture,.04)
    for i in range(4):
        x=cx-1.9+i*1.27
        box("Storage cubby front",(x,.45,9.92),(1.15,.69,.035),CREAM,furniture,.012)
        box("Storage cubby pull",(x,.56,9.96),(.22,.032,.02),DARK,furniture,.004)
    box("Bench cushion",(cx,.94,9.5),(4.9,.15,.74),tint,furniture,.07)
# Freestanding noticeboard at left rear circulation gap.
for x in [-14.7,-13.3]:
    rod("Noticeboard support",(x,.04,-8),(x,2.12,-8),.035,DARK,decor)
box("Noticeboard frame",(-14,1.83,-8),(1.75,1.15,.09),OAK_DARK,decor,.03)
box("Noticeboard cork",(-14,1.83,-7.945),(1.6,1.0,.016),CORK,decor,.01)
for x,y,word in [(-14.36,2.03,"SHIP"),(-13.69,2.04,"NAP"),(-14.04,1.59,"REPEAT")]:
    box("Noticeboard note",(x,y,-7.925),(.56,.3,.008),CREAM,decor,.005)
    label("Noticeboard note text",word,(x,y,-7.917),.095,DARK,decor)

# Lived-in details remain on furniture or behind the rear walking boundary.
# The owner's heels occupy x=-1/.58, z=9.015; this desk's additions stay at z>=9.4.
wear("controller desktop patina",0,1.061,9.87,2.8,.66)
wear("Coffee counter patina",0,1.131,-15.8,4.1,1.0)
wear("Lounge table patina",0,.611,-2.3,2.1,.96,OAK)
coffee_ring("controller mug stain",.49,1.063,9.87,.14)
coffee_ring("Coffee counter stain",.63,1.133,-15.55,.13)
coffee_ring("Cafe old coffee ring",.35,1.063,-10.18,.115)
coffee_ring("Lounge coffee ring",-.65,.613,-2.18,.14)
# Notepad ink and an uncapped pencil; both lie on the existing notebook.
for i in range(5):
    box("controller notepad handwriting",(-1.02,1.090,9.44+i*.055),(.22 if i%2 else .17,.002,.007),SAGE,decor,0)
rod("controller desk pencil",(-1.21,1.074,9.42),(-1.16,1.074,9.78),.012,GOLD,decor,6)
rod("controller pencil graphite",(-1.16,1.074,9.78),(-1.155,1.074,9.815),.006,DARK,decor,6)
box("controller taped reminder",(.1,1.064,10.23),(.22,.006,.13),GOLD,decor,.003)
box("controller reminder tape",(.1,1.069,10.29),(.1,.004,.045),CREAM,decor,0)
# Cables are clipped to the rear underside, not draped into any walking lane.
for name, points in [
    ("controller power lead",[(-.79,1.09,9.98),(-.91,1.07,10.22),(-1.05,.86,10.22),(-1.28,.78,10.17),(-1.28,.22,10.17)]),
    ("Coffee machine lead",[(-1.22,1.3,-16.08),(-1.35,1.15,-16.22),(-1.35,.75,-16.22),(-1.8,.75,-16.22)]),
]:
    for i,(a,b) in enumerate(zip(points,points[1:])):
        rod(name+f" · segment {i}",a,b,.015,DARK,decor,8)
for x in [-1.28,-1.05]:
    box("Desk cable clip",(x,.84,10.20),(.045,.08,.05),CREAM,decor,.004)
# A compact industrial back rack lives wholly over the existing coffee cabinet.
for x in [-1.82,1.82]:
    rod("Coffee rack upright",(x,1.13,-16.21),(x,2.58,-16.21),.025,DARK,decor)
for y in [2.05,2.52]:
    box("Coffee rack shelf",(0,y,-16.18),(3.84,.055,.30),OAK_DARK,decor,.012)
    for x in [-1.82,1.82]:
        rod("Coffee rack diagonal brace",(x,y-.22,-16.23),(x,y,-16.04),.018,DARK,decor,6)
for i in range(6):
    x=-1.48+i*.17
    box("Coffee rack recipe book",(x,2.25,-16.15),(.12,.34+(i%2)*.06,.23),[CREAM,SAGE,RUST][i%3],decor,.007)
    box("Recipe book spine band",(x,2.22,-16.025),(.085,.035,.007),GOLD,decor,0)
for x,color in [(.48,CREAM),(.9,TEAL),(1.32,RUST)]:
    cylinder("Coffee rack canister",(x,2.22,-16.16),.13,.28,color,decor,12,.01)
    cylinder("Canister wooden lid",(x,2.37,-16.16),.14,.025,OAK,decor,12,.004)
    box("Canister paper label",(x,2.22,-16.025),(.13,.11,.009),WHITE,decor,.003)
for x in [-1.42,-1.02,.92,1.35]:
    box("Spare coffee bag",(x,2.75,-16.18),(.28,.4,.24),OAK,decor,.025)
    box("Coffee bag folded seal",(x,2.96,-16.18),(.28,.04,.04),OAK_DARK,decor,.008)
    box("Coffee bag label",(x,2.74,-16.052),(.16,.18,.008),CREAM,decor,.003)
label("Coffee bag stamp","BEANS",(-1.42,2.75,-16.043),.045,DARK,decor)
# A marked-up corkboard and mismatched bits of masking tape, not live status.
for x,y in [(-14.36,2.03),(-13.69,2.04),(-14.04,1.59)]:
    sphere("Noticeboard thumbtack",(x,y+.12,-7.919),(.026,.026,.012),RUST,decor)
    tape=box("Noticeboard masking tape",(x-.17,y+.15,-7.908),(.17,.065,.005),WHITE,decor,0)
    tape.rotation_euler.y=.17
for i in range(9):
    box("Corkboard pinhole",(-14.66+(i%3)*.61,1.46+(i//3)*.35,-7.932),(.012,.012,.002),OAK_DARK,decor,0)
# Upholstery seams and a draped throw add scale without altering the sofa bounds.
for x in [-.94,0,.94]:
    rod("Sofa cushion stitched front",(x-.37,.785,-3.56),(x+.37,.785,-3.56),.009,OAK_DARK,decor,6)
box("Sofa folded throw top",(-1.0,1.542,-4.75),(.56,.025,.27),CREAM,decor,.012)
box("Sofa draped throw",(-1.0,1.21,-4.598),(.56,.64,.025),CREAM,decor,.015)
for x in [-1.19,-1.1,-.91,-.82]:
    box("Throw woven stripe",(x,1.21,-4.581),(.035,.60,.004),SAGE,decor,0)
# Index labels and scuffed edges on the existing storage benches.
for cx in [-9,9]:
    for i in range(4):
        x=cx-1.9+i*1.27
        box("Storage index card",(x,.70,9.944),(.26,.11,.008),WHITE,decor,.003)
        label("Storage drawer number",str(i+1),(x,.70,9.952),.07,OAK_DARK,decor)
    box("Bench worn front edge",(cx,.865,9.886),(4.6,.018,.009),OAK,decor,.003)
# Rear services sit behind z=-17.1, the navigation boundary, and add no lights.
rod("Rear electrical conduit",(-15.8,.88,-17.205),(15.8,.88,-17.205),.021,DARK,shell)
for x in [-11,11]:
    rod("Rear conduit riser",(x,.88,-17.205),(x,3.85,-17.205),.021,DARK,shell)
    box("Rear junction box",(x,.86,-17.2),(.22,.23,.08),DARK,shell,.015)
    box("Junction service plate",(x,.86,-17.153),(.16,.16,.008),OAK_DARK,shell,.004)
for x in [-16.5,-11,-5.5,5.5,11,16.5]:
    for y in [1.12,3.85]:
        box("Window steel collar",(x,y,-17.18),(.24,.19,.035),DARK,shell,.008)
        for dx in [-.075,.075]:
            sphere("Window collar rivet",(x+dx,y,-17.155),(.018,.018,.012),OAK_DARK,shell)
# No full-height ceiling: pendant-like fixtures are attached to the actual rear lintel.
# Runtime routing rises above low cubicle walls and retains real node positions.
layout=json.loads((PUBLIC/"studio-layout.json").read_text())
layout["theme"]="merge-and-mellow-office"
layout["version"]=2
for node in layout["nodes"].values(): node["position"][1]=.04
layout["bounds"]={"min":[-16.65,-.44,-17.51],"max":[16.65,4.2,12.5]}
layout["controllerLamp"]={"position":[.95,1.06,9.8]}
layout["reservedStationFootprint"]={"halfWidth":1.45,"halfDepth":1.4,"maxHeight":2.3}
layout["camera"]={"position":[30,30,37],"target":[0,.6,-2.5]}
# Presentation only; none of these Blender lights is exported into live runtime.
lighting=collection("Render only · lights and camera")
def area(name,position,power,color,size,target=(0,0,-2.5)):
    d=bpy.data.lights.new(name,"AREA")
    d.energy=power
    d.color=rgb(color)
    d.shape="DISK"
    d.size=size
    o=bpy.data.objects.new(name,d)
    lighting.objects.link(o)
    o.location=xyz(position)
    o.rotation_euler=(Vector(xyz(target))-o.location).to_track_quat("-Z","Y").to_euler()
area("Warm afternoon key",(-8,22,8),6600,"#FFE1B3",18)
area("Cool window fill",(5,13,-18),4800,"#B2DFE2",16)
area("Soft entry fill",(18,13,16),4000,"#FFF1DC",16)
camdata=bpy.data.cameras.new("Office production camera")
camera=bpy.data.objects.new("Office production camera",camdata)
lighting.objects.link(camera)
camera.location=xyz((31,33,38))
camera.rotation_euler=(Vector(xyz((0,0,-2.5)))-camera.location).to_track_quat("-Z","Y").to_euler()
camdata.type="ORTHO"
camdata.ortho_scale=50
scene=bpy.context.scene
scene.camera=camera
scene.world.use_nodes=True
scene.world.node_tree.nodes.get("Background").inputs["Color"].default_value=(.11,.14,.15,1)
scene.world.node_tree.nodes.get("Background").inputs["Strength"].default_value=.4
scene.render.engine="CYCLES"
scene.cycles.samples=24
scene.cycles.use_denoising=True
scene.render.resolution_x=1800
scene.render.resolution_y=1300
scene.render.resolution_percentage=100
scene.view_settings.view_transform="AgX"
scene.render.image_settings.file_format="PNG"
scene.render.filepath=str(HERE/"office-preview.png")
meshes=[o for o in scene.objects if o.type=="MESH"]
triangles=0
for obj in meshes:
    obj.data.calc_loop_triangles()
    triangles+=len(obj.data.loop_triangles)
assert triangles<100000,triangles
layout["meshTriangles"]=triangles
layout["meshObjects"]=len(meshes)
(PUBLIC/"office-layout.json").write_text(json.dumps(layout,indent=2)+"\n")
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"office.blend"),compress=True)
# Keep editable per-part .blend source, but batch meshes by shared material for runtime.
export_col=collection("Runtime batch · temporary")
by_mat={}
for obj in meshes:
    duplicate=obj.copy()
    duplicate.data=obj.data.copy()
    export_col.objects.link(duplicate)
    by_mat.setdefault(duplicate.data.materials[0].name,[]).append(duplicate)
export=[]
for name,objects in by_mat.items():
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects: obj.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    bpy.ops.object.join()
    merged=bpy.context.object
    merged.name="Office · "+name
    export.append(merged)
bpy.ops.object.select_all(action="DESELECT")
for obj in export: obj.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(PUBLIC/"office.glb"),export_format="GLB",use_selection=True,
                          export_apply=True,export_yup=True,export_cameras=False,export_lights=False,
                          export_materials="EXPORT",export_extras=True)
# Bounds computed from actual vertices in original authored meshes.
verts=[obj.matrix_world@v.co for obj in meshes for v in obj.data.vertices]
bounds={"min":[min(v.x for v in verts),min(v.z for v in verts),-max(v.y for v in verts)],
        "max":[max(v.x for v in verts),max(v.z for v in verts),-min(v.y for v in verts)]}
audit={"meshObjects":len(meshes),"triangles":triangles,"runtimeMeshes":len(export),
       "glbBytes":(PUBLIC/"office.glb").stat().st_size,"bounds":bounds,
       "stationGroundY":.04,"dynamicCharactersIncluded":False,"activityIncluded":False}
print("OFFICE_ASSET_AUDIT "+json.dumps(audit))
for obj in export: bpy.data.objects.remove(obj,do_unlink=True)
bpy.data.collections.remove(export_col)
if "--render" in sys.argv: bpy.ops.render.render(write_still=True)
