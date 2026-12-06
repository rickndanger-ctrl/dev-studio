import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { applyOfficeFinishes } from "../src/office-finishes.js";

const material = (name) =>
  Object.assign(new THREE.MeshStandardMaterial({ color: 0xad8054 }), { name });
function group(...materials) {
  const root = new THREE.Group();
  for (const mat of materials)
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
  return root;
}

test("surface maps share ownership, release once, and leave authored colors intact", () => {
  const oak = material("Oak · honey"),
    edge = material("Oak · cubicle edge");
  const root = group(oak, oak, edge);
  const color = oak.color.clone();
  assert.deepEqual(applyOfficeFinishes(root, { anisotropy: 16 }), {
    materials: 2,
    textures: 2,
  });
  assert.deepEqual(oak.color, color);
  assert.equal(oak.map, edge.map);
  assert.equal(oak.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(oak.bumpMap.colorSpace, THREE.NoColorSpace);
  assert.equal(oak.map.anisotropy, 4);
  let disposed = 0;
  oak.map.addEventListener("dispose", () => disposed++);
  oak.bumpMap.addEventListener("dispose", () => disposed++);
  oak.dispose();
  oak.dispose();
  assert.equal(disposed, 0);
  edge.dispose();
  edge.dispose();
  assert.equal(disposed, 2);
});

test("finishes do not overwrite authored maps, lamps, skin or non-UV surfaces", () => {
  const authored = material("Oak · textured"),
    lamp = material("Bulbs · warm"),
    skin = material("skin"),
    noUV = material("Oak · no UV");
  const original = new THREE.Texture();
  authored.normalMap = original;
  const root = group(authored, lamp, skin, noUV);
  root.children[3].geometry.deleteAttribute("uv");
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), noUV));
  assert.deepEqual(applyOfficeFinishes(root), { materials: 0, textures: 0 });
  assert.equal(authored.normalMap, original);
  for (const mat of [authored, lamp, skin, noUV]) assert.equal(mat.map, null);
});

test("repeated application keeps textures stable and families distinct", () => {
  const wood = material("Oak · honey"),
    fabric = material("Upholstery · sage");
  const root = group(wood, fabric);
  assert.deepEqual(applyOfficeFinishes(root), { materials: 2, textures: 4 });
  const map = wood.map;
  assert.notEqual(wood.map, fabric.map);
  assert.deepEqual(applyOfficeFinishes(root), { materials: 0, textures: 0 });
  assert.equal(wood.map, map);
  assert.equal(root.children.length, 2);
});
