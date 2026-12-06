import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createOfficeBreaks } from "../src/office-breaks.js";
import { officeNavigation } from "../src/office-navigation.js";
import {
  createAgentCharacter,
  createDeskLamp,
} from "../src/agent-character.js";

function character(seed = "alpha:worker", role = "worker") {
  return createAgentCharacter({
    role,
    seed,
    bodyMaterial: new THREE.MeshStandardMaterial({ color: 0xcadbe0 }),
    darkMaterial: new THREE.MeshStandardMaterial({ color: 0x122635 }),
    glowMaterial: new THREE.MeshStandardMaterial({
      color: 0xb8b0ed,
      emissive: 0xb8b0ed,
    }),
  });
}

function part(figure, name) {
  return figure.group.getObjectByName(name);
}

function sample(figure) {
  const result = [];
  figure.group.traverse((object) => {
    result.push(...object.position, ...object.quaternion, ...object.scale);
    if (object.isInstancedMesh) result.push(...object.instanceMatrix.array);
    if (object.material) result.push(object.material.opacity);
  });
  return result;
}

function settle(figure, status = "working", extra = {}) {
  for (let i = 0; i < 60; i++) {
    figure.update({
      time: i / 60,
      delta: 1 / 60,
      status,
      fresh: true,
      motion: true,
      ...extra,
    });
  }
}

test("fresh working figures visibly type while their feet and console stay anchored", () => {
  const figure = character();
  const foot = part(figure, "foot-1").position.toArray();
  const workstation = part(figure, "workstation").position.toArray();
  settle(figure);
  assert.equal(part(figure, "screen-activity").visible, true);
  assert.ok(part(figure, "shoulder-1").rotation.x < -0.4);
  const pose = sample(figure);
  figure.update({ time: 1.17, delta: 1 / 60, status: "working", fresh: true });
  assert.notDeepEqual(sample(figure), pose);
  assert.deepEqual(part(figure, "foot-1").position.toArray(), foot);
  assert.deepEqual(part(figure, "workstation").position.toArray(), workstation);
});

test("idle and done figures have resting poses and no productive screen activity", () => {
  for (const status of ["idle", "done"]) {
    const figure = character();
    settle(figure, "working");
    figure.update({ time: 1, delta: 1 / 60, status, fresh: true });
    assert.equal(part(figure, "screen-activity").visible, false);
    assert.ok(part(figure, "shoulder-1").rotation.x > -0.15);
    assert.ok(Math.abs(part(figure, "elbow-1").rotation.x + 0.12) < 0.001);
    const pose = sample(figure);
    figure.update({ time: 2, delta: 1 / 60, status, fresh: true });
    assert.notDeepEqual(
      sample(figure),
      pose,
      "resting still has a little ambient life",
    );
  }
});

test("every attention alias raises a hand without pretending to type", () => {
  for (const status of [
    "waiting",
    "blocked",
    "attention",
    "waiting_input",
    "needs_input",
    "error",
  ]) {
    const figure = character();
    settle(figure, status);
    assert.equal(part(figure, "screen-activity").visible, false);
    assert.equal(part(figure, "status-light").visible, true);
    assert.ok(part(figure, "shoulder-1").rotation.x < -0.8, status);
    assert.ok(part(figure, "shoulder--1").rotation.x > -0.15, status);
  }
});

test("idle and done occasionally adjust their headphones or beanie, with varied timing and stronger charged motion", () => {
  for (const status of ["idle", "done"]) {
    const charged = character("alpha:rest");
    const calm = character("alpha:rest");
    const other = character("beta:rest");
    const chargedTimes = [],
      otherTimes = [];
    let chargedPeak = 0,
      calmPeak = 0;
    const bounds = new THREE.Box3();
    for (let i = 0; i < 300; i++) {
      const input = { time: i * 0.1, delta: 0.1, status, fresh: true };
      charged.update({ ...input, intensity: 1.6 });
      calm.update({ ...input, intensity: 0.7 });
      other.update({ ...input, intensity: 1.6 });
      const arm = part(charged, "shoulder--1").rotation.x;
      const otherArm = part(other, "shoulder--1").rotation.x;
      chargedPeak = Math.min(chargedPeak, arm);
      calmPeak = Math.min(calmPeak, part(calm, "shoulder--1").rotation.x);
      if (arm < -0.35) chargedTimes.push(i);
      if (otherArm < -0.35) otherTimes.push(i);
      assert.equal(part(charged, "screen-activity").visible, false);
      assert.ok(
        part(charged, "shoulder-1").rotation.x > -0.15,
        "right attention hand remains relaxed",
      );
      bounds.setFromObject(charged.group);
      assert.ok(bounds.max.y <= 2.3 && bounds.min.y >= -0.01);
      assert.deepEqual(
        part(charged, "foot-1").position.toArray(),
        [0.18, 0.075, -0.1],
      );
    }
    assert.ok(
      chargedTimes.length > 10 && chargedTimes.length < 90,
      "fidget is noticeable but brief",
    );
    assert.ok(chargedPeak < -2.0, "left hand reaches the headphones or beanie");
    assert.ok(
      chargedPeak < calmPeak - 0.5,
      "charged mode gives a fuller gesture",
    );
    assert.notDeepEqual(
      chargedTimes,
      otherTimes,
      "neighboring agents do not fidget in unison",
    );
  }
});

test("idle music bops shuffle a planted shoe, then stop as soon as work resumes", () => {
  const figure = character("office-4");
  let peak = 0;
  for (let frame = 0; frame < 240; frame++) {
    figure.update({
      time: frame / 10,
      status: "idle",
      fresh: true,
      intensity: 1.6,
    });
    for (const side of [-1, 1]) {
      const foot = part(figure, `foot-${side}`);
      peak = Math.max(peak, Math.abs(foot.rotation.y));
      assert.deepEqual(foot.position.toArray(), [side * 0.18, 0.075, -0.1]);
    }
    assert.equal(part(figure, "lamp-pool").visible, false);
    assert.equal(part(figure, "screen-activity").visible, false);
  }
  assert.ok(peak > 0.2, "the relaxed music shuffle should be visible");
  figure.update({ time: 24, status: "working", fresh: true });
  for (const side of [-1, 1])
    assert.equal(part(figure, `foot-${side}`).rotation.y, 0);
});

test("stale, unavailable and unrecognized states immediately become quiet and stay still", () => {
  for (const [status, fresh] of [
    ["working", false],
    ["offline", true],
    ["unknown", true],
    ["stale", true],
    ["made-up-status", true],
  ]) {
    const figure = character();
    settle(figure);
    figure.react("send", 1);
    figure.update({ time: 1.2, delta: 1 / 60, status, fresh });
    assert.equal(part(figure, "screen-activity").visible, false);
    assert.equal(part(figure, "status-light").visible, false);
    assert.equal(part(figure, "keyboard-light").visible, false);
    const pose = sample(figure);
    figure.update({ time: 2500, delta: 0.1, status, fresh });
    assert.deepEqual(sample(figure), pose);
  }
});

test("motion off is immediately static including screens and clears queued reactions", () => {
  const figure = character();
  settle(figure);
  figure.react("send", 1);
  figure.update({
    time: 1.1,
    delta: 1 / 60,
    status: "working",
    fresh: true,
    motion: false,
  });
  const paused = sample(figure);
  figure.update({
    time: 1.7,
    delta: 1 / 30,
    status: "working",
    fresh: true,
    motion: false,
  });
  assert.deepEqual(sample(figure), paused);
  const reference = character();
  const input = {
    time: 1.7,
    delta: 1 / 60,
    status: "idle",
    fresh: true,
    motion: true,
  };
  figure.update(input);
  reference.update(input);
  assert.deepEqual(sample(figure), sample(reference));
});

test("identities get reproducible different motion rather than synchronized robots", () => {
  const first = character("alpha:worker");
  const same = character("alpha:worker");
  const other = character("beta:worker");
  settle(first);
  settle(same);
  settle(other);
  assert.deepEqual(sample(first), sample(same));
  assert.notDeepEqual(sample(first), sample(other));
});

test("motion at a given time agrees across 30 and 60 fps", () => {
  const slow = character();
  const fast = character();
  for (const [figure, fps] of [
    [slow, 30],
    [fast, 60],
  ]) {
    for (let i = 1; i <= fps; i++) {
      figure.update({
        time: i / fps,
        delta: 1 / fps,
        status: "working",
        fresh: true,
      });
    }
  }
  const a = sample(slow),
    b = sample(fast);
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++)
    assert.ok(Math.abs(a[i] - b[i]) < 1e-10, `pose index ${i}`);
});

test("only an explicit recent send or receive causes a message gesture", () => {
  const reference = character();
  const figure = character();
  const input = { time: 20, delta: 1 / 60, status: "idle", fresh: true };
  figure.react("invented", 19.5);
  reference.update(input);
  figure.update(input);
  assert.deepEqual(sample(figure), sample(reference));
  figure.react("receive", 20);
  input.time = 20.4;
  reference.update(input);
  figure.update(input);
  assert.notDeepEqual(sample(figure), sample(reference));
  assert.equal(part(figure, "screen-activity").visible, false);
  input.time = 22;
  reference.update(input);
  figure.update(input);
  assert.deepEqual(sample(figure), sample(reference));
});

test("real mail gestures wind up or catch distinctly and keep both hands clear of the desk", () => {
  const desktop = new THREE.Box3(
    new THREE.Vector3(-1.24, 0.73, 0.16),
    new THREE.Vector3(1.24, 0.83, 1.18),
  );
  const handBounds = new THREE.Box3();
  const windups = [];
  for (const kind of ["send", "receive"]) {
    for (const status of ["idle", "done", "working", "attention"]) {
      for (const seed of ["alpha:mail", "beta:mail", "office-4", "office-9"]) {
        const figure = character(seed);
        settle(figure, status);
        figure.react(kind, 5);
        for (let frame = 0; frame <= 108; frame++) {
          figure.update({
            time: 5 + frame / 80,
            delta: 1 / 80,
            status,
            fresh: true,
            intensity: 1.6,
          });
          figure.group.updateMatrixWorld(true);
          for (const side of [-1, 1]) {
            handBounds.setFromObject(part(figure, `hand-${side}`));
            assert.equal(
              handBounds.intersectsBox(desktop),
              false,
              `${kind} ${status} ${seed} frame ${frame} hand ${side}`,
            );
          }
          assert.equal(part(figure, "lamp-pool").visible, status === "working");
        }
      }
    }
    const figure = character();
    figure.react(kind, 0);
    figure.update({ time: 1.35 * 0.46, status: "idle", fresh: true });
    windups.push(figure.getMailPoint());
  }
  assert.ok(
    windups[0].y > windups[1].y + 0.15,
    "throw winds up above the catch pose",
  );
  assert.ok(
    windups[1].z > windups[0].z + 0.4,
    "catch reaches outward while the throw winds back",
  );
});

test("mail origins follow the real hand including a moving avatar and station transform", () => {
  const figure = character();
  figure.group.position.set(10, 0.04, -6);
  figure.group.rotation.y = 0.8;
  figure.group.scale.setScalar(1.2);
  const target = new THREE.Vector3(),
    worldHand = new THREE.Vector3();
  for (const activity of ["walking", "coffee", "lounge", "returning"]) {
    figure.react("send", 2);
    figure.update({
      time: 2.6,
      status: "idle",
      fresh: true,
      outing: outing({
        activity,
        walking: activity === "walking",
        heading: -1.4,
        offset: [-4, 0, 2],
      }),
    });
    const before = sample(figure);
    assert.equal(
      figure.getMailPoint(target),
      target,
      "the caller can reuse its output vector",
    );
    figure.group.updateMatrixWorld(true);
    part(figure, "hand-1").getWorldPosition(worldHand);
    figure.group.localToWorld(target);
    assert.ok(target.distanceTo(worldHand) < 1e-12, activity);
    assert.deepEqual(
      sample(figure),
      before,
      "reading a mail point never changes a pose",
    );
  }
});

test("away throws use the free hand, yield to doorway clearance, and clear on pause or stale data", () => {
  const figure = character(),
    reference = character();
  for (const offset of [
    [-1.1, 0, -0.3],
    [-4, 0, -2],
  ]) {
    const input = {
      time: 3.6,
      status: "idle",
      fresh: true,
      outing: outing({ offset, activity: "coffee", walking: false }),
    };
    figure.react("send", 3);
    figure.update(input);
    reference.update(input);
    assert.deepEqual(
      part(figure, "break-mug").position.toArray(),
      part(reference, "break-mug").position.toArray(),
      "throwing keeps the coffee hand steady",
    );
    if (Math.hypot(offset[0], offset[2]) < 2.3)
      assert.deepEqual(sample(figure), sample(reference));
    else
      assert.notDeepEqual(
        part(figure, "shoulder-1").rotation.toArray(),
        part(reference, "shoulder-1").rotation.toArray(),
      );
    for (const stopped of [{ motion: false }, { fresh: false }]) {
      figure.react("receive", 3.5);
      figure.update({ ...input, ...stopped });
      const quiet = sample(figure);
      figure.update({ ...input, ...stopped, time: 3.9 });
      assert.deepEqual(sample(figure), quiet);
      figure.update(input);
      reference.update(input);
      assert.deepEqual(
        sample(figure),
        sample(reference),
        "paused mail must not replay",
      );
    }
  }
});

test("clearing reactions while the visual clock is frozen prevents a replay on return", () => {
  const figure = character();
  const reference = character();
  settle(figure, "idle");
  settle(reference, "idle");
  figure.react("send", 1);
  // No frames occur while hidden; the first visible frame is still inside the
  // reaction window in visual time, despite a reconnect in wall-clock time.
  figure.clearReaction();
  const input = { time: 1.25, delta: 1 / 60, status: "idle", fresh: true };
  figure.update(input);
  reference.update(input);
  assert.deepEqual(sample(figure), sample(reference));
});

test("all roles stay finite and inside the station through lively animation", () => {
  const bounds = new THREE.Box3();
  for (const role of ["architect", "main", "worker", "agent"]) {
    const figure = character(`bounds-${role}`, role);
    let count = 0;
    figure.group.traverse(() => count++);
    for (let i = 0; i < 160; i++) {
      figure.update({
        time: i * 0.17,
        delta: 0.1,
        status: ["working", "attention", "idle", "done"][
          Math.floor(i / 40) % 4
        ],
        fresh: true,
        intensity: 1.6,
      });
      assert.ok(sample(figure).every(Number.isFinite));
      bounds.setFromObject(figure.group);
      assert.ok(bounds.max.y <= 2.3);
      assert.ok(bounds.min.y >= -0.01);
      assert.ok(bounds.min.x >= -1.45 && bounds.max.x <= 1.45);
      assert.ok(bounds.min.z >= -1.35 && bounds.max.z <= 1.4);
    }
    let after = 0;
    figure.group.traverse(() => after++);
    assert.equal(after, count, "animation never adds meshes per frame");
    figure.update({
      time: NaN,
      delta: Infinity,
      status: "working",
      fresh: true,
      intensity: NaN,
    });
    assert.ok(sample(figure).every(Number.isFinite));
  }
});

test("desk lamps illuminate only fresh working, even while animation is paused", () => {
  const figure = character();
  const bulb = part(figure, "lamp-bulb");
  const rim = part(figure, "lamp-work-rim");
  let shell;
  part(figure, "desk-lamp").traverse((object) => {
    if (object.material?.name === "task-lamp-shell") shell = object.material;
  });
  const pool = part(figure, "lamp-pool");
  for (const motion of [true, false]) {
    figure.update({ time: 12, status: "working", fresh: true, motion });
    assert.ok(bulb.material.emissiveIntensity > 1);
    assert.ok(rim.material.emissiveIntensity > 1);
    assert.ok(shell.emissiveIntensity > 0);
    assert.equal(pool.visible, true);
    for (const [status, fresh] of [
      ["idle", true],
      ["done", true],
      ["attention", true],
      ["waiting", true],
      ["blocked", true],
      ["offline", true],
      ["unknown", true],
      ["working", false],
      ["working", undefined],
    ]) {
      figure.update({ time: 13, status, fresh, motion });
      assert.equal(bulb.material.emissiveIntensity, 0, `${status}/${fresh}`);
      assert.equal(rim.material.emissiveIntensity, 0, `${status}/${fresh}`);
      assert.equal(shell.emissiveIntensity, 0, `${status}/${fresh}`);
      assert.equal(pool.visible, false, `${status}/${fresh}`);
    }
  }
});

test("standalone controller lamp requires an explicit working boolean and has no real lights", () => {
  const lamp = createDeskLamp();
  const bulb = lamp.group.getObjectByName("lamp-bulb");
  const rim = lamp.group.getObjectByName("lamp-work-rim");
  const pool = lamp.group.getObjectByName("lamp-pool");
  for (const working of [true, false, "working", 1, undefined, null]) {
    lamp.update({ working });
    assert.equal(pool.visible, working === true);
    assert.equal(bulb.material.emissiveIntensity > 0, working === true);
    assert.equal(rim.material.emissiveIntensity > 0, working === true);
  }
  lamp.group.traverse((object) => assert.ok(!object.isLight));
  assert.equal(pool.material.depthWrite, false);
});

test("cubicle personalities vary reproducibly while batching static decoration", () => {
  const personalities = new Set();
  for (let i = 0; i < 12; i++) {
    const figure = character(`office-${i}`);
    personalities.add(figure.group.userData.personality);
    let meshes = 0;
    figure.group.traverse((object) => {
      if (object.isMesh) meshes++;
      assert.ok(
        !object.isLight,
        "desk illumination adds no per-station lights",
      );
    });
    assert.ok(meshes <= 65, `draw-call budget: ${meshes}`);
    assert.ok(part(figure, "cubicle-furniture"));
    assert.ok(part(figure, "office-chair"));
    assert.ok(part(figure, "head-pivot"));
  }
  assert.ok(
    personalities.size >= 4,
    "the office should not be a room of clones",
  );
});

test("some deterministic identities wear actual upturned cycling peaks alongside beanies and uncovered hair", () => {
  const styles = new Set();
  let caps = 0;
  for (let i = 0; i < 16; i++) {
    const figure = character(`office-${i}`);
    styles.add(figure.group.userData.headwear);
    assert.equal(
      figure.group.userData.headwear,
      character(`office-${i}`).group.userData.headwear,
    );
    const cap = part(figure, "flipped-brim-cap");
    if (!cap) continue;
    caps++;
    let front = 0,
      rear = 0;
    cap.traverse((object) => {
      const points = object.geometry?.getAttribute("position");
      if (!points) return;
      for (let v = 0; v < points.count; v++) {
        if (points.getZ(v) > 0.42 && points.getY(v) > 0.32) front++;
        if (
          points.getZ(v) > 0.23 &&
          points.getZ(v) < 0.26 &&
          points.getY(v) < 0.18
        )
          rear++;
      }
    });
    assert.ok(
      front > 0 && rear > 0,
      "the cloth peak has a low hinge and a raised forward tip",
    );
  }
  assert.ok(caps > 0 && caps < 16);
  assert.deepEqual([...styles].sort(), [
    "bare head",
    "beanie",
    "flipped-brim cap",
    "headphones",
  ]);
});

test("all final batched hats and hair leave brows, eyes and lenses clear during head and mail poses", () => {
  const styles = new Set();
  const hatMaterials = new Set([
    "headwear-fabric",
    "Upholstery · knitted beanie",
    "canvas-trim",
    "cycling-peak-cloth",
  ]);
  const ray = new THREE.Raycaster();
  for (let seed = 0; seed < 24; seed++) {
    const figure = character(`office-${seed}`);
    styles.add(figure.group.userData.headwear);
    const head = part(figure, "head-pivot");
    for (const [index, pose] of [
      { status: "idle" },
      { status: "working", reaction: "send" },
      { status: "idle", reaction: "receive", outing: cubing() },
      {
        status: "idle",
        outing: {
          ...cubing(),
          activity: "walking",
          walking: true,
          heading: 1.3,
        },
      },
    ].entries()) {
      if (pose.reaction) figure.react(pose.reaction);
      for (let frame = 0; frame < 9; frame++)
        figure.update({
          time: index * 3 + frame * 0.1,
          delta: 0.1,
          fresh: true,
          ...pose,
        });
      head.rotation.x += index % 2 ? 0.22 : -0.22;
      head.rotation.y += index % 2 ? -0.3 : 0.3;
      figure.group.updateMatrixWorld(true);
      const inverse = head.matrixWorld.clone().invert();
      // Check the geometry after batching, rather than just authored center
      // positions: cuff radius, seam thickness and a tag can all hide the brow.
      head.traverse((object) => {
        if (!object.isMesh || !hatMaterials.has(object.material.name)) return;
        const transform = inverse.clone().multiply(object.matrixWorld);
        const points = object.geometry.getAttribute("position");
        for (let i = 0; i < points.count; i++) {
          const p = new THREE.Vector3()
            .fromBufferAttribute(points, i)
            .applyMatrix4(transform);
          if (Math.abs(p.x) < 0.19 && p.z > 0.19)
            assert.ok(
              p.y >= 0.145 - 1e-6,
              `${figure.group.userData.headwear}: ${object.material.name} crowds a brow at ${p.y}`,
            );
        }
      });
      // Cast from the face's front to its actual eye plane. The old shared
      // hair hemisphere intercepted these rays in beanies AND cap styles.
      for (const x of [-0.16, -0.095, 0.095, 0.16])
        for (const y of [0.025, 0.055, 0.08]) {
          const target = head.localToWorld(new THREE.Vector3(x, y, 0.228));
          const origin = head.localToWorld(new THREE.Vector3(x, y + 0.06, 1));
          ray.set(origin, target.clone().sub(origin).normalize());
          ray.far = origin.distanceTo(target);
          const obstruction = ray
            .intersectObject(head, true)
            .find(
              ({ object }) =>
                hatMaterials.has(object.material.name) ||
                object.material.name === "developer-hair",
            );
          assert.equal(
            obstruction,
            undefined,
            `seed ${seed}, pose ${index}, eye ${x}/${y} is obscured`,
          );
        }
    }
  }
  assert.equal(styles.size, 4);
});

test("classic folded beanies have compact ribbed cuffs and matte varied cloth without extra textures", () => {
  const colors = new Set();
  for (let seed = 0; seed < 24; seed++) {
    const figure = character(`office-${seed}`);
    if (figure.group.userData.headwear !== "beanie") continue;
    const head = part(figure, "head-pivot");
    let top = -Infinity;
    const radii = [];
    head.traverse((object) => {
      if (!object.isMesh) return;
      const p = object.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
      if (object.material.name !== "Upholstery · knitted beanie") return;
      colors.add(object.material.color.getHex());
      assert.equal(object.material.metalness, 0);
      assert.ok(object.material.roughness >= 0.9);
      assert.equal(object.material.map, null);
      assert.equal(object.material.bumpMap, null);
      for (let i = 0; i < p.count; i++)
        if (Math.abs(p.getY(i) - 0.226) < 1e-5)
          radii.push(Math.hypot(p.getX(i), p.getZ(i) + 0.02));
    });
    assert.ok(top < 0.41, "compact crown has no oversized pompom");
    assert.ok(
      radii.length > 50 && Math.max(...radii) - Math.min(...radii) > 0.002,
      "cuff ribs survive material batching",
    );
  }
  assert.ok(colors.size >= 3, "beanies use several subdued cloth colors");
});

test("typing hands lift over the desk edge and stay above the wooden desktop", () => {
  const bounds = new THREE.Box3();
  const desktop = new THREE.Box3(
    new THREE.Vector3(-1.24, 0.73, 0.16),
    new THREE.Vector3(1.24, 0.83, 1.18),
  );
  for (const seed of ["alpha:test", "beta:test", "office-4", "office-9"]) {
    const figure = character(seed);
    for (let frame = 0; frame < 600; frame++) {
      figure.update({
        time: frame / 60,
        delta: 1 / 60,
        status: "working",
        fresh: true,
        intensity: 1.6,
      });
      figure.group.updateMatrixWorld(true);
      for (const side of [-1, 1]) {
        bounds.setFromObject(part(figure, `hand-${side}`));
        assert.equal(
          bounds.intersectsBox(desktop),
          false,
          `${seed} frame ${frame}, hand ${side}`,
        );
      }
    }
  }
});

function outing(extra = {}) {
  return {
    offset: [3, 0, -2],
    heading: 0.7,
    standing: 1,
    walking: true,
    activity: "walking",
    phase: 2,
    gait: 1.8,
    atDesk: false,
    flavor: 1,
    ...extra,
  };
}

test("only the human leaves the cubicle and furniture stays at its station", () => {
  const figure = character();
  assert.equal(figure.actor.name, "agent-avatar");
  for (const name of [
    "foot-1",
    "leg-1",
    "thigh-1",
    "torso-pivot",
    "break-mug",
  ]) {
    let object = part(figure, name);
    while (object && object !== figure.actor) object = object.parent;
    assert.equal(object, figure.actor, name);
  }
  const furniture = part(figure, "workstation");
  const before = furniture.position.toArray();
  figure.update({
    status: "idle",
    fresh: true,
    time: 2,
    delta: 1 / 60,
    outing: outing(),
  });
  assert.deepEqual(figure.actor.position.toArray(), [3, 0, -2]);
  assert.equal(figure.actor.rotation.y, 0.7);
  assert.deepEqual(furniture.position.toArray(), before);
  const chair = part(figure, "office-chair");
  assert.equal(chair.parent, figure.group);
  assert.deepEqual(chair.position.toArray(), [0, 0, -0.2]);
});

test("actual work lights the empty desk while the returning body does not type", () => {
  const figure = character(),
    reference = character();
  const input = {
    time: 10,
    delta: 1 / 60,
    fresh: true,
    outing: outing({ activity: "returning" }),
  };
  reference.update({ ...input, status: "idle" });
  figure.update({ ...input, status: "working" });
  assert.equal(part(figure, "lamp-pool").visible, true);
  assert.equal(part(figure, "screen-activity").visible, true);
  assert.deepEqual(
    sample({ group: figure.actor }),
    sample({ group: reference.actor }),
  );
  figure.update({
    ...input,
    status: "working",
    outing: outing({
      offset: [0, 0, 0],
      heading: 0,
      standing: 0,
      walking: false,
      activity: "desk",
      atDesk: true,
    }),
  });
  assert.deepEqual(figure.actor.position.toArray(), [0, 0, 0]);
  assert.deepEqual(
    part(figure, "foot-1").position.toArray(),
    [0.18, 0.075, -0.1],
  );
  assert.equal(part(figure, "office-chair").position.z, 0);
});

test("distance-driven walking has articulated knees and a planted foot on every step", () => {
  const figure = character(),
    bounds = new THREE.Box3();
  const kneePositions = new Set();
  for (let frame = 0; frame < 180; frame++) {
    figure.update({
      time: frame / 60,
      delta: 1 / 60,
      status: "idle",
      fresh: true,
      outing: outing({
        offset: [0, 0, 0],
        heading: 0,
        gait: frame * 0.012,
        phase: frame / 60,
      }),
    });
    figure.group.updateMatrixWorld(true);
    const bottoms = [];
    for (const side of [-1, 1]) {
      bounds.setFromObject(part(figure, `foot-${side}`));
      bottoms.push(bounds.min.y);
      assert.ok(bounds.min.y >= -0.001, "feet never pass through the floor");
    }
    assert.ok(
      Math.min(...bottoms) <= 0.011,
      "one stance foot remains grounded",
    );
    kneePositions.add(part(figure, "knee-1").position.z.toFixed(3));
    assert.ok(sample({ group: figure.actor }).every(Number.isFinite));
    bounds.setFromObject(figure.actor);
    assert.ok(bounds.max.y < 2.4);
    assert.ok(bounds.min.x > -0.8 && bounds.max.x < 0.8);
  }
  assert.ok(kneePositions.size > 20, "knees bend through a full step");
});

test("paused and stale outings keep their location and stop pose clocks", () => {
  for (const [motion, fresh] of [
    [false, true],
    [true, false],
  ]) {
    const figure = character();
    const path = outing({
      activity: "coffee",
      walking: false,
      phase: 5.2,
      gait: 2,
    });
    figure.update({
      time: 5,
      delta: 1 / 60,
      status: "idle",
      fresh: true,
      outing: path,
    });
    figure.update({
      time: 6,
      delta: 1 / 60,
      status: "idle",
      fresh,
      motion,
      outing: { ...path, phase: 20, gait: 100 },
    });
    const paused = sample({ group: figure.actor });
    figure.update({
      time: 300,
      delta: 1 / 60,
      status: "idle",
      fresh,
      motion,
      outing: { ...path, phase: 400, gait: 600 },
    });
    assert.deepEqual(sample({ group: figure.actor }), paused);
    assert.deepEqual(figure.actor.position.toArray(), [3, 0, -2]);
    figure.update({
      status: "idle",
      fresh,
      motion,
      outing: { ...path, offset: [4, 0, -1], heading: 1.2 },
    });
    assert.deepEqual(figure.actor.position.toArray(), [4, 0, -1]);
    assert.equal(figure.actor.rotation.y, 1.2);
    assert.equal(part(figure, "lamp-pool").visible, false);
  }
});

test("coffee cups follow the hand through breaks and return, then disappear at the desk", () => {
  const figure = character();
  const cup = part(figure, "break-mug");
  const input = { status: "idle", fresh: true, delta: 1 / 60 };
  figure.update({
    ...input,
    outing: outing({ activity: "coffee", walking: false, phase: 1 }),
  });
  assert.equal(cup.visible, true);
  const position = cup.position.clone();
  figure.update({
    ...input,
    outing: outing({ activity: "coffee", walking: false, phase: 5 }),
  });
  assert.ok(
    cup.position.distanceTo(position) > 0.01,
    "occasional sip moves the held cup",
  );
  figure.update({
    ...input,
    status: "working",
    outing: outing({ activity: "returning" }),
  });
  assert.equal(cup.visible, true);
  figure.update({
    ...input,
    outing: outing({
      offset: [0, 0, 0],
      heading: 0,
      standing: 0,
      walking: false,
      activity: "desk",
      atDesk: true,
    }),
  });
  assert.equal(cup.visible, false);
});

test("the left cubicle doorway is open along the actual exit path", () => {
  const figure = character();
  figure.group.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(
    new THREE.Vector3(-1.7, 0.6, -0.4),
    new THREE.Vector3(1, 0, 0),
    0,
    0.8,
  );
  assert.equal(
    ray.intersectObject(part(figure, "cubicle-furniture"), true).length,
    0,
  );
  ray.ray.origin.z = 0.6;
  assert.ok(
    ray.intersectObject(part(figure, "cubicle-furniture"), true).length > 0,
    "front divider remains in place",
  );
});

test("hands clear the desktop while turning through the left cubicle exit", () => {
  const figure = character("exit"),
    bounds = new THREE.Box3();
  const desktop = new THREE.Box3(
    new THREE.Vector3(-1.24, 0.73, 0.16),
    new THREE.Vector3(1.24, 0.83, 1.18),
  );
  for (let frame = 0; frame < 200; frame++) {
    const progress = frame / 199;
    figure.update({
      status: "idle",
      fresh: true,
      outing: outing({
        offset: [-1.85 * progress, 0, -0.4 * progress],
        heading: -1.78,
        gait: progress * 1.9,
        phase: progress * 2,
      }),
    });
    figure.group.updateMatrixWorld(true);
    for (const side of [-1, 1]) {
      bounds.setFromObject(part(figure, `hand-${side}`));
      assert.equal(
        bounds.intersectsBox(desktop),
        false,
        `exit frame ${frame}, hand ${side}`,
      );
    }
  }
});

test("the real break engine and character clear the desk through coffee and a work-triggered return", () => {
  const person = {
    id: "alpha:test",
    position: [-11.7, 0.04, -3.5],
    status: "idle",
    fresh: true,
    visible: true,
  };
  const engine = createOfficeBreaks({
    ...officeNavigation,
    spots: officeNavigation.spots.filter((spot) => spot.kind === "coffee"),
  });
  const figure = character(person.id),
    bounds = new THREE.Box3();
  const desktop = new THREE.Box3(
    new THREE.Vector3(-1.24, 0.73, 0.16),
    new THREE.Vector3(1.24, 0.83, 1.18),
  );
  const activities = new Set();
  let visitedCoffee = false,
    workingAway = false,
    returned = false;
  for (let frame = 0; frame < 2400; frame++) {
    const trip = engine
      .update({ delta: 0.05, agents: [person] })
      .get(person.id);
    figure.update({
      time: frame * 0.05,
      delta: 0.05,
      status: person.status,
      fresh: true,
      outing: trip,
    });
    activities.add(trip.activity);
    assert.deepEqual(
      figure.actor.position.toArray(),
      trip.offset,
      "avatar follows the actual engine position",
    );
    assert.equal(figure.actor.rotation.y, trip.heading);
    figure.group.updateMatrixWorld(true);
    for (const side of [-1, 1]) {
      bounds.setFromObject(part(figure, `hand-${side}`));
      assert.equal(
        bounds.intersectsBox(desktop),
        false,
        `${trip.activity} frame ${frame}, hand ${side}`,
      );
    }
    if (person.status === "working" && !trip.atDesk) {
      workingAway = true;
      assert.equal(
        part(figure, "lamp-pool").visible,
        true,
        "actual work lights the desk before the avatar returns",
      );
      assert.ok(part(figure, "lamp-bulb").material.emissiveIntensity > 0);
    }
    if (trip.activity === "coffee") {
      visitedCoffee = true;
      person.status = "working";
    }
    if (visitedCoffee && trip.atDesk) {
      returned = true;
      assert.deepEqual(trip.offset, [0, 0, 0]);
      assert.equal(trip.standing, 0);
      assert.equal(part(figure, "break-mug").visible, false);
      assert.equal(part(figure, "lamp-pool").visible, true);
      break;
    }
  }
  assert.ok(visitedCoffee && workingAway && returned);
  for (const activity of ["standing", "walking", "coffee", "returning", "desk"])
    assert.ok(activities.has(activity), activity);
});

function cubing(phase = "race", time = 0, brand = "MoYu") {
  return {
    offset: [-4, 0, -4],
    heading: 0.6,
    standing: 1,
    walking: false,
    activity: "lounge",
    phase: time,
    gait: 0,
    atDesk: false,
    flavor: 0,
    contest: { brand, phase, time },
  };
}

test("idle lounge competitors hold turning MoYu or GAN16 cubes without lighting their work desks", () => {
  for (const brand of ["MoYu", "GAN16"]) {
    const figure = character();
    figure.update({
      time: 1,
      fresh: true,
      status: "idle",
      outing: cubing("race", 1, brand),
    });
    const cube = part(figure, "speed-cube");
    assert.equal(cube.visible, true);
    assert.equal(cube.userData.brand, brand);
    assert.equal(part(figure, "break-mug").visible, false);
    assert.equal(part(figure, "screen-activity").visible, false);
    const before = Array.from(part(figure, "cube-colors").instanceMatrix.array);
    figure.update({
      time: 1.2,
      fresh: true,
      status: "idle",
      outing: cubing("race", 1.2, brand),
    });
    assert.notDeepEqual(
      Array.from(part(figure, "cube-colors").instanceMatrix.array),
      before,
    );
  }
});

test("race and funny outcome poses keep both connected hands within safe standing reach", () => {
  const figure = character();
  const hand = new THREE.Vector3(),
    shoulder = new THREE.Vector3(),
    cubeCenter = new THREE.Vector3();
  for (const phase of ["race", "win", "lose"])
    for (let frame = 0; frame <= 180; frame++) {
      const time = (frame / 180) * (phase === "race" ? 8 : 2);
      figure.update({
        time: time + 30,
        fresh: true,
        status: "idle",
        intensity: 1.6,
        outing: cubing(phase, time),
      });
      figure.group.updateMatrixWorld(true);
      part(figure, "speed-cube").getWorldPosition(cubeCenter);
      for (const side of [-1, 1]) {
        part(figure, `hand-${side}`).getWorldPosition(hand);
        part(figure, `shoulder-${side}`).getWorldPosition(shoulder);
        assert.ok(
          hand.distanceTo(shoulder) < 0.551,
          `${phase}: unreachable hand`,
        );
        figure.actor.worldToLocal(hand);
        assert.ok(
          Math.abs(hand.x) < 0.65 &&
            hand.y > 1.05 &&
            hand.y < 1.85 &&
            hand.z > -0.08 &&
            hand.z < 0.5,
          `${phase}: unsafe hand ${hand.toArray()}`,
        );
        if (side === -1 || phase === "race") {
          figure.actor.localToWorld(hand);
          assert.ok(
            Math.abs(hand.distanceTo(cubeCenter) - 0.22) < 0.035,
            "supporting hand stays on cube",
          );
        }
      }
    }
});

test("pausing freezes a contest pose, while work, stale, hidden contest, or departure aborts immediately", () => {
  for (const change of [
    { status: "working" },
    { fresh: false },
    { outing: { ...cubing(), contest: null } },
    { outing: { ...cubing(), activity: "returning", walking: true } },
    { outing: { ...cubing(), activity: "coffee" } },
    { status: "unknown" },
  ]) {
    const figure = character();
    figure.update({
      time: 1.3,
      fresh: true,
      status: "idle",
      outing: cubing("race", 1.3),
    });
    const before = sample(figure);
    figure.update({
      time: 300,
      fresh: true,
      status: "idle",
      motion: false,
      outing: cubing("race", 1.3),
    });
    assert.deepEqual(sample(figure), before);
    figure.update({
      time: 301,
      fresh: true,
      status: "idle",
      motion: false,
      outing: cubing("race", 1.3),
      ...change,
    });
    assert.equal(part(figure, "speed-cube").visible, false);
    assert.equal(
      part(figure, "screen-activity").visible,
      change.status === "working",
    );
  }
});

test("real mail stows a competition cube and uses the ordinary safe throw before cubing resumes", () => {
  const contest = character(),
    ordinary = character();
  for (const figure of [contest, ordinary]) figure.react("send", 10);
  const normalOuting = { ...cubing("race", 2), contest: null };
  for (let frame = 0; frame < 81; frame++) {
    const time = 10 + frame / 60;
    contest.update({
      time,
      fresh: true,
      status: "idle",
      outing: cubing("race", 2 + frame / 60),
    });
    ordinary.update({
      time,
      fresh: true,
      status: "idle",
      outing: { ...normalOuting, phase: 2 + frame / 60 },
    });
    assert.equal(part(contest, "speed-cube").visible, false);
    assert.equal(part(contest, "break-mug").visible, false);
    assert.ok(
      contest.getMailPoint().distanceTo(ordinary.getMailPoint()) < 1e-10,
    );
  }
  contest.update({
    time: 11.36,
    fresh: true,
    status: "idle",
    outing: cubing("race", 3.36),
  });
  assert.equal(part(contest, "speed-cube").visible, true);
  contest.update({ time: 12, fresh: true, status: "working" });
  assert.equal(
    part(contest, "shoulder-1").rotation.order,
    "XYZ",
    "returning from cubing restores the normal arm coordinate order",
  );
});

test("label anchors sit just above each animated head and hat and follow outing position and yaw", () => {
  const target = new THREE.Vector3();
  for (let seed = 0; seed < 10; seed++) {
    const figure = character(`label-${seed}`);
    for (const outing of [
      null,
      cubing("race", 1.7),
      { ...cubing(), activity: "walking", walking: true, gait: 0.41 },
    ]) {
      figure.update({ time: 4.2, fresh: true, status: "idle", outing });
      figure.group.updateMatrixWorld(true);
      const head = part(figure, "head-pivot"),
        bounds = new THREE.Box3().setFromObject(head);
      assert.equal(figure.getLabelPoint(target), target);
      assert.ok(
        target.y >= bounds.max.y + 0.099,
        `${target.y} must clear ${bounds.max.y}`,
      );
      assert.ok(target.y < bounds.max.y + 0.19, "anchor stays close to hat");
      const position = head.getWorldPosition(new THREE.Vector3());
      assert.ok(
        Math.abs(target.x - position.x) < 1e-10 &&
          Math.abs(target.z - position.z) < 1e-10,
      );
      assert.deepEqual(
        figure.getLabelPoint().toArray(),
        target.toArray(),
        "pure accessor is repeatable",
      );
    }
  }
});
