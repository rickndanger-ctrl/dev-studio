import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createRoutePulse } from "../src/route-effects.js";

const forward = () =>
  new THREE.LineCurve3(
    new THREE.Vector3(2, 3, -4),
    new THREE.Vector3(12, 3, -4),
  );
const nose = (pulse) =>
  new THREE.Vector3(0, 0, 1).applyQuaternion(pulse.group.quaternion);

test("a plane has no visible activity until its observed leg starts", () => {
  const pulse = createRoutePulse({ curve: forward() });
  assert.equal(pulse.group.visible, false);
  for (const progress of [-1, -0.01, NaN, Infinity, 1.01]) {
    pulse.update(progress);
    assert.equal(pulse.group.visible, false);
  }
  pulse.update(0);
  assert.equal(pulse.group.visible, true);
  assert.deepEqual(pulse.group.position.toArray(), [2, 3, -4]);
  assert.ok(pulse.group.getObjectByName("paper-airplane"));
  assert.equal(pulse.group.getObjectByName("route-beads"), undefined);
  assert.equal(pulse.group.getObjectByName("route-halo"), undefined);
  pulse.dispose();
});

test("folded ivory paper replaces every orb and points along the observed flight", () => {
  const curve = forward();
  const pulse = createRoutePulse({ curve });
  for (const progress of [0, 0.01, 0.1, 0.5, 1]) {
    pulse.update(progress);
    assert.ok(pulse.group.position.distanceTo(curve.getPoint(progress)) < 1e-9);
    assert.ok(nose(pulse).dot(new THREE.Vector3(1, 0, 0)) > 0.999999);
  }
  const plane = pulse.group.getObjectByName("paper-airplane");
  plane.updateMatrixWorld(true);
  const size = new THREE.Box3()
    .setFromObject(plane)
    .getSize(new THREE.Vector3());
  assert.ok(size.length() > 0.8);
  let meshes = 0;
  pulse.group.traverse((object) => {
    assert.ok(!object.isLight);
    if (!object.isMesh) return;
    meshes++;
    assert.ok(!object.geometry.type.includes("Sphere"));
    assert.equal(object.material.emissive.getHex(), 0);
    assert.equal(object.material.transparent, false);
  });
  assert.equal(meshes, 2);
  pulse.dispose();
});

test("a delivered leg points back along a reversed curve", () => {
  const original = forward();
  const curve = new THREE.LineCurve3(original.v2.clone(), original.v1.clone());
  const pulse = createRoutePulse({ curve });
  pulse.update(0.55, 1.6);
  assert.equal(pulse.group.position.x, 6.5);
  assert.ok(nose(pulse).dot(new THREE.Vector3(-1, 0, 0)) > 0.999999);
  pulse.dispose();
});

test("curved flights bank without leaving their observed route and remain deterministic", () => {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-4, 1, 2),
    new THREE.Vector3(0, 7, -1),
    new THREE.Vector3(5, 2, -3),
  );
  const sample = curve.getPoint.bind(curve),
    observed = [];
  curve.getPoint = (t, target) => {
    observed.push(t);
    return sample(t, target);
  };
  const pulse = createRoutePulse({ curve });
  for (const progress of [0, 0.12, 0.4, 0.8, 1]) {
    pulse.update(progress);
    assert.ok(pulse.group.position.distanceTo(sample(progress)) < 1e-9);
    assert.ok(nose(pulse).dot(curve.getTangent(progress)) > 0.9999);
    const quaternion = pulse.group.quaternion.toArray();
    pulse.update(progress);
    assert.deepEqual(pulse.group.quaternion.toArray(), quaternion);
  }
  assert.ok(observed.every((t) => t >= 0 && t <= 1));
  pulse.dispose();
});

test("moving a recipient updates position and heading without a cached arc-length table", () => {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 4, 3),
    new THREE.Vector3(4, 1, 6),
  );
  const pulse = createRoutePulse({ curve });
  pulse.update(0.7);
  const before = pulse.group.position.clone();
  curve.v1.set(-3, 5, 2);
  curve.v2.set(-8, 1, 6);
  pulse.update(0.7);
  assert.ok(pulse.group.position.distanceTo(before) > 1);
  assert.ok(pulse.group.position.distanceTo(curve.getPoint(0.7)) < 1e-9);
  assert.ok(nose(pulse).dot(curve.getTangent(0.7)) > 0.9999);
  pulse.dispose();
});

test("intensity changes plane size without changing route or nose direction", () => {
  const pulse = createRoutePulse({ curve: forward() });
  const plane = pulse.group.getObjectByName("paper-airplane");
  pulse.update(0.5, 0.5);
  const subtle = plane.scale.x,
    location = pulse.group.position.toArray();
  pulse.update(0.5, 1.6);
  assert.ok(plane.scale.x > subtle);
  assert.deepEqual(pulse.group.position.toArray(), location);
  for (const intensity of [NaN, Infinity, -100, 100]) {
    pulse.update(0.5, intensity);
    assert.ok(Number.isFinite(plane.scale.x));
    assert.ok(plane.scale.x >= subtle && plane.scale.x <= 1.1);
  }
  pulse.dispose();
});

test("recorded paper routes use different ink and stay hidden before replay", () => {
  const live = createRoutePulse({ curve: forward() });
  const recorded = createRoutePulse({ curve: forward(), replay: true });
  assert.equal(recorded.group.name, "recorded-route-pulse");
  assert.equal(recorded.group.visible, false);
  assert.notEqual(
    live.group.getObjectByName("paper-ink").material.color.getHex(),
    recorded.group.getObjectByName("paper-ink").material.color.getHex(),
  );
  live.dispose();
  recorded.dispose();
});

test("degenerate routes stay finite and invalid coordinates hide the plane", () => {
  const curve = new THREE.LineCurve3(
    new THREE.Vector3(1, 1, 1),
    new THREE.Vector3(1, 1, 1),
  );
  const pulse = createRoutePulse({ curve });
  pulse.update(0.5);
  assert.ok(pulse.group.quaternion.toArray().every(Number.isFinite));
  curve.v2.x = NaN;
  pulse.update(0.5);
  assert.equal(pulse.group.visible, false);
  assert.throws(() => createRoutePulse({ curve: null }), /observed curve/);
  pulse.dispose();
});

test("disposing a paper flight frees owned geometry/materials exactly once", () => {
  const pulse = createRoutePulse({ curve: forward() });
  const scene = new THREE.Scene();
  scene.add(pulse.group);
  const resources = new Set();
  pulse.group.traverse((object) => {
    if (object.geometry) resources.add(object.geometry);
    if (object.material) resources.add(object.material);
  });
  const disposed = new Map();
  for (const resource of resources)
    resource.addEventListener("dispose", () =>
      disposed.set(resource, (disposed.get(resource) || 0) + 1),
    );
  pulse.dispose();
  pulse.dispose();
  pulse.update(0.5);
  assert.equal(scene.children.length, 0);
  assert.equal(pulse.group.visible, false);
  assert.equal(pulse.group.children.length, 0);
  assert.equal(disposed.size, 4);
  assert.ok([...disposed.values()].every((count) => count === 1));
});
