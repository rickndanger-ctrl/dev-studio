import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createResidentCharacter } from "../src/resident-character.js";

function pose(resident) {
  const values = [];
  resident.group.traverse((object) => {
    values.push(...object.position, ...object.quaternion, ...object.scale);
    if (object.material) values.push(object.material.opacity);
  });
  return values;
}

test("the local resident stays inside its reserved nook throughout a full sleep cycle", () => {
  const resident = createResidentCharacter({ seed: "alpha:local" });
  let meshes = 0;
  resident.group.traverse((object) => {
    if (object.isMesh) meshes++;
    assert.ok(!object.isLight, "local residents do not add scene lights");
  });
  assert.ok(meshes <= 35, `mesh budget: ${meshes}`);
  const bounds = new THREE.Box3();
  for (let frame = 0; frame <= 350; frame++) {
    resident.update({ time: frame * 0.1, delta: 0.1, intensity: 1.6 });
    bounds.setFromObject(resident.group);
    assert.ok(bounds.min.x >= resident.footprint.minX);
    assert.ok(bounds.max.x <= resident.footprint.maxX);
    assert.ok(bounds.min.z >= resident.footprint.minZ);
    assert.ok(bounds.max.z <= resident.footprint.maxZ);
    assert.ok(bounds.min.y >= -0.001);
    assert.ok(bounds.max.y < resident.labelHeight);
    assert.ok(pose(resident).every(Number.isFinite));
  }
});

test("observed work switches to the floor laptop immediately while motion is paused", () => {
  const resident = createResidentCharacter({ seed: "alpha:local" });
  const work = resident.group.getObjectByName("resident-floor-work");
  const head = resident.group.getObjectByName("resident-head");
  const blanket = resident.group.getObjectByName("resident-blanket");
  assert.equal(work.visible, false);
  resident.update({ working: true, motion: false });
  assert.equal(work.visible, true);
  assert.equal(head.visible, false);
  assert.equal(resident.group.getObjectByName("sleepy-sock").visible, false);
  assert.equal(
    resident.group.getObjectByName("resident-snooze-0").visible,
    false,
  );
  assert.equal(blanket.scale.y, 0.32);
  const frozen = pose(resident);
  resident.update({ working: true, motion: false, delta: 300, intensity: 1.6 });
  assert.deepEqual(pose(resident), frozen);
  resident.update({ working: false, motion: false });
  assert.equal(work.visible, false);
  assert.equal(head.visible, true);
  assert.equal(blanket.scale.y, 1);
});

test("floor work visibly types, fits both mirrored nooks and needs an explicit activity flag", () => {
  for (const floorSide of [-1, 1]) {
    const resident = createResidentCharacter({
      seed: `mini:${floorSide}`,
      floorSide,
    });
    const arm = resident.group.getObjectByName("resident-typing-arm-1");
    const work = resident.group.getObjectByName("resident-floor-work");
    const bounds = new THREE.Box3();
    let low = Infinity,
      high = -Infinity;
    for (let frame = 0; frame < 120; frame++) {
      resident.update({ working: true, delta: 0.05, intensity: 1.6 });
      low = Math.min(low, arm.rotation.x);
      high = Math.max(high, arm.rotation.x);
      bounds.setFromObject(resident.group);
      assert.ok(bounds.min.x >= resident.footprint.minX);
      assert.ok(bounds.max.x <= resident.footprint.maxX);
      assert.ok(bounds.min.z >= resident.footprint.minZ);
      assert.ok(bounds.max.z <= resident.footprint.maxZ);
      assert.ok(bounds.min.y >= -0.001);
      assert.ok(bounds.max.y < resident.labelHeight);
    }
    assert.ok(high - low > 0.1, "hands alternate over the laptop keyboard");
    assert.equal(work.position.x, floorSide * 1.15);
    assert.deepEqual(resident.labelOffsets.working, [
      floorSide * 1.15,
      1.65,
      0.25,
    ]);
    resident.update({ loaded: true, status: "working", delta: 0.1 });
    assert.equal(
      work.visible,
      false,
      "loaded/status fields cannot invent local inference",
    );
  }
});

test("blanket breathing and occasional sock wiggles leave the furniture anchored", () => {
  const resident = createResidentCharacter({ seed: "beta:local" });
  const cot = resident.group.getObjectByName("resident-cot");
  const cotPosition = cot.position.toArray();
  const blanket = resident.group.getObjectByName("resident-blanket");
  const foot = resident.group.getObjectByName("sleepy-sock");
  let low = Infinity,
    high = -Infinity,
    maxWiggle = 0;
  for (let frame = 0; frame < 200; frame++) {
    resident.update({ delta: 0.1, intensity: 1 });
    low = Math.min(low, blanket.position.y);
    high = Math.max(high, blanket.position.y);
    maxWiggle = Math.max(maxWiggle, Math.abs(foot.rotation.x));
    assert.deepEqual(cot.position.toArray(), cotPosition);
  }
  assert.ok(high - low > 0.017, "blanket visibly breathes");
  assert.ok(high - low < 0.025, "sleep movement remains subtle");
  assert.ok(maxWiggle > 0.05, "resident occasionally wiggles a sock");
});

test("motion off freezes every transform and opacity, then resumes without catch-up", () => {
  const resident = createResidentCharacter({ seed: "alpha:local" });
  const reference = createResidentCharacter({ seed: "alpha:local" });
  for (const figure of [resident, reference])
    figure.update({ time: 1, delta: 0.1 });
  const frozen = pose(resident);
  for (let frame = 0; frame < 50; frame++) {
    resident.update({
      time: 100 + frame,
      delta: 9,
      motion: false,
      intensity: 1.6,
    });
    assert.deepEqual(pose(resident), frozen);
  }
  resident.update({ time: 150, delta: 0.02, motion: true });
  reference.update({ time: 1.02, delta: 0.02, motion: true });
  assert.deepEqual(pose(resident), pose(reference));
});

test("residents have deterministic individual phases and tolerate missing or invalid timing", () => {
  const resident = createResidentCharacter({ seed: "alpha:local" });
  const same = createResidentCharacter({ seed: "alpha:local" });
  const other = createResidentCharacter({ seed: "beta:local" });
  assert.deepEqual(pose(resident), pose(same));
  assert.notDeepEqual(pose(resident), pose(other));
  for (const input of [
    {},
    { time: NaN, delta: Infinity, intensity: NaN },
    { time: 1000000 },
    { time: -50, delta: -5 },
  ]) {
    resident.update(input);
    assert.ok(pose(resident).every(Number.isFinite));
  }
  assert.equal(resident.group.getObjectByName("status-light"), undefined);
  assert.equal(resident.group.getObjectByName("screen-activity"), undefined);
});
