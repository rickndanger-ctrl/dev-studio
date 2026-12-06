import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createMailFlight } from "../src/mail-flight.js";

test("a plane leaves the hand and catches a moving recipient without dragging its launch point", () => {
  const from = new THREE.Vector3(-6, 1.3, 2);
  const to = new THREE.Vector3(1, 1.1, 0);
  const flight = createMailFlight(from, to);
  const launch = from.clone();
  from.x = 50;
  for (let i = 0; i < 120; i++) {
    to.x += 0.02;
    to.y = 1.1 + Math.sin(i / 10) * 0.2;
    flight.target(to);
    assert.deepEqual(flight.curve.getPoint(0), launch);
    assert.deepEqual(flight.curve.getPoint(1), to);
    assert.ok(flight.curve.getPoint(0.5).y > Math.max(launch.y, to.y));
    assert.ok(
      flight.curve
        .getTangent(i / 120)
        .toArray()
        .every(Number.isFinite),
    );
  }
});
