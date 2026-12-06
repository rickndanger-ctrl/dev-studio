import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createJevCharacter } from "../src/jev-character.js";

function pose(jev) {
  const values = [];
  jev.group.traverse((o) =>
    values.push([
      o.name,
      ...o.position.toArray(),
      ...o.rotation.toArray(),
      o.visible,
    ]),
  );
  return values;
}
function puffsOf(jev) {
  const puffs = [];
  jev.group.getObjectByName("jev-smoke").traverse((o) => {
    if (o.isSprite) puffs.push(o);
  });
  return puffs;
}
function advance(jev, seconds) {
  for (let frame = 1; frame <= Math.round(seconds * 60); frame++)
    jev.update({ time: frame / 60, delta: 1 / 60, fresh: true });
  jev.group.updateMatrixWorld(true);
}
function renderedPose(jev) {
  jev.group.updateMatrixWorld(true);
  const result = [];
  jev.group.traverse((o) =>
    result.push([
      o.name,
      ...o.matrixWorld.elements,
      o.visible,
      o.material?.opacity,
      o.material?.rotation,
      o.material?.emissiveIntensity,
    ]),
  );
  return result;
}

test("JEV is a seated office colleague with paper and a fixed chair base", () => {
  const jev = createJevCharacter();
  for (const name of [
    "jev-avatar",
    "jev-chair-base",
    "chair-seat",
    "chair-back",
    "face",
    "glasses-bridge",
    "jev-shirt",
    "jev-long-locs",
    "jev-knitted-tam",
    "jev-cigar",
    "jev-folding-plane",
  ])
    assert.ok(jev.group.getObjectByName(name), name);
  let meshes = 0,
    sprites = 0;
  jev.group.traverse((o) => {
    if (o.isMesh) meshes++;
    if (o.isSprite) sprites++;
    assert.ok(!o.isLight);
  });
  assert.ok(meshes <= 65, `${meshes} meshes`);
  assert.ok(
    meshes + sprites <= 65,
    "cloud puffs also fit the rendering budget",
  );
  const base = jev.group.getObjectByName("jev-chair-base");
  const fixed = base.matrix.clone();
  for (let time = 0; time < 20; time += 0.1) {
    jev.update({ time, fresh: true, intensity: 1.6 });
    jev.group.updateMatrixWorld(true);
    assert.ok(base.matrix.equals(fixed));
    const floorParts = new THREE.Box3().setFromObject(base);
    assert.ok(floorParts.min.x >= -0.7 && floorParts.max.x <= 0.7);
    assert.ok(floorParts.min.z >= -0.5 && floorParts.max.z <= 0.5);
    assert.ok(floorParts.min.y >= -1e-7);
  }
});

test("tie-dye and knitted cap textures are deterministic, colorful and owned by their materials", () => {
  const jev = createJevCharacter({ seed: "alpha:claude" });
  const same = createJevCharacter({ seed: "alpha:claude" });
  const other = createJevCharacter({ seed: "beta:codex" });
  const shirt = jev.group.getObjectByName("jev-shirt");
  const tam = jev.group.getObjectByName("jev-knitted-tam");
  assert.ok(shirt.material.map.isDataTexture);
  assert.equal(shirt.material.map.colorSpace, THREE.SRGBColorSpace);
  assert.deepEqual(
    shirt.material.map.image.data,
    same.group.getObjectByName("jev-shirt").material.map.image.data,
  );
  assert.notDeepEqual(
    shirt.material.map.image.data,
    other.group.getObjectByName("jev-shirt").material.map.image.data,
  );
  const data = shirt.material.map.image.data;
  const colors = new Set();
  let brightRed = 0,
    brightGreen = 0,
    brightBlue = 0;
  for (let i = 0; i < data.length; i += 4) {
    colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    if (data[i] > 200 && data[i + 1] < 150) brightRed++;
    if (data[i + 1] > 170 && data[i] < 150) brightGreen++;
    if (data[i + 2] > 150 && data[i] < 160) brightBlue++;
    assert.equal(data[i + 3], 255);
  }
  assert.ok(colors.size > 2000, "dye gradients and fabric grain retain detail");
  assert.ok(
    brightRed > 100 && brightGreen > 100 && brightBlue > 100,
    "shirt has distinct bright dye colors",
  );
  const knit = tam.material.map.image.data;
  const bands = [0, 0, 0];
  for (let i = 0; i < knit.length; i += 4) {
    if (knit[i + 1] > knit[i] * 1.5) bands[0]++;
    if (knit[i] > knit[i + 1] && knit[i + 1] > knit[i + 2] * 2) bands[1]++;
    if (knit[i] > knit[i + 1] * 2) bands[2]++;
  }
  assert.ok(
    bands.every((count) => count > 100),
    "cap has green, gold and red knit bands",
  );
  assert.equal(jev.group.getObjectByName("loose-tie"), undefined);
  assert.equal(jev.group.getObjectByName("shirt-pocket"), undefined);
  const disposals = [0, 0];
  [shirt, tam].forEach((object, index) =>
    object.material.map.addEventListener("dispose", () => disposals[index]++),
  );
  const materials = new Set();
  jev.group.traverse((object) => {
    if (object.material) materials.add(object.material);
  });
  for (const material of materials) material.dispose();
  assert.deepEqual(
    disposals,
    [1, 1],
    "main's material disposal releases both procedural textures",
  );
  shirt.material.dispose();
  tam.material.dispose();
  assert.deepEqual(
    disposals,
    [1, 1],
    "repeated cleanup does not release a texture twice",
  );
});

test("long locs reach the chest while leaving the face and glasses clear", () => {
  const jev = createJevCharacter();
  const locs = jev.group.getObjectByName("jev-long-locs");
  locs.geometry.computeBoundingBox();
  const bounds = locs.geometry.boundingBox;
  assert.ok(bounds.max.y - bounds.min.y > 0.7);
  assert.ok(bounds.min.y < -0.53, "locs hang well below the shoulders");
  let chestTips = 0;
  const positions = locs.geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i),
      z = positions.getZ(i);
    if (y < -0.5 && z > 0.18) chestTips++;
    if (y > -0.12 && y < 0.15 && z > 0.16)
      assert.ok(Math.abs(x) > 0.17, "no strand crosses the eyes or nose");
  }
  assert.ok(chestTips > 10, "front locs remain visible over the shirt");
  const head = jev.group.getObjectByName("jev-head"),
    hand = new THREE.Vector3(),
    vertex = new THREE.Vector3();
  for (const kind of ["send", "receive"]) {
    jev.react(kind, 0);
    for (let frame = 0; frame < 120; frame++) {
      jev.update({ time: frame / 60, fresh: true, intensity: 1.6 });
      jev.group.updateMatrixWorld(true);
      for (const side of [-1, 1]) {
        jev.group.getObjectByName(`jev-hand-${side}`).getWorldPosition(hand);
        head.worldToLocal(hand);
        for (let i = 0; i < positions.count; i++) {
          vertex.fromBufferAttribute(positions, i);
          assert.ok(
            hand.distanceTo(vertex) > 0.077,
            `${kind}: hand clears long locs at frame ${frame}`,
          );
        }
      }
    }
  }
});

test("the unbanded brown cigar leaves both hands free for real mail gestures", () => {
  const jev = createJevCharacter();
  const cigar = jev.group.getObjectByName("jev-cigar");
  assert.equal(cigar.parent.name, "jev-head");
  assert.equal(jev.group.getObjectByName("jev-cigar-band"), undefined);
  const wrapper = jev.group.getObjectByName("jev-cigar-wrapper");
  assert.equal(wrapper.material.color.getHex(), 0x764632);
  wrapper.geometry.computeBoundingBox();
  assert.ok(wrapper.geometry.boundingBox.max.y > 0.43);
  const start = new THREE.Vector3(),
    end = new THREE.Vector3(),
    hand = new THREE.Vector3(),
    closest = new THREE.Vector3();
  for (const kind of ["send", "receive"]) {
    jev.react(kind, 0);
    for (let frame = 0; frame < 120; frame++) {
      jev.update({ time: frame / 60, fresh: true, intensity: 1.6 });
      jev.group.updateMatrixWorld(true);
      cigar.getWorldPosition(start);
      end.set(0, 0.435, 0).applyMatrix4(cigar.matrixWorld);
      const line = new THREE.Line3(start, end);
      for (const side of [-1, 1]) {
        jev.group.getObjectByName(`jev-hand-${side}`).getWorldPosition(hand);
        line.closestPointToPoint(hand, true, closest);
        assert.ok(
          hand.distanceTo(closest) > 0.107,
          `${kind}: hand clears cigar at frame ${frame}`,
        );
      }
    }
  }
});

test("cloud smoke has soft transparent edges and locally owned rendering resources", () => {
  const jev = createJevCharacter();
  const smoke = jev.group.getObjectByName("jev-smoke");
  assert.equal(jev.group.getObjectByName("jev-smoke-curl"), undefined);
  assert.equal(puffsOf(jev).length, 7);
  const maps = new Set(),
    materials = new Set(),
    geometries = new Set();
  for (const puff of puffsOf(jev)) {
    assert.ok(puff.isSprite, "clouds face the camera from every viewing angle");
    assert.equal(puff.castShadow, false);
    assert.equal(puff.material.depthWrite, false);
    assert.equal(puff.material.transparent, true);
    maps.add(puff.material.map);
    materials.add(puff.material);
    geometries.add(puff.geometry);
  }
  assert.equal(maps.size, 1);
  assert.equal(geometries.size, 1);
  const texture = [...maps][0];
  assert.ok(texture.isDataTexture);
  const { data, width, height } = texture.image;
  const alphas = new Set();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      alphas.add(alpha);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1)
        assert.equal(alpha, 0, "the texture cannot show a rectangular edge");
    }
  assert.ok(alphas.size > 100, "continuous alpha falloff, not solid circles");
  const other = createJevCharacter();
  const otherPuff = other.group.getObjectByName("jev-smoke-puff-0");
  assert.notEqual([...geometries][0], otherPuff.geometry);
  assert.notEqual(texture, otherPuff.material.map);
  let textureDisposals = 0,
    geometryDisposals = 0;
  let otherDisposals = 0;
  texture.addEventListener("dispose", () => textureDisposals++);
  [...geometries][0].addEventListener("dispose", () => geometryDisposals++);
  otherPuff.material.map.addEventListener("dispose", () => otherDisposals++);
  const materialList = [...materials];
  for (const material of materialList.slice(0, -1)) {
    material.dispose();
    material.dispose();
    assert.equal(
      textureDisposals,
      0,
      "remaining puffs still own the shared map",
    );
  }
  materialList.at(-1).dispose();
  materialList.at(-1).dispose();
  for (const geometry of geometries) geometry.dispose();
  assert.equal(textureDisposals, 1);
  assert.equal(geometryDisposals, 1);
  assert.equal(otherDisposals, 0);
});

test("clouds rise and fade, freeze visibly on pause, and resume without catching up", () => {
  const jev = createJevCharacter();
  const reference = createJevCharacter();
  const smoke = jev.group.getObjectByName("jev-smoke");
  function sample(character, world = false) {
    character.group.updateMatrixWorld(true);
    return puffsOf(character).map((puff) => [
      ...(world
        ? puff.getWorldPosition(new THREE.Vector3())
        : puff.position
      ).toArray(),
      ...puff.scale.toArray(),
      puff.material.opacity,
      puff.material.rotation,
    ]);
  }
  jev.update({ time: 1, delta: 0.05, fresh: true });
  reference.update({ time: 1, delta: 0.05, fresh: true });
  const before = sample(jev);
  jev.update({ time: 2, delta: 0.05, fresh: true });
  reference.update({ time: 2, delta: 0.05, fresh: true });
  const advanced = sample(jev);
  assert.ok(advanced.slice(0, 2).some((puff, i) => puff[1] > before[i][1]));
  assert.ok(advanced.some((puff, i) => puff[6] > before[i][6]));
  assert.ok(advanced.some((puff, i) => puff[6] < before[i][6]));
  const frozen = sample(jev, true);
  const ember = jev.group.getObjectByName("jev-cigar-ember").material;
  const emberBefore = ember.emissiveIntensity;
  for (const time of [3, 500]) {
    jev.update({ time, delta: 100, fresh: true, motion: false });
    assert.equal(smoke.visible, true, "pause retains the existing cloud");
    assert.deepEqual(
      sample(jev, true),
      frozen,
      "world positions also stay still",
    );
    assert.equal(ember.emissiveIntensity, emberBefore);
  }
  jev.update({ time: 501, delta: 0.05, fresh: true });
  reference.update({ time: 2.05, delta: 0.05, fresh: true });
  assert.deepEqual(sample(jev), sample(reference));
  const stale = sample(jev);
  for (const time of [502, 900]) {
    jev.update({ time, delta: 100, fresh: false });
    assert.equal(smoke.visible, false);
    assert.deepEqual(sample(jev), stale);
  }
  jev.update({ time: 901, delta: 0.05, fresh: true });
  reference.update({ time: 2.1, delta: 0.05, fresh: true });
  assert.deepEqual(sample(jev), sample(reference));
  jev.update({ time: 902, delta: 100, fresh: true });
  reference.update({ time: 2.2, delta: 0.1, fresh: true });
  assert.deepEqual(sample(jev), sample(reference), "long frames are bounded");
  const valid = sample(jev);
  for (const delta of [NaN, Infinity, -1]) {
    jev.update({ time: 903, delta, fresh: true });
    assert.deepEqual(
      sample(jev),
      valid,
      "invalid deltas cannot corrupt a puff",
    );
  }
});

test("the idle cigar is gripped continuously and the large exhale starts at the mouth", () => {
  const jev = createJevCharacter();
  const cigar = jev.group.getObjectByName("jev-cigar");
  const head = jev.group.getObjectByName("jev-head");
  const hand = jev.group.getObjectByName("jev-hand--1");
  const tip = jev.group.getObjectByName("jev-tip-smoke");
  const breath = jev.group.getObjectByName("jev-exhale-smoke");
  const mouth = new THREE.Vector3(-0.07, -0.12, 0.21);
  let biggest = 0,
    prior;
  for (let frame = 1; frame <= 390; frame++) {
    const time = frame / 60;
    jev.update({ time, delta: 1 / 60, fresh: true });
    jev.group.updateMatrixWorld(true);
    const cigarTip = cigar.localToWorld(new THREE.Vector3(0, 0.435, 0));
    assert.ok(
      cigarTip.distanceTo(tip.getWorldPosition(new THREE.Vector3())) < 1e-9,
    );
    if (prior)
      assert.ok(cigarTip.distanceTo(prior) < 0.04, "cigar moves smoothly");
    prior = cigarTip;
    if (time >= 0.85 && time <= 5.25) {
      const grip = cigar.localToWorld(new THREE.Vector3(0, 0.17, 0));
      assert.ok(
        grip.distanceTo(hand.getWorldPosition(new THREE.Vector3())) < 1e-8,
      );
    }
    if (time >= 2 && time <= 4) {
      assert.ok(
        cigar.position.distanceTo(mouth) > 0.3,
        "cigar is visibly removed",
      );
      const emission = head.localToWorld(
        new THREE.Vector3(-0.055, -0.115, 0.24),
      );
      assert.ok(
        emission.distanceTo(breath.getWorldPosition(new THREE.Vector3())) <
          1e-9,
      );
      for (const puff of breath.children)
        if (puff.visible && puff.material.opacity > 0.1)
          biggest = Math.max(biggest, puff.scale.x);
    }
  }
  assert.ok(
    biggest > 0.7,
    "exhaled clouds are substantially larger than the cigar",
  );
  assert.ok(
    cigar.position.distanceTo(mouth) < 1e-9,
    "cigar returns to the mouth",
  );
});

test("both hands support a sheet while its corners and wings fold into a plane", () => {
  const jev = createJevCharacter();
  const sheet = jev.group.getObjectByName("jev-folding-sheet");
  const plane = jev.group.getObjectByName("jev-folding-plane");
  let leftFirst = false,
    wingCreased = false,
    wingReopened = false;
  for (let frame = 1; frame <= 690; frame++) {
    const time = frame / 60;
    jev.update({ time, delta: 1 / 60, fresh: true });
    jev.group.updateMatrixWorld(true);
    if (time > 7.1 && time < 11.2) {
      assert.equal(sheet.visible, true);
      assert.equal(plane.visible, false);
      for (const side of [-1, 1]) {
        const wing = jev.group.getObjectByName(`jev-paper-wing-${side}`);
        const contact = wing.localToWorld(
          new THREE.Vector3(side * 0.14, 0, -0.04),
        );
        const hand = jev.group
          .getObjectByName(`jev-hand-${side}`)
          .getWorldPosition(new THREE.Vector3());
        assert.ok(
          contact.distanceTo(hand) < 1e-8,
          "palms follow the moving fold",
        );
      }
      const left = jev.group.getObjectByName("jev-paper-corner--1");
      const right = jev.group.getObjectByName("jev-paper-corner-1");
      const identity = new THREE.Quaternion();
      if (
        left.quaternion.angleTo(identity) > 0.6 &&
        right.quaternion.angleTo(identity) < 0.1
      )
        leftFirst = true;
      const crease = Math.abs(
        jev.group.getObjectByName("jev-paper-wing-1").rotation.z,
      );
      if (crease > 1.2) wingCreased = true;
      if (wingCreased && crease < 0.3) wingReopened = true;
      if (left.quaternion.angleTo(identity) > 3.1)
        assert.ok(left.position.y > 0, "folded layers cannot flicker together");
    }
  }
  assert.ok(leftFirst && wingCreased && wingReopened);
  assert.equal(sheet.visible, false);
  assert.equal(plane.visible, true);
});

test("real mail immediately takes priority over smoking and folding", () => {
  for (const interruption of [2.6, 9.4])
    for (const kind of ["send", "receive"]) {
      const jev = createJevCharacter();
      const reference = createJevCharacter();
      advance(jev, interruption);
      jev.react(kind, interruption);
      reference.react(kind, interruption);
      for (const age of [0, 0.1, 0.28, 0.55, 0.95]) {
        const options = {
          time: interruption + age,
          delta: 1 / 60,
          fresh: true,
        };
        jev.update(options);
        reference.update(options);
        jev.group.updateMatrixWorld(true);
        assert.equal(
          jev.group.getObjectByName("jev-folding-sheet").visible,
          false,
        );
        assert.ok(
          jev.group
            .getObjectByName("jev-exhale-smoke")
            .children.every((p) => !p.visible),
        );
        assert.ok(
          jev.group
            .getObjectByName("jev-cigar")
            .position.distanceTo(new THREE.Vector3(-0.07, -0.12, 0.21)) < 1e-9,
        );
        for (const name of [
          "jev-shoulder--1",
          "jev-shoulder-1",
          "jev-elbow--1",
          "jev-elbow-1",
        ])
          assert.ok(
            jev.group
              .getObjectByName(name)
              .quaternion.angleTo(
                reference.group.getObjectByName(name).quaternion,
              ) < 1e-7,
          );
        const paper = jev.group.getObjectByName("jev-folding-plane");
        assert.ok(
          jev
            .getMailPoint()
            .distanceTo(paper.getWorldPosition(new THREE.Vector3())) < 1e-9,
        );
        if (age === 0.28)
          assert.equal(
            paper.visible,
            kind !== "send",
            "original release timing is preserved",
          );
      }
    }
});

test("pause freezes complete cigar and folding poses, with no stale-time catch-up", () => {
  for (const moment of [2.7, 9.3]) {
    const jev = createJevCharacter(),
      reference = createJevCharacter();
    advance(jev, moment);
    advance(reference, moment);
    const still = renderedPose(jev);
    for (const time of [100, 1000]) {
      jev.update({ time, delta: 900, fresh: true, motion: false });
      assert.deepEqual(renderedPose(jev), still);
    }
    jev.update({ time: 1001, delta: 900, fresh: false });
    assert.equal(jev.group.getObjectByName("jev-smoke").visible, false);
    const stale = renderedPose(jev);
    jev.update({ time: 1002, delta: 900, fresh: false });
    assert.deepEqual(renderedPose(jev), stale);
    jev.update({ time: 1003, delta: 1 / 60, fresh: true });
    reference.update({ time: 1003, delta: 1 / 60, fresh: true });
    assert.deepEqual(renderedPose(jev), renderedPose(reference));
  }
});

test("unknown or paused telemetry is static and does not launch imaginary flights", () => {
  const jev = createJevCharacter();
  for (const options of [{ fresh: false }, { fresh: true, motion: false }]) {
    jev.react("send", 1);
    jev.update({ time: 1.3, ...options });
    const still = pose(jev);
    jev.update({ time: 200, ...options });
    assert.deepEqual(pose(jev), still);
    assert.ok(jev.group.getObjectByName("jev-folding-plane").visible);
  }
  assert.equal(jev.group.children.length, 2);
});

test("a real send gets a throw pose and releases only the held prop", () => {
  const jev = createJevCharacter();
  jev.update({ time: 1.4, fresh: true });
  const idle = pose(jev);
  jev.react("send", 1);
  jev.update({ time: 1.4, fresh: true });
  assert.notDeepEqual(pose(jev), idle);
  assert.equal(jev.group.getObjectByName("jev-folding-plane").visible, false);
  assert.equal(
    jev.group.children.length,
    2,
    "events never spawn route objects",
  );
  jev.update({ time: 2.2, fresh: true });
  assert.equal(jev.group.getObjectByName("jev-folding-plane").visible, true);
});

test("receiving catches paper and clearing a reaction removes the queued gesture", () => {
  const jev = createJevCharacter(),
    reference = createJevCharacter();
  jev.react("receive", 1);
  jev.update({ time: 1.4, fresh: true });
  reference.update({ time: 1.4, fresh: true });
  assert.notDeepEqual(pose(jev), pose(reference));
  assert.equal(jev.group.getObjectByName("jev-folding-plane").visible, true);
  jev.clearReaction();
  jev.update({ time: 1.4, fresh: true });
  assert.deepEqual(pose(jev), pose(reference));
  jev.react("pretend-send", 1);
  jev.react("send", NaN);
  jev.update({ time: 1.4, fresh: true });
  assert.deepEqual(pose(jev), pose(reference));
});

test("mail point follows the real held prop in station-local coordinates", () => {
  const jev = createJevCharacter();
  jev.group.position.set(20, 4, -10);
  const world = new THREE.Vector3(),
    expected = new THREE.Vector3();
  for (const kind of ["send", "receive"]) {
    jev.react(kind, 1);
    for (let time = 1; time < 2.2; time += 0.05) {
      jev.update({ time, fresh: true });
      jev.group.updateMatrixWorld(true);
      jev.group.getObjectByName("jev-folding-plane").getWorldPosition(world);
      expected.copy(world);
      jev.group.worldToLocal(expected);
      const target = new THREE.Vector3();
      assert.equal(jev.getMailPoint(target), target);
      assert.ok(target.distanceTo(expected) < 1e-9);
      assert.ok(target.toArray().every(Number.isFinite));
    }
  }
});

test("label anchor stays just above the cap through chair and head movement", () => {
  const jev = createJevCharacter({ seed: "alpha:claude" });
  jev.group.position.set(20, 4, -10);
  jev.group.rotation.y = 0.7;
  const cap = jev.group.getObjectByName("jev-knitted-tam");
  const vertex = new THREE.Vector3(),
    target = new THREE.Vector3();
  let first;
  let moved = false;
  for (const kind of ["send", "receive"]) {
    jev.react(kind, 0);
    for (let frame = 0; frame < 120; frame++) {
      jev.update({
        time: frame / 60,
        fresh: true,
        intensity: 1.6,
        selected: true,
      });
      assert.equal(jev.getLabelPoint(target), target);
      assert.ok(target.toArray().every(Number.isFinite));
      if (!first) first = target.clone();
      else if (first.distanceTo(target) > 0.01) moved = true;
      jev.group.updateMatrixWorld(true);
      let capTop = -Infinity;
      for (
        let index = 0;
        index < cap.geometry.attributes.position.count;
        index++
      ) {
        vertex
          .fromBufferAttribute(cap.geometry.attributes.position, index)
          .applyMatrix4(cap.matrixWorld);
        jev.group.worldToLocal(vertex);
        capTop = Math.max(capTop, vertex.y);
      }
      assert.ok(
        target.y - capTop > 0.07 && target.y - capTop < 0.13,
        "label clears the moving cap by about10cm",
      );
    }
  }
  assert.ok(
    moved,
    "anchor follows the person instead of staying at a fixed station height",
  );
});

test("identities have repeatable relaxed motion and all lively poses remain finite", () => {
  const first = createJevCharacter({ seed: "alpha:claude" });
  const same = createJevCharacter({ seed: "alpha:claude" });
  const other = createJevCharacter({ seed: "beta:codex" });
  first.update({ time: 3, fresh: true });
  same.update({ time: 3, fresh: true });
  other.update({ time: 3, fresh: true });
  assert.deepEqual(pose(first), pose(same));
  assert.notDeepEqual(pose(first), pose(other));
  for (const kind of ["send", "receive"]) {
    first.react(kind, 0);
    for (let frame = 0; frame < 600; frame++) {
      first.update({
        time: frame / 60,
        delta: 1 / 60,
        fresh: true,
        intensity: 1.6,
        selected: true,
      });
      first.group.updateMatrixWorld(true);
      first.group.traverse((o) => {
        assert.ok(o.matrixWorld.elements.every(Number.isFinite));
      });
      const bounds = new THREE.Box3();
      first.group.traverse((o) => {
        if (o.isMesh) bounds.expandByObject(o);
      });
      assert.ok(bounds.min.y > -0.03 && bounds.max.y < 2.1);
      assert.ok(bounds.min.x > -0.8 && bounds.max.x < 0.8);
      const clouds = new THREE.Box3().setFromObject(
        first.group.getObjectByName("jev-smoke"),
      );
      assert.ok(clouds.max.y < 2.6 && clouds.max.z < 2.3);
      assert.ok(clouds.min.x > -1.2 && clouds.max.x < 1.2);
    }
  }
});
