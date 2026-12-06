import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { officeNavigation } from "../src/office-navigation.js";
import { createOfficeBreaks } from "../src/office-breaks.js";

const radius = 0.43;
const inside = ([x, , z], obstacle, padding = 0) =>
  x >= obstacle.minX - padding &&
  x <= obstacle.maxX + padding &&
  z >= obstacle.minZ - padding &&
  z <= obstacle.maxZ + padding;

test("office fixtures have finite, nonempty bounds and unique stable names", () => {
  const names = new Set();
  for (const obstacle of officeNavigation.obstacles) {
    assert.ok(!names.has(obstacle.id), obstacle.id);
    names.add(obstacle.id);
    for (const key of ["minX", "maxX", "minZ", "maxZ"])
      assert.ok(Number.isFinite(obstacle[key]), `${obstacle.id}.${key}`);
    assert.ok(obstacle.maxX > obstacle.minX && obstacle.maxZ > obstacle.minZ);
  }
  assert.equal(names.size, 24);
});

test("all break spots stand clear of furniture and each other at human width", () => {
  const { bounds, obstacles, spots } = officeNavigation;
  const names = new Set();
  for (const spot of spots) {
    assert.ok(!names.has(spot.id));
    names.add(spot.id);
    assert.ok(["coffee", "lounge"].includes(spot.kind));
    assert.ok(spot.position.every(Number.isFinite));
    assert.equal(spot.position[1], 0.04);
    assert.ok(Number.isFinite(spot.heading));
    assert.ok(inside(spot.position, bounds, -radius));
    for (const obstacle of obstacles)
      assert.ok(
        !inside(spot.position, obstacle, radius),
        `${spot.id}/${obstacle.id}`,
      );
  }
  for (let i = 0; i < spots.length; i++)
    for (let j = i + 1; j < spots.length; j++) {
      const a = spots[i].position,
        b = spots[j].position;
      assert.ok(Math.hypot(a[0] - b[0], a[2] - b[2]) > radius * 2);
    }
});

test("coffee and lounge visitors face the actual fixture", () => {
  const targets = {
    "espresso-left": [-0.85, -15.8],
    "espresso-right": [0.75, -15.8],
    "cafe-chat": [0, -10.5],
    "lounge-left": [0, -2.3],
    "lounge-right": [0, -2.1],
  };
  for (const { id, position, heading } of officeNavigation.spots) {
    const target = targets[id];
    const x = target[0] - position[0],
      z = target[1] - position[2];
    const facing =
      (Math.sin(heading) * x + Math.cos(heading) * z) / Math.hypot(x, z);
    assert.ok(facing > 0.99, id);
  }
});

test("current four-team cubicle exits reach all break spots without crossing furniture", () => {
  const layout = JSON.parse(
    readFileSync(
      new URL("../public/office-layout.json", import.meta.url),
      "utf8",
    ),
  );
  const fixtures = officeNavigation.obstacles.slice();
  const exits = [];
  const addStation = (x, z, router = false) => {
    fixtures.push({
      minX: x - (router ? 0.7 : 1.4),
      maxX: x + (router ? 0.7 : 1.4),
      minZ: z - (router ? 0.5 : 1.25),
      maxZ: z + (router ? 0.5 : 1.3),
    });
    if (!router) exits.push([x - 1.95, 0.04, z - 0.4]);
  };
  for (const [id, node] of Object.entries(layout.nodes))
    if (id !== "controller")
      addStation(node.position[0], node.position[2], id.endsWith(":router"));
  // Full additional four-agent + router team on each machine. This is the current
  // maximum roster, with the 4.0m columns / 3.7m rows required for people to pass.
  for (const center of [-9, 9])
    for (let i = 0; i < 5; i++)
      addStation(
        center + ((i % 3) - 1) * 4,
        -12 + (Math.floor(i / 3) - 0.5) * 3.7,
        i === 4,
      );

  // Independent flood fill checks the authored plan's reachability, without
  // depending on the break engine's path finder or scheduling implementation.
  const { bounds } = officeNavigation;
  const step = 0.2;
  const width = Math.floor((bounds.maxX - bounds.minX) / step) + 1;
  const height = Math.floor((bounds.maxZ - bounds.minZ) / step) + 1;
  const point = (index) => [
    bounds.minX + (index % width) * step,
    0.04,
    bounds.minZ + Math.floor(index / width) * step,
  ];
  const index = ([x, , z]) =>
    Math.round((z - bounds.minZ) / step) * width +
    Math.round((x - bounds.minX) / step);
  const free = new Uint8Array(width * height);
  for (let i = 0; i < free.length; i++) {
    const p = point(i);
    free[i] =
      inside(p, bounds, -radius) &&
      !fixtures.some((fixture) => inside(p, fixture, radius));
  }
  const queue = [index(officeNavigation.spots[0].position)];
  const reached = new Uint8Array(free.length);
  assert.ok(free[queue[0]], "first coffee stop is open");
  reached[queue[0]] = 1;
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const next of [
      current - 1,
      current + 1,
      current - width,
      current + width,
    ]) {
      if (next < 0 || next >= free.length || !free[next] || reached[next])
        continue;
      if (Math.abs((next % width) - (current % width)) > 1) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }
  for (const spot of officeNavigation.spots)
    assert.ok(reached[index(spot.position)], `unreachable spot ${spot.id}`);
  for (const exit of exits)
    assert.ok(reached[index(exit)], `unreachable cubicle exit ${exit}`);
});

test("live-layout outings reach coffee and lounge, stay in aisles, and return on work", () => {
  const layout = JSON.parse(
    readFileSync(
      new URL("../public/office-layout.json", import.meta.url),
      "utf8",
    ),
  );
  const agents = Object.entries(layout.nodes)
    .filter(([id]) => id !== "controller")
    .map(([id, node]) => ({
      id,
      role: id.endsWith(":router") ? "router" : "worker",
      position: node.position,
      status: "idle",
      fresh: true,
      visible: true,
    }));
  for (const [machine, center, people] of [
    ["alpha", -9, 3],
    ["beta", 9, 4],
  ])
    for (let i = 0; i <= people; i++)
      agents.push({
        id: `${machine}:codex:${i}`,
        role: i === people ? "router" : "worker",
        position: [
          center + ((i % 3) - 1) * 4,
          0.04,
          -12 + (Math.floor(i / 3) - 0.5) * 3.7,
        ],
        status: "idle",
        fresh: true,
        visible: true,
      });
  const fixtures = [
    ...officeNavigation.obstacles,
    ...agents.map((agent) => {
      const [x, , z] = agent.position;
      const router = agent.role === "router";
      return {
        owner: agent.id,
        minX: x - (router ? 0.7 : 1.395),
        maxX: x + (router ? 0.7 : 1.395),
        minZ: z - (router ? 0.5 : 1.25),
        maxZ: z + (router ? 0.5 : 1.28),
      };
    }),
  ];
  const engine = createOfficeBreaks(officeNavigation);
  const previous = new Map();
  const visits = new Set();
  const travelers = new Set();
  let result;
  for (let frame = 0; frame < 4800; frame++) {
    // Three minutes of normal idle activity, then real work for every role.
    if (frame === 3600) for (const agent of agents) agent.status = "working";
    result = engine.update({ delta: 0.05, agents });
    assert.ok(
      [...result.values()].filter((outing) => !outing.atDesk).length <= 4,
    );
    for (const agent of agents) {
      if (agent.role === "router") {
        assert.ok(!result.has(agent.id));
        continue;
      }
      const outing = result.get(agent.id);
      const next = [
        agent.position[0] + outing.offset[0],
        0.04,
        agent.position[2] + outing.offset[2],
      ];
      const prior = previous.get(agent.id) || agent.position;
      assert.ok(
        Math.hypot(next[0] - prior[0], next[2] - prior[2]) <=
          3.15 * 0.05 + 1e-7,
        `${agent.id} teleported`,
      );
      if (["coffee", "lounge"].includes(outing.activity))
        visits.add(outing.activity);
      if (!outing.atDesk) travelers.add(agent.id);
      // Test intermediate positions as well as endpoints. Own-chair egress is
      // an authored private route, so only its owner's cubicle is exempt.
      for (const mix of [0, 0.5, 1]) {
        const p = [
          prior[0] + (next[0] - prior[0]) * mix,
          0.04,
          prior[2] + (next[2] - prior[2]) * mix,
        ];
        assert.ok(
          inside(p, officeNavigation.bounds, -radius),
          `${agent.id} left the floor`,
        );
        for (const fixture of fixtures)
          if (fixture.owner !== agent.id)
            assert.ok(
              !inside(p, fixture, radius - 1e-6),
              `${agent.id} intersected ${fixture.id || fixture.owner} at frame${frame}, mix${mix}, point${p}; prior${prior}, next${next}`,
            );
      }
      previous.set(agent.id, next);
    }
  }
  assert.deepEqual([...visits].sort(), ["coffee", "lounge"]);
  assert.equal(
    travelers.size,
    15,
    "every real-layout developer has an accessible break path",
  );
  for (const outing of result.values()) {
    assert.equal(outing.atDesk, true, "work brings everyone home");
    assert.deepEqual(outing.offset, [0, 0, 0]);
  }
});
