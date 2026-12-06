import test from "node:test";
import assert from "node:assert/strict";
import { createLoungeContest } from "../src/lounge-contest.js";
import { createOfficeBreaks } from "../src/office-breaks.js";

const person = (id) => ({ id, status: "idle", fresh: true, visible: true });
const visit = (id) => ({
  activity: "lounge",
  walking: false,
  atDesk: false,
  standing: 1,
  phase: 1,
  spotId: `lounge-${id}`,
});
const pair = () => [person("a"), person("b")];
const visits = (agents) =>
  new Map(agents.map((agent) => [agent.id, visit(agent.id)]));
function advance(contest, agents, outings, seconds, motion = true) {
  let result;
  for (let frame = 0; frame < Math.round(seconds / 0.05); frame++)
    result = contest.update({ delta: 0.05, motion, agents, outings });
  return result;
}

test("two actual settled lounge visitors get one cosmetic race without changing agent state", () => {
  const agents = pair().map(Object.freeze),
    outings = visits(agents);
  for (const outing of outings.values()) Object.freeze(outing);
  const contest = createLoungeContest();
  const result = contest.update({ delta: 0.05, agents, outings });
  assert.deepEqual(
    [...result],
    [
      ["a", { brand: "MoYu", phase: "race", time: 0 }],
      ["b", { brand: "GAN16", phase: "race", time: 0 }],
    ],
  );
  assert.ok(agents.every((agent) => agent.status === "idle"));
  assert.ok(
    [...outings.values()].every((outing) => !Object.hasOwn(outing, "contest")),
  );
});

test("race lasts eight visual seconds, then one winner and one loser celebrate for two", () => {
  const agents = pair(),
    outings = visits(agents),
    contest = createLoungeContest();
  contest.update({ delta: 0.05, agents, outings });
  const racing = advance(contest, agents, outings, 7.95);
  assert.ok([...racing.values()].every((pose) => pose.phase === "race"));
  const outcome = advance(contest, agents, outings, 0.05);
  assert.equal(outcome.get("a").phase, "win");
  assert.equal(outcome.get("b").phase, "lose");
  assert.ok(outcome.get("a").time < 1e-7);
  assert.ok(advance(contest, agents, outings, 1.95).size === 2);
  assert.equal(advance(contest, agents, outings, 0.05).size, 0);
  assert.equal(advance(contest, agents, outings, 7.9).size, 0);
  assert.equal(advance(contest, agents, outings, 0.1).size, 2);
});

test("winners alternate and both brands win equally across a deterministic four-match cycle", () => {
  const agents = pair(),
    outings = visits(agents),
    contest = createLoungeContest();
  const winners = [],
    winningBrands = [];
  contest.update({ delta: 0.05, agents, outings });
  for (let round = 0; round < 4; round++) {
    const outcome = advance(contest, agents, outings, 8);
    const [winner, pose] = [...outcome].find(
      ([, pose]) => pose.phase === "win",
    );
    winners.push(winner);
    winningBrands.push(pose.brand);
    advance(contest, agents, outings, 2);
    if (round < 3) advance(contest, agents, outings, 8);
  }
  assert.deepEqual(winners, ["a", "b", "a", "b"]);
  assert.equal(winningBrands.filter((brand) => brand === "MoYu").length, 2);
  assert.equal(winningBrands.filter((brand) => brand === "GAN16").length, 2);
});

test("pausing freezes every contest pose and large deltas never catch up", () => {
  const agents = pair(),
    outings = visits(agents),
    contest = createLoungeContest();
  assert.equal(
    contest.update({ delta: 10, motion: false, agents, outings }).size,
    0,
  );
  contest.update({ delta: 0.05, agents, outings });
  const before = advance(contest, agents, outings, 3);
  assert.deepEqual(advance(contest, agents, outings, 30, false), before);
  for (const delta of [NaN, Infinity, -100])
    assert.deepEqual(contest.update({ delta, agents, outings }), before);
  const after = contest.update({ delta: 1000, agents, outings });
  assert.ok(Math.abs(after.get("a").time - before.get("a").time - 0.1) < 1e-8);
});

test("work, attention, stale/hidden identities, returns and departures abort even during pause", () => {
  const changes = [
    (agents) => (agents[0].status = "working"),
    (agents) => (agents[0].status = "attention"),
    (agents) => (agents[0].status = "unknown"),
    (agents) => (agents[0].fresh = false),
    (agents) => (agents[0].visible = false),
    (agents, outings) => (outings.get("a").activity = "returning"),
    (agents, outings) => (outings.get("a").walking = true),
    (agents, outings) => (outings.get("a").spotId = "other-lounge"),
    (agents) => agents.shift(),
  ];
  for (const change of changes) {
    const agents = pair(),
      outings = visits(agents),
      contest = createLoungeContest();
    assert.equal(contest.update({ delta: 0.05, agents, outings }).size, 2);
    change(agents, outings);
    assert.equal(
      contest.update({ delta: 100, motion: false, agents, outings }).size,
      0,
    );
  }
});

test("single visitors, coffee, moving arrivals, duplicate identities and shared spots cannot race", () => {
  const changes = [
    (agents) => agents.pop(),
    (agents, outings) => (outings.get("a").activity = "coffee"),
    (agents, outings) => (outings.get("a").phase = 0.1),
    (agents, outings) => (outings.get("a").standing = 0.5),
    (agents, outings) => (outings.get("a").atDesk = true),
    (agents, outings) => (outings.get("a").spotId = outings.get("b").spotId),
    (agents) => agents.push({ ...agents[0] }),
  ];
  for (const change of changes) {
    const agents = pair(),
      outings = visits(agents),
      contest = createLoungeContest();
    change(agents, outings);
    assert.equal(contest.update({ delta: 0.05, agents, outings }).size, 0);
  }
});

test("waiting lounge visitors get the next match and input order does not change pairings", () => {
  const agents = [...pair(), person("c"), person("d")],
    outings = visits(agents);
  const first = createLoungeContest(),
    same = createLoungeContest();
  assert.deepEqual(
    first.update({ delta: 0.05, agents, outings }),
    same.update({ delta: 0.05, agents: agents.slice().reverse(), outings }),
  );
  advance(first, agents, outings, 10);
  const next = advance(first, agents, outings, 8);
  assert.deepEqual([...next.keys()], ["c", "d"]);
  first.reset();
  assert.deepEqual(
    [...first.update({ delta: 0.05, agents, outings }).keys()],
    ["a", "b"],
  );
});

test("a break that cannot fit a bounded match is not held in an endless contest", () => {
  const agents = pair(),
    outings = visits(agents),
    calls = [];
  const contest = createLoungeContest({
    officeBreaks: {
      ensureLoungeTime(id, seconds) {
        calls.push([id, seconds]);
        return false;
      },
    },
  });
  assert.equal(contest.update({ delta: 0.05, agents, outings }).size, 0);
  assert.deepEqual(calls, [["a", 10]]);
});

test("real office outings can finish a paired match and promptly yield to work", () => {
  const agents = [
    { ...person("contest-a"), position: [-5, 0, 5] },
    { ...person("contest-b"), position: [5, 0, 5] },
  ];
  const officeBreaks = createOfficeBreaks({
    bounds: { minX: -12, maxX: 12, minZ: -12, maxZ: 12 },
    spots: [
      {
        id: "left",
        kind: "lounge",
        position: [-2, 0, -5],
        heading: Math.PI / 2,
      },
      {
        id: "right",
        kind: "lounge",
        position: [2, 0, -5],
        heading: -Math.PI / 2,
      },
    ],
  });
  const contest = createLoungeContest({ officeBreaks });
  let poses,
    seenWinner = false,
    started = false;
  for (let frame = 0; frame < 4000; frame++) {
    const outings = officeBreaks.update({ delta: 0.05, agents });
    poses = contest.update({ delta: 0.05, agents, outings });
    if (poses.size) started = true;
    if ([...poses.values()].some((pose) => pose.phase === "win"))
      seenWinner = true;
    assert.ok(
      [...outings.values()].filter((outing) => outing.spotId).length <= 4,
    );
    if (seenWinner && !poses.size) break;
  }
  assert.ok(started && seenWinner, "a real settled pair completes its race");
  for (let frame = 0; frame < 4000 && !poses.size; frame++) {
    const outings = officeBreaks.update({ delta: 0.05, agents });
    poses = contest.update({ delta: 0.05, agents, outings });
  }
  assert.equal(poses.size, 2);
  agents[0].status = "working";
  const outings = officeBreaks.update({ delta: 0.05, agents });
  assert.equal(contest.update({ delta: 0.05, agents, outings }).size, 0);
  assert.equal(outings.get(agents[0].id).activity, "returning");
});

test("contests preserve a four-person outing cap and let every waiting worker visit", () => {
  const agents = [-10, -6, -2, 2, 6, 10].map((x, index) => ({
    ...person(`visitor-${index}`),
    position: [x, 0, 5],
  }));
  const officeBreaks = createOfficeBreaks({
    bounds: { minX: -15, maxX: 15, minZ: -12, maxZ: 12 },
    spots: [-6, -2, 2, 6].map((x, index) => ({
      id: `lounge-${index}`,
      kind: "lounge",
      position: [x, 0, -5],
      heading: 0,
    })),
  });
  const contest = createLoungeContest({ officeBreaks });
  const visited = new Set();
  let wins = 0;
  for (let frame = 0; frame < 3600; frame++) {
    const outings = officeBreaks.update({ delta: 0.05, agents });
    const poses = contest.update({ delta: 0.05, agents, outings });
    const away = [...outings.values()].filter((outing) => outing.spotId);
    assert.ok(away.length <= 4);
    assert.equal(
      new Set(away.map((outing) => outing.spotId)).size,
      away.length,
    );
    assert.ok(poses.size === 0 || poses.size === 2);
    for (const [id, outing] of outings)
      if (outing.activity === "lounge") visited.add(id);
    if ([...poses.values()].some((pose) => pose.phase === "win")) wins++;
  }
  assert.equal(visited.size, agents.length);
  assert.ok(wins > 0);
});
