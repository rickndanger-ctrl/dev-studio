import test from "node:test";
import assert from "node:assert/strict";
import { createMailSchedule } from "../src/mail-schedule.js";

test("confirmed routes wait for the source throw, flight, handoff and router throw", () => {
  const schedule = createMailSchedule();
  const result = schedule.schedule({
    id: "mail-1",
    leg: "route",
    delivered: true,
    now: 1000,
    sendDelay: 840,
    routerDelay: 280,
  });
  assert.deepEqual(result.inbound, {
    gestureStart: 1000,
    start: 1840,
    duration: 2100,
  });
  assert.deepEqual(result.outbound, {
    gestureStart: 4590,
    start: 4870,
    duration: 2100,
  });
});

test("a low frame rate cannot release the plane before its visual throw clock", () => {
  const { schedule } = createMailSchedule();
  const { inbound } = schedule({ id: "slow-frame", leg: "route", now: 2000 });
  let visualNow = 2000,
    wallElapsed = 0;
  // Main caps each animation step at 50ms. At 10fps, wall time runs twice as
  // fast as the gestures; scheduling must remain relative to visualNow.
  while (visualNow < inbound.start) {
    visualNow += 50;
    wallElapsed += 100;
    if (wallElapsed === 900)
      assert.ok(
        visualNow < inbound.start,
        "wall-clock release would be premature",
      );
  }
  assert.equal(visualNow, 2850);
  assert.equal(wallElapsed, 1700);
  assert.equal(inbound.gestureStart, 2000);
});

test("late confirmations honor the matching inbound handoff without inventing unconfirmed outgoing mail", () => {
  const { schedule } = createMailSchedule();
  const inbound = schedule({ id: "mail-1", leg: "route", now: 0 });
  assert.equal(inbound.outbound, null);
  assert.deepEqual(
    schedule({ id: "mail-1", leg: "delivery", delivered: false, now: 1000 }),
    { inbound: null, outbound: null, direct: null },
  );
  const confirmation = schedule({
    id: "mail-1",
    leg: "delivery",
    delivered: true,
    now: 2000,
  });
  assert.equal(confirmation.inbound, null);
  assert.deepEqual(confirmation.outbound, {
    gestureStart: 3590,
    start: 3870,
    duration: 2100,
  });
  const later = schedule({
    id: "mail-1",
    leg: "delivery",
    delivered: true,
    now: 8000,
  });
  assert.equal(
    later.outbound.gestureStart,
    8000,
    "a completed incoming flight adds no new wait",
  );
  const other = schedule({
    id: "other-mail",
    leg: "delivery",
    delivered: true,
    now: 2000,
  });
  assert.equal(
    other.outbound.gestureStart,
    2000,
    "an unrelated event cannot inherit the handoff",
  );
});

test("recorded replays and live messages keep independent deadlines for the same event ID", () => {
  const { schedule } = createMailSchedule();
  schedule({ id: "shared-id", leg: "route", now: 0 });
  schedule({
    id: "shared-id",
    leg: "route",
    replay: true,
    now: 1000,
    sendDelay: 100,
  });
  assert.equal(
    schedule({ id: "shared-id", leg: "delivery", delivered: true, now: 1200 })
      .outbound.gestureStart,
    3590,
  );
  assert.equal(
    schedule({
      id: "shared-id",
      leg: "delivery",
      delivered: true,
      replay: true,
      now: 1200,
    }).outbound.gestureStart,
    3850,
  );
  const again = schedule({
    id: "shared-id",
    leg: "route",
    replay: true,
    delivered: true,
    now: 1500,
  });
  assert.equal(
    again.outbound.gestureStart,
    5090,
    "restarting a recorded route gets its own new handoff",
  );
  assert.equal(
    schedule({ id: "shared-id", leg: "delivery", delivered: true, now: 1600 })
      .outbound.gestureStart,
    3590,
  );
});

test("retention is bounded, expires after the handoff, and clears on reconnect or pause", () => {
  const scheduler = createMailSchedule({ maxEntries: 2, retentionMs: 100 });
  for (let i = 0; i < 3; i++)
    scheduler.schedule({ id: `mail-${i}`, leg: "route", now: i * 10 });
  assert.equal(scheduler.size, 2);
  assert.equal(
    scheduler.schedule({
      id: "mail-0",
      leg: "delivery",
      delivered: true,
      now: 100,
    }).outbound.gestureStart,
    100,
    "oldest deadline is evicted at capacity",
  );
  assert.equal(
    scheduler.schedule({
      id: "mail-1",
      leg: "delivery",
      delivered: true,
      now: 100,
    }).outbound.gestureStart,
    3600,
  );
  scheduler.schedule({ id: "tick", leg: "delivery", now: 3701 });
  assert.equal(scheduler.size, 1);
  scheduler.schedule({ id: "tick", leg: "delivery", now: 3710 });
  assert.equal(scheduler.size, 0);
  scheduler.schedule({ id: "mail-after", leg: "route", now: 3800 });
  scheduler.clear();
  assert.equal(scheduler.size, 0);
  assert.equal(
    scheduler.schedule({
      id: "mail-after",
      leg: "delivery",
      delivered: true,
      now: 3900,
    }).outbound.gestureStart,
    3900,
  );
});

test("bad event inputs cannot create NaN flights or unconfirmed deliveries", () => {
  const { schedule } = createMailSchedule();
  for (const input of [
    {},
    { id: "mail", leg: "route", now: NaN },
    { id: "mail", leg: "route", now: -1 },
    { id: "mail", leg: "invented", now: 0 },
  ])
    assert.deepEqual(schedule(input), {
      inbound: null,
      outbound: null,
      direct: null,
    });
  const result = schedule({
    id: "mail",
    leg: "route",
    delivered: "delivered",
    now: 0,
    sendDelay: -10,
  });
  assert.equal(result.inbound.start, 0);
  assert.equal(result.outbound, null);
});

test("a confirmed direct note makes one peer flight after its sender's throw", () => {
  const { schedule } = createMailSchedule();
  assert.deepEqual(
    schedule({
      id: "peer-note",
      mode: "direct",
      leg: "route",
      delivered: true,
      now: 1000,
      sendDelay: 930,
      routerDelay: 200,
    }),
    {
      inbound: null,
      outbound: null,
      direct: { gestureStart: 1000, start: 1930, duration: 2100 },
    },
  );
});

test("unconfirmed direct mail waits and a late delivery throws exactly once", () => {
  const scheduler = createMailSchedule();
  const input = { id: "waiting-note", mode: "direct", now: 0 };
  for (const delivered of [false, undefined, "delivered"])
    assert.deepEqual(
      scheduler.schedule({ ...input, leg: "route", delivered }),
      { inbound: null, outbound: null, direct: null },
    );
  assert.equal(scheduler.size, 0);
  assert.deepEqual(
    scheduler.schedule({
      ...input,
      leg: "delivery",
      delivered: true,
      now: 5000,
    }).direct,
    { gestureStart: 5000, start: 5840, duration: 2100 },
  );
  for (const leg of ["route", "delivery"])
    assert.equal(
      scheduler.schedule({ ...input, leg, delivered: true, now: 6000 }).direct,
      null,
    );
});

test("direct replay restarts deliberately without repeating or consuming live mail", () => {
  const { schedule } = createMailSchedule();
  const input = {
    id: "same-note",
    mode: "direct",
    leg: "route",
    delivered: true,
    now: 1000,
  };
  assert.equal(schedule(input).direct.start, 1840);
  assert.equal(
    schedule({ ...input, replay: true, now: 2000 }).direct.start,
    2840,
  );
  assert.equal(
    schedule({ ...input, replay: true, leg: "delivery", now: 2100 }).direct,
    null,
  );
  assert.equal(
    schedule({ ...input, replay: true, now: 3000 }).direct.start,
    3840,
  );
  assert.equal(schedule({ ...input, now: 3000 }).direct, null);
});

test("direct notes cannot inherit another route's handoff or alter its deadlines", () => {
  const { schedule } = createMailSchedule();
  schedule({ id: "shared-note", leg: "route", now: 0 });
  const direct = schedule({
    id: "shared-note",
    leg: "delivery",
    mode: "direct",
    delivered: true,
    now: 1000,
  });
  assert.equal(direct.direct.start, 1840);
  assert.equal(
    schedule({
      id: "shared-note",
      leg: "delivery",
      delivered: true,
      now: 1000,
    }).outbound.gestureStart,
    3590,
  );
});

test("direct deduplication is bounded by capacity and the visual flight clock", () => {
  const scheduler = createMailSchedule({ maxEntries: 2, retentionMs: 100 });
  const input = { mode: "direct", leg: "route", delivered: true };
  for (let i = 0; i < 3; i++)
    scheduler.schedule({ ...input, id: `direct-${i}`, now: i * 10 });
  assert.equal(scheduler.size, 2);
  assert.ok(scheduler.schedule({ ...input, id: "direct-0", now: 100 }).direct);
  assert.equal(scheduler.size, 2);
  scheduler.schedule({
    mode: "direct",
    leg: "delivery",
    id: "tick",
    now: 3060,
  });
  assert.equal(scheduler.size, 1);
  scheduler.schedule({
    mode: "direct",
    leg: "delivery",
    id: "tick",
    now: 3140,
  });
  assert.equal(scheduler.size, 0);
  scheduler.schedule({ ...input, id: "clear-me", now: 3200 });
  scheduler.clear();
  assert.equal(scheduler.size, 0);
  assert.ok(scheduler.schedule({ ...input, id: "clear-me", now: 3200 }).direct);
});

test("invalid direct modes and clocks cannot manufacture a flight", () => {
  const { schedule } = createMailSchedule();
  const input = { id: "note", leg: "route", mode: "direct", delivered: true };
  for (const change of [
    { now: NaN },
    { now: Infinity },
    { now: -1 },
    { now: 0, mode: "bypass" },
    { now: 0, leg: "imagined" },
  ])
    assert.deepEqual(schedule({ ...input, ...change }), {
      inbound: null,
      outbound: null,
      direct: null,
    });
});
