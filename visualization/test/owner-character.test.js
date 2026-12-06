import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createOwnerCharacter } from "../src/owner-character.js";
import { createDeskLamp } from "../src/agent-character.js";

function sample(owner) {
  const values = [];
  owner.group.traverse((object) =>
    values.push(
      ...object.position,
      ...object.quaternion,
      ...object.scale,
      object.visible,
    ),
  );
  return values;
}

test("owner has two recognizable outfits, coffee, no duplicate chair and a bounded mesh budget", () => {
  const owner = createOwnerCharacter();
  assert.deepEqual(owner.placement, [0, 0, 8.25]);
  assert.equal(owner.getOutfit(), "photo");
  assert.ok(owner.group.getObjectByName("owner-short-hair").visible);
  assert.ok(owner.group.getObjectByName("owner-pocket-square").visible);
  assert.equal(
    owner.group.getObjectByName("owner-jacket").material.map.name,
    "owner-blue-gray-plaid",
  );
  assert.ok(owner.group.getObjectByName("owner-coffee"));
  let meshes = 0;
  owner.group.traverse((object) => {
    if (object.isMesh) meshes++;
    assert.ok(!object.isLight);
    assert.ok(!/chair|desk|laptop/i.test(object.name));
  });
  assert.ok(meshes <= 50, `${meshes} meshes`);
  assert.ok(owner.setOutfit("dude"));
  assert.equal(owner.getOutfit(), "dude");
  assert.ok(owner.group.getObjectByName("owner-arnold-cap").visible);
  assert.equal(
    owner.group.getObjectByName("owner-pocket-square").visible,
    false,
  );
  assert.equal(
    owner.group.getObjectByName("owner-jacket").material.map.name,
    "owner-dude-cardigan",
  );
  assert.ok(
    owner.group.getObjectByName("owner-glasses-lens-1").material.opacity < 0.4,
  );
  assert.equal(owner.setOutfit("not-an-outfit"), false);
  assert.equal(owner.getOutfit(), "dude");
});

test("both outfits keep heels on the real authored desk and clear laptop, pad, mug and lamp", async () => {
  const bytes = readFileSync(new URL("../public/office.glb", import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  scene.updateMatrixWorld(true);
  const owner = createOwnerCharacter();
  owner.group.position.fromArray(owner.placement);
  const lamp = createDeskLamp({ shadeColor: 0xc6804f });
  lamp.group.position.set(0.95, 1.06, 9.8);
  lamp.group.updateMatrixWorld(true);
  // The shader's tabletop light pool is illumination, not solid lamp hardware.
  const lampBounds = new THREE.Box3();
  for (const name of ["lamp-hardware", "lamp-bulb", "lamp-work-rim"])
    lampBounds.union(
      new THREE.Box3().setFromObject(lamp.group.getObjectByName(name), true),
    );
  const fixtures = [
    new THREE.Box3(
      new THREE.Vector3(-0.78, 1.067, 9.365),
      new THREE.Vector3(0.28, 1.82, 10.12),
    ),
    new THREE.Box3(
      new THREE.Vector3(-1.175, 1.061, 9.355),
      new THREE.Vector3(-0.825, 1.089, 9.805),
    ),
    new THREE.Box3(
      new THREE.Vector3(0.36, 1.06, 9.74),
      new THREE.Vector3(0.65, 1.4, 10.0),
    ),
    lampBounds,
  ];
  const ray = new THREE.Raycaster(
    new THREE.Vector3(),
    new THREE.Vector3(0, -1, 0),
  );
  for (const x of owner.contacts.shoeCentersX) {
    ray.ray.origin.set(x, 2.5, owner.contacts.heelZ);
    const hit = ray.intersectObject(scene, true)[0];
    assert.ok(hit, "real GLB supports the heel");
    assert.ok(Math.abs(hit.point.y - owner.contacts.deskTopY) < 1e-6);
  }
  ray.ray.origin.set(0, 0.9, 8.25);
  assert.ok(
    Math.abs(
      ray.intersectObject(scene, true)[0].point.y - owner.contacts.seatY,
    ) < 1e-6,
    "pelvis height matches the existing chair seat",
  );
  const bounds = new THREE.Box3(),
    heel = new THREE.Vector3();
  for (const outfit of ["photo", "dude"]) {
    owner.setOutfit(outfit);
    for (let frame = 0; frame < 520; frame++) {
      owner.update({ delta: 0.05, intensity: 1.6 });
      owner.group.updateMatrixWorld(true);
      for (const side of [-1, 1]) {
        const foot = owner.group.getObjectByName(`owner-foot-${side}`);
        heel.set(0, 0, 0).applyMatrix4(foot.matrixWorld);
        assert.ok(
          Math.abs(heel.y - 1.061) < 1e-9,
          "heels remain1mm above desk without sinking or floating",
        );
        assert.ok(Math.abs(heel.z - 9.015) < 1e-9);
        bounds.setFromObject(foot, true);
        assert.ok(
          bounds.min.y >= 1.0609,
          "toe wiggles never penetrate the desk",
        );
        assert.ok(
          bounds.min.z >= 8.95 && bounds.max.z < 9.355,
          "entire shoe stays on clear front desktop",
        );
        assert.ok(
          side < 0 ? bounds.max.x < -0.78 : bounds.min.x > 0.28,
          "feet flank the laptop",
        );
        for (const fixture of fixtures)
          assert.equal(
            bounds.intersectsBox(fixture),
            false,
            "shoes clear tabletop fixtures",
          );
      }
    }
  }
});

test("owner sips coffee and glances around within declared bounds", () => {
  const owner = createOwnerCharacter();
  const hand = owner.group.getObjectByName("owner-hand-1"),
    head = owner.group.getObjectByName("owner-head");
  const bounds = new THREE.Box3();
  let lowHand = Infinity,
    highHand = -Infinity,
    lowHead = Infinity,
    highHead = -Infinity;
  for (const outfit of ["photo", "dude"]) {
    owner.setOutfit(outfit);
    for (let frame = 0; frame < 520; frame++) {
      owner.update({
        delta: 0.05,
        intensity: 1.6,
        fresh: false,
        working: false,
      });
      lowHand = Math.min(lowHand, hand.position.y);
      highHand = Math.max(highHand, hand.position.y);
      lowHead = Math.min(lowHead, head.rotation.y);
      highHead = Math.max(highHead, head.rotation.y);
      bounds.setFromObject(owner.group, true);
      assert.ok(
        bounds.min.x >= owner.footprint.minX &&
          bounds.max.x <= owner.footprint.maxX,
      );
      assert.ok(
        bounds.min.z >= owner.footprint.minZ &&
          bounds.max.z <= owner.footprint.maxZ,
      );
      assert.ok(bounds.max.y < 2.25 && bounds.min.y > 0.77);
      assert.ok(
        sample(owner)
          .filter((value) => typeof value === "number")
          .every(Number.isFinite),
      );
    }
  }
  assert.ok(highHand - lowHand > 0.3, "coffee hand reaches the face for a sip");
  assert.ok(highHead - lowHead > 0.8, "owner looks around the office");
});

test("motion pause holds the exact decorative pose and resumes without catch-up", () => {
  const owner = createOwnerCharacter(),
    reference = createOwnerCharacter();
  for (const figure of [owner, reference])
    for (let frame = 0; frame < 75; frame++)
      figure.update({ time: frame * 0.05, delta: 0.05 });
  const held = sample(owner);
  for (let frame = 0; frame < 30; frame++) {
    owner.update({
      time: 1000 + frame,
      delta: 100,
      motion: false,
      intensity: 1.6,
    });
    assert.deepEqual(sample(owner), held);
  }
  owner.update({ time: 1031, delta: 0.02 });
  reference.update({ delta: 0.02 });
  assert.deepEqual(sample(owner), sample(reference));
  owner.update({ motion: false, outfit: "dude" });
  assert.equal(
    owner.getOutfit(),
    "dude",
    "outfit switch remains available while motion is paused",
  );
});

test("label follows the moving head in owner-local coordinates", () => {
  const owner = createOwnerCharacter();
  owner.group.position.set(10, 3, 20);
  owner.group.rotation.y = 0.8;
  const head = owner.group.getObjectByName("owner-head"),
    expected = new THREE.Vector3(),
    point = new THREE.Vector3();
  for (const outfit of ["photo", "dude"]) {
    owner.setOutfit(outfit);
    for (let frame = 0; frame < 60; frame++) {
      owner.update({ delta: 0.1 });
      owner.group.updateMatrixWorld(true);
      expected
        .set(0, outfit === "dude" ? 0.48 : 0.41, 0)
        .applyMatrix4(head.matrixWorld);
      owner.group.worldToLocal(expected);
      assert.equal(owner.getLabelPoint(point), point);
      assert.ok(point.distanceTo(expected) < 1e-9);
    }
  }
});

test("cleanup releases active and alternate outfit textures exactly once", () => {
  const owner = createOwnerCharacter(),
    jacket = owner.group.getObjectByName("owner-jacket").material;
  const photo = jacket.map;
  owner.setOutfit("dude");
  const dude = jacket.map;
  const lettering =
    owner.group.getObjectByName("arnold-lettering").material.map;
  const calls = [0, 0, 0];
  [photo, dude, lettering].forEach((texture, index) =>
    texture.addEventListener("dispose", () => calls[index]++),
  );
  const materials = new Set();
  owner.group.traverse((object) => {
    if (object.material) materials.add(object.material);
  });
  for (const material of materials) material.dispose();
  assert.deepEqual(calls, [1, 1, 1]);
  for (const material of materials) material.dispose();
  assert.deepEqual(calls, [1, 1, 1]);
});
