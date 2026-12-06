# Current office scene

`office.blend` is the editable source for the current cutaway developer office.
It includes an oak floor, brick and loft windows, team carpets, plants, a coffee
bar, lounge, and controller desk. Agent cubicles, characters, and activity lamps are
supplied by the browser so they remain tied to actual session identities.

Rebuild locally:

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python visualization/blender/build_office.py -- --render
```

This writes `office.blend`, `office-preview.png`, `../public/office.glb`, and
`../public/office-layout.json`. Static parts are combined by material only for the
runtime export. The original per-part Blender source stays editable. The preview
is an architectural render, not live telemetry. No external asset services are used.

The layout supplies agent ground positions and the controller lamp attachment position.
Keep those attachment points synchronized with the modeled furniture.

---

# Dev Studio observatory

`dev-studio.blend` is the editable source for the two machine decks and controller control
station. It contains 402 named parts, organized into machine, walkway, controller,
and presentation collections. The stage is deliberately open so live agents and
message routes remain visible from above and at desk level.

Build with the installed Blender:

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python visualization/blender/build_scene.py -- --render
```

The script writes `dev-studio.blend`, `preview.png`, `../public/studio.glb`, and
`../public/studio-layout.json`. Omit `-- --render` to skip the preview. It does not
read studio telemetry, start an agent, or call a network service.

The source retains separate manufactured parts. The runtime GLB combines these
parts by material into nine meshes, avoiding hundreds of draw calls while keeping
the editable source intact. It has 78,112 triangles, nine materials, no textures,
no external resources, and no baked camera or lights. Browser lighting supplies
the final interactive appearance.

Layout coordinates use the glTF/Three convention: X right, Y up, Z forward. Each
node position is the top of its station pad, intended for avatar feet. The Blender
script converts these to Z up before construction. The static model contains no
agent bodies, activity indicators, or moving message paths; those belong to the
live browser layer. The controller bridges represent physical composition, not evidence
that messages have traversed that link.

`preview.png` is a rendered architectural preview, not a screenshot of live data.
The preview was inspected after generation; the diagonal controller walkways were
adjusted to meet the actual octagonal hulls instead of their bounding rectangles.
