import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createOfficeBreaks } from "../src/office-breaks.js";
import { officeNavigation } from "../src/office-navigation.js";

const bounds = { minX: -15, maxX: 15, minZ: -15, maxZ: 15 };
const spots = [
  {
    id: "coffee-a",
    kind: "coffee",
    position: [-3, 0.04, -5],
    heading: Math.PI,
  },
  {
    id: "coffee-b",
    kind: "coffee",
    position: [-1, 0.04, -5],
    heading: Math.PI,
  },
  {
    id: "lounge-a",
    kind: "lounge",
    position: [2, 0.04, -5],
    heading: Math.PI / 2,
  },
  {
    id: "lounge-b",
    kind: "lounge",
    position: [4, 0.04, -5],
    heading: -Math.PI / 2,
  },
  { id: "lounge-c", kind: "lounge", position: [6, 0.04, -5], heading: 0 },
];
const agent = (id = "developer", x = 0, z = 5) => ({
  id,
  position: [x, 0.04, z],
  status: "idle",
  fresh: true,
  visible: true,
});
const world = (person, outing) => [
  person.position[0] + outing.offset[0],
  person.position[2] + outing.offset[2],
];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inside = ([x, z], box, padding = 0) =>
  x >= box.minX - padding &&
  x <= box.maxX + padding &&
  z >= box.minZ - padding &&
  z <= box.maxZ + padding;
function advance(engine, agents, seconds, options = {}) {
  let result;
  for (let i = 0; i < Math.ceil(seconds / 0.05); i += 1)
    result = engine.update({ delta: 0.05, agents, ...options });
  return result;
}
function until(engine, agents, condition, seconds = 80) {
  for (let i = 0; i < seconds / 0.05; i += 1) {
    const result = engine.update({ delta: 0.05, agents });
    if (condition(result)) return result;
  }
  assert.fail("Expected office state was not reached in time");
}

test("only explicit fresh idle/done agents depart, with a deterministic stagger", () => {
  const people = [
    agent("one", -8),
    agent("two", -4),
    agent("three", 0),
    agent("four", 4),
  ];
  const engine = createOfficeBreaks({ spots, bounds });
  const control = createOfficeBreaks({ spots, bounds });
  for (const outing of advance(engine, people, 4.9).values())
    assert.ok(outing.atDesk);
  advance(control, people, 4.9);
  const departures = new Map();
  for (let time = 4.9; time < 25; time += 0.05) {
    const result = engine.update({ delta: 0.05, agents: people });
    assert.deepEqual(
      result,
      control.update({ delta: 0.05, agents: people.slice().reverse() }),
    );
    for (const [id, outing] of result)
      if (!outing.atDesk && !departures.has(id)) departures.set(id, time);
  }
  assert.equal(departures.size, 4);
  assert.equal(new Set(departures.values()).size, 4);
  assert.ok([...departures.values()].every((time) => time >= 5 && time < 20.1));

  for (const status of [
    "working",
    "waiting",
    "blocked",
    "attention",
    "error",
    "unknown",
    "offline",
  ]) {
    const person = { ...agent(), status };
    assert.ok(
      advance(createOfficeBreaks({ spots, bounds }), [person], 80).get(
        person.id,
      ).atDesk,
      status,
    );
  }
  assert.ok(
    advance(
      createOfficeBreaks({ spots, bounds }),
      [{ ...agent(), fresh: false }],
      80,
    ).get("developer").atDesk,
  );
  assert.ok(
    !until(
      createOfficeBreaks({ spots, bounds }),
      [{ ...agent(), status: "done" }],
      (result) => !result.get("developer").atDesk,
    ).get("developer").atDesk,
  );
});

test("working interrupts travel continuously and returns to the actual desk before typing", () => {
  const person = agent();
  const engine = createOfficeBreaks({ spots, bounds });
  let outing = until(
    engine,
    [person],
    (result) => distance(result.get(person.id).offset, [0, 0]) > 0.8,
  ).get(person.id);
  const before = world(person, outing);
  person.status = "working";
  outing = engine.update({ delta: 0.05, agents: [person] }).get(person.id);
  assert.equal(outing.activity, "returning");
  assert.equal(outing.atDesk, false);
  assert.ok(distance(world(person, outing), before) <= 3.15 * 0.05 + 1e-8);
  assert.ok(distance(world(person, outing), before) > 0);
  outing = until(
    engine,
    [person],
    (result) => result.get(person.id).atDesk,
    20,
  ).get(person.id);
  assert.deepEqual(outing.offset, [0, 0, 0]);
  assert.equal(outing.standing, 0);
  assert.equal(outing.heading, 0);
  assert.equal(outing.spotId, null);
  assert.ok(advance(engine, [person], 80).get(person.id).atDesk);
});

test("coffee/lounge arrival faces its fixture, then duty or the break timer returns home", () => {
  for (const interruption of [false, true]) {
    const person = agent(interruption ? "attention-return" : "timed-return");
    const engine = createOfficeBreaks({ spots, bounds });
    let outing = until(engine, [person], (result) =>
      ["coffee", "lounge"].includes(result.get(person.id).activity),
    ).get(person.id);
    const target = spots.find((spot) => spot.id === outing.spotId);
    outing = advance(engine, [person], 1).get(person.id);
    assert.ok(
      distance(world(person, outing), [
        target.position[0],
        target.position[2],
      ]) < 1e-7,
    );
    assert.ok(Math.abs(Math.sin(outing.heading - target.heading)) < 1e-7);
    assert.equal(outing.standing, 1);
    if (interruption) person.status = "attention";
    until(engine, [person], (result) => result.get(person.id).atDesk, 50);
    if (!interruption)
      assert.ok(
        advance(engine, [person], 25).get(person.id).atDesk,
        "a completed outing has a real desk cooldown",
      );
  }
});

test("pausing, stale telemetry and unknown status freeze every pose field without catch-up", () => {
  const person = agent();
  const engine = createOfficeBreaks({ spots, bounds });
  const pose = until(
    engine,
    [person],
    (result) => result.get(person.id).gait > 3,
  ).get(person.id);
  assert.deepEqual(
    advance(engine, [person], 20, { motion: false }).get(person.id),
    pose,
  );
  person.fresh = false;
  assert.deepEqual(advance(engine, [person], 20).get(person.id), pose);
  person.fresh = true;
  person.status = "unknown";
  assert.deepEqual(advance(engine, [person], 20).get(person.id), pose);
  person.status = "working";
  const resumed = engine
    .update({ delta: 1000, agents: [person] })
    .get(person.id);
  assert.equal(resumed.activity, "returning");
  assert.ok(
    distance(world(person, resumed), world(person, pose)) <= 0.315 + 1e-7,
  );
});

test("unique places and a four-person cap survive pause; hidden/removed identities release their places", () => {
  const people = [
    agent("a", -10),
    agent("b", -6),
    agent("c", -2),
    agent("d", 2),
    agent("e", 6),
    agent("f", 10),
  ];
  const engine = createOfficeBreaks({ spots, bounds });
  const result = until(
    engine,
    people,
    (outings) =>
      [...outings.values()].filter((outing) => outing.spotId).length === 4,
  );
  const away = [...result].filter(([, outing]) => outing.spotId);
  assert.equal(new Set(away.map(([, outing]) => outing.spotId)).size, 4);
  for (const person of people)
    if (result.get(person.id).spotId) person.fresh = false;
  assert.equal(
    [...advance(engine, people, 40).values()].filter((outing) => outing.spotId)
      .length,
    4,
  );
  const hidden = people.find((person) => person.id === away[0][0]);
  hidden.visible = false;
  const offscreen = engine
    .update({ delta: 0.05, agents: people })
    .get(hidden.id);
  assert.equal(offscreen.atDesk, true);
  assert.equal(offscreen.spotId, null);
  const waiting = people.filter((person) => !result.get(person.id).spotId);
  until(engine, people, (outings) =>
    waiting.some((person) => outings.get(person.id).spotId),
  );
  const removed = away[1][0];
  const remaining = people.filter((person) => person.id !== removed);
  assert.equal(
    engine.update({ delta: 0.05, agents: remaining }).has(removed),
    false,
  );
  until(engine, remaining, (outings) =>
    waiting.every((person) => outings.get(person.id).spotId),
  );
  engine.reset();
  assert.ok(
    [...engine.update({ delta: 0, agents: remaining }).values()].every(
      (outing) => outing.atDesk,
    ),
  );
});

test("unreachable destinations and unsafe workstation exits leave agents honestly at their desks", () => {
  const wall = { id: "sealed-wall", minX: -15, maxX: 15, minZ: -1, maxZ: 1 };
  const engine = createOfficeBreaks({ spots, bounds, obstacles: [wall] });
  assert.ok(advance(engine, [agent()], 100).get("developer").atDesk);
  const tight = [agent("left", -3.25), agent("right", 0)];
  tight[0].status = "working";
  assert.ok(
    advance(createOfficeBreaks({ spots, bounds }), tight, 80).get("right")
      .atDesk,
    "a narrow cubicle gap cannot be walked through",
  );
  assert.ok(
    advance(
      createOfficeBreaks({ spots, bounds }),
      [agent("outside", -14)],
      80,
    ).get("outside").atDesk,
  );
});

test("work arriving while standing sits down without taking an unnecessary lap", () => {
  const person = agent();
  const engine = createOfficeBreaks({ spots, bounds });
  until(engine, [person], (result) => result.get(person.id).standing > 0.1);
  person.status = "working";
  const home = until(
    engine,
    [person],
    (result) => result.get(person.id).atDesk,
    2,
  ).get(person.id);
  assert.deepEqual(home.offset, [0, 0, 0]);
  assert.equal(home.gait, 0);
});

test("full live-office roster walks real bounded aisles around furniture, routers, and other cubicles", () => {
  const layout = JSON.parse(
    readFileSync(
      new URL("../public/office-layout.json", import.meta.url),
      "utf8",
    ),
  );
  const people = Object.entries(layout.nodes)
    .filter(([id]) => id !== "controller")
    .map(([id, node]) => ({
      ...agent(id, node.position[0], node.position[2]),
      role: id.endsWith(":router") ? "router" : "agent",
    }));
  for (const center of [-9, 9])
    for (let i = 0; i < 5; i += 1)
      people.push({
        ...agent(
          `secondary-${center}-${i}`,
          center + ((i % 3) - 1) * 4,
          -12 + (Math.floor(i / 3) - 0.5) * 3.7,
        ),
        role: i === 4 ? "router" : "agent",
      });
  const humans = people.filter((person) => person.role !== "router");
  const fixtures = [
    ...officeNavigation.obstacles,
    ...people.map((person) => {
      const [x, , z] = person.position;
      const router = person.role === "router";
      return {
        owner: person.id,
        minX: x - (router ? 0.7 : 1.395),
        maxX: x + (router ? 0.7 : 1.395),
        minZ: z - (router ? 0.5 : 1.25),
        maxZ: z + (router ? 0.5 : 1.28),
      };
    }),
  ];
  const engine = createOfficeBreaks(officeNavigation);
  const visited = new Set();
  const last = new Map(
    humans.map((person) => [
      person.id,
      [person.position[0], person.position[2]],
    ]),
  );
  for (let frame = 0; frame < 4800; frame += 1) {
    const result = engine.update({ delta: 0.05, agents: people });
    assert.equal(
      result.size,
      humans.length,
      "routers are obstacles, not people on a break",
    );
    const reserved = [...result.values()].filter((outing) => outing.spotId);
    assert.ok(reserved.length <= 4);
    assert.equal(
      new Set(reserved.map((outing) => outing.spotId)).size,
      reserved.length,
    );
    for (const person of humans) {
      const outing = result.get(person.id);
      const current = world(person, outing);
      assert.ok(
        inside(current, officeNavigation.bounds, -0.43),
        `${person.id} outside room`,
      );
      assert.ok(
        distance(current, last.get(person.id)) <= 3.15 * 0.05 + 1e-6,
        `${person.id} teleported`,
      );
      for (const fixture of fixtures)
        if (fixture.owner !== person.id) {
          assert.ok(
            !inside(current, fixture, 0.43),
            `${person.id} intersects ${fixture.id || fixture.owner} at ${current}`,
          );
        }
      if (outing.activity === "coffee" || outing.activity === "lounge")
        visited.add(person.id);
      last.set(person.id, current);
    }
  }
  assert.equal(
    visited.size,
    humans.length,
    "every current workstation can reach a real coffee/lounge place",
  );
});

test("optional lounge reservation adds at most ten seconds per outing and cannot override duty", () => {
  const person = agent("bounded-lounge");
  const loungeSpots = spots.filter((spot) => spot.kind === "lounge");
  const engine = createOfficeBreaks({ spots: loungeSpots, bounds });
  const baseline = createOfficeBreaks({ spots: loungeSpots, bounds });
  let baselineReturn = null,
    extendedReturn = null,
    arrived = false;
  for (let time = 0; time < 100; time += 0.05) {
    const actual = engine
      .update({ delta: 0.05, agents: [person] })
      .get(person.id);
    const control = baseline
      .update({ delta: 0.05, agents: [person] })
      .get(person.id);
    if (actual.activity === "lounge") {
      arrived = true;
      engine.ensureLoungeTime(person.id, 10);
      assert.equal(engine.ensureLoungeTime(person.id, 10.01), false);
    }
    if (arrived && control.activity === "returning" && baselineReturn === null)
      baselineReturn = time;
    if (arrived && actual.activity === "returning") {
      extendedReturn = time;
      break;
    }
  }
  assert.ok(extendedReturn - baselineReturn <= 10.1);
  assert.ok(extendedReturn - baselineReturn >= 9.8);
  assert.equal(engine.ensureLoungeTime(person.id, 10), false);

  const active = createOfficeBreaks({ spots: loungeSpots, bounds });
  until(
    active,
    [person],
    (result) => result.get(person.id).activity === "lounge",
  );
  assert.equal(active.ensureLoungeTime(person.id, 10), true);
  person.status = "working";
  active.update({ delta: 1, motion: false, agents: [person] });
  assert.equal(
    active.ensureLoungeTime(person.id, 10),
    false,
    "even paused duty is ineligible for extension",
  );
  assert.equal(
    active.update({ delta: 0.05, agents: [person] }).get(person.id).activity,
    "returning",
  );
});
