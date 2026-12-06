import test from "node:test";
import assert from "node:assert/strict";
import {
  RouteTracker,
  routeRecords,
  isFresh,
  roleSlot,
  machineTeams,
  agentIdentity,
  agentProvider,
  providerMatches,
  agentTitle,
  teamFresh,
  teamTelemetryFresh,
  teamRoutingAvailable,
  controllerFacts,
} from "../src/telemetry.js";
import { createMailSchedule } from "../src/mail-schedule.js";
const now = 1000;
function machine(id = "alpha") {
  return {
    id,
    label: id,
    online: true,
    stale: false,
    state: {
      updated: now,
      agents: [
        { name: "studio-architect", role: "architect", model: "opus" },
        { name: "studio-worker-2", role: "worker", model: "haiku" },
      ],
      hops: [
        { id: "a", t: 999, from: "studio-architect", to: "studio-worker-2" },
      ],
      deliveries: [],
    },
  };
}
test("historical initial snapshot is visible but never animates as live work", () => {
  const t = new RouteTracker();
  const r = t.ingest(machine(), now);
  assert.equal(r.events.length, 1);
  assert.equal(r.animate.length, 0);
});
test("same names on different machines never collide", () => {
  const t = new RouteTracker();
  t.ingest(machine(), now);
  assert.equal(t.ingest(machine("beta"), now).animate.length, 0);
  assert.notEqual(
    routeRecords(machine())[0].key,
    routeRecords(machine("beta"))[0].key,
  );
});
test("route does not claim delivery without a matching recipient record", () => {
  const m = machine();
  m.state.deliveries = [{ id: "a", to: "different-worker", kind: "delivered" }];
  assert.equal(routeRecords(m)[0].delivery, "unconfirmed");
  m.state.deliveries.push({
    id: "a",
    to: "studio-worker-2",
    kind: "held",
    t: now,
  });
  assert.equal(routeRecords(m)[0].delivery, "held");
});
test("a newly confirmed delivery produces only its delivery leg once", () => {
  const t = new RouteTracker(),
    m = machine();
  t.ingest(m, now);
  m.state.deliveries = [
    { id: "a", to: "studio-worker-2", kind: "delivered", t: now },
  ];
  assert.equal(t.ingest(m, now).animate[0].leg, "delivery");
  assert.equal(t.ingest(m, now).animate.length, 0);
});
test("new fresh routes animate, old routes and future timestamps do not", () => {
  const t = new RouteTracker(),
    m = machine();
  t.ingest(m, now);
  m.state.hops.push({ ...m.state.hops[0], id: "b" });
  assert.equal(t.ingest(m, now).animate.length, 1);
  m.state.hops.push({ ...m.state.hops[0], id: "c", t: 2000 });
  assert.equal(t.ingest(m, now).animate.length, 0);
});
test("frozen upstream data becomes stale even if the HTTP server keeps replying", () => {
  const m = machine();
  assert.equal(isFresh(m, 1013), false);
  m.state.updated = 0;
  assert.equal(isFresh(m, now), false);
});
test("lost source reconnects without replaying outage history", () => {
  const t = new RouteTracker(),
    m = machine();
  t.ingest(m, now);
  m.online = false;
  t.ingest(m, now);
  m.online = true;
  m.state.hops.push({ ...m.state.hops[0], id: "b" });
  assert.equal(t.ingest(m, now).animate.length, 0);
});
test("worker station uses identity, not array order", () =>
  assert.equal(
    roleSlot({ name: "studio-worker-2", role: "worker" }, 0),
    "worker-2",
  ));
test("delayed delivery uses its own timestamp, not the original old route timestamp", () => {
  const t = new RouteTracker(),
    m = machine();
  m.state.hops[0].t = 900;
  t.ingest(m, now);
  m.state.deliveries = [
    { id: "a", to: "studio-worker-2", kind: "delivered", t: now },
  ];
  assert.equal(t.ingest(m, now).animate[0].leg, "delivery");
});
test("router retries produce one journal entry and preserve latest occurrence", () => {
  const m = machine();
  m.state.hops.push({ ...m.state.hops[0], t: now });
  const r = routeRecords(m);
  assert.equal(r.length, 1);
  assert.equal(r[0].t, now);
});
test("malformed hop and delivery metadata cannot discard healthy agent telemetry", () => {
  const m = machine();
  m.state.hops.push(null, 7, { to: [], p: null });
  m.state.deliveries = { unexpected: "object" };
  assert.equal(routeRecords(m).length, 1);
  m.state.hops = {};
  assert.equal(routeRecords(m).length, 0);
});

function inventoryMachine(workspace = "wA") {
  const m = machine();
  m.inventory = { online: true, stale: false, updated: now };
  m.boardTeamId = `alpha:${workspace}`;
  m.routingAvailable = true;
  m.teams = [
    {
      id: m.boardTeamId,
      workspaceId: workspace,
      label: "Mixed development team",
      routingAvailable: true,
      terminalAvailable: true,
      agents: m.state.agents.map((a, i) => ({
        ...a,
        id: `alpha:${workspace}:${workspace}:p${i + 1}`,
        pane: `${workspace}:p${i + 1}`,
        provider: i ? "codex" : "claude",
        providerVerified: true,
        model: i ? "gpt-6.1-terra" : "claude-opus-4-6",
      })),
    },
  ];
  return m;
}
test("same role and name in different workspaces never share a node identity", () => {
  const m = machine(),
    agent = { name: "studio-main", role: "main", pane: "p1" };
  assert.notEqual(
    agentIdentity(m, { workspaceId: "wA" }, agent),
    agentIdentity(m, { workspaceId: "wB" }, agent),
  );
  assert.notEqual(
    agentIdentity(m, { workspaceId: "wA" }, agent),
    agentIdentity({ ...m, id: "beta" }, { workspaceId: "wA" }, agent),
  );
});
test("mixed teams keep each provider and complete actual model independently", () => {
  const m = inventoryMachine(),
    team = machineTeams(m)[0];
  assert.deepEqual(team.agents.map(agentProvider), ["claude", "codex"]);
  assert.equal(team.agents[1].model, "gpt-6.1-terra");
  assert.equal(agentTitle(team.agents[1]), "Codex 2");
  assert.equal(
    team.agents.filter((a) => providerMatches(a, "codex")).length,
    1,
  );
  assert.equal(team.agents.filter((a) => providerMatches(a, "all")).length, 2);
});
test("empty Codex inventory remains empty rather than inventing a second team", () => {
  const m = inventoryMachine();
  m.teams[0].agents.forEach((a) => (a.provider = "claude"));
  assert.equal(
    machineTeams(m)
      .flatMap((t) => t.agents)
      .filter((a) => providerMatches(a, "codex")).length,
    0,
  );
  m.teams = [];
  assert.equal(machineTeams(m).length, 0);
  assert.equal(routeRecords(m).length, 0);
});
test("authoritative provider is never overwritten by a conflicting model label", () => {
  assert.equal(agentProvider({ provider: "codex", model: "opus" }), "codex");
  assert.equal(
    agentProvider({ provider: "unknown", model: "gpt-6" }),
    "unknown",
  );
});
test("board routes use only bound workspace identities, not identical extra-team names", () => {
  const m = inventoryMachine();
  m.teams.push({
    ...m.teams[0],
    id: "alpha:wB",
    workspaceId: "wB",
    routingAvailable: false,
    agents: m.teams[0].agents.map((a) => ({
      ...a,
      id: a.id.replaceAll("wA", "wB"),
    })),
  });
  const r = routeRecords(m)[0];
  assert.equal(r.teamId, "alpha:wA");
  assert.equal(r.fromKey, "alpha:wA:wA:p1");
  assert.equal(r.toKey, "alpha:wA:wA:p2");
  m.routingAvailable = false;
  assert.equal(routeRecords(m).length, 0);
});
test("ambiguous same-name agents within the board workspace cannot receive drawn routes", () => {
  const m = inventoryMachine();
  m.teams[0].agents.push({ ...m.teams[0].agents[0], id: "alpha:wA:wA:p9" });
  assert.equal(routeRecords(m).length, 0);
});
test("A to B to A workspace switches each seed history without live replay", () => {
  const t = new RouteTracker(),
    a = inventoryMachine("wA"),
    b = inventoryMachine("wB");
  t.ingest(a, now);
  b.state.hops.push({ ...b.state.hops[0], id: "b" });
  assert.equal(t.ingest(b, now).animate.length, 0);
  a.state.hops.push({ ...a.state.hops[0], id: "new-in-A" });
  assert.equal(t.ingest(a, now).animate.length, 0);
  assert.notEqual(routeRecords(a)[0].key, routeRecords(b)[0].key);
});
test("inventory freshness is independent of cached board freshness and expires at twenty seconds", () => {
  const m = inventoryMachine();
  m.state.updated = now - 30;
  assert.equal(isFresh(m, now), false);
  assert.equal(teamFresh(m, now), true);
  assert.equal(teamFresh(m, now + 20), false);
  m.inventory.stale = true;
  assert.equal(teamFresh(m, now), false);
});

function concurrentTeams() {
  const m = inventoryMachine("wA"),
    second = inventoryMachine("wB").teams[0];
  m.teams.push(second);
  for (const team of m.teams)
    team.telemetry = {
      online: true,
      stale: false,
      updated: now,
      state: structuredClone(m.state),
    };
  return m;
}
test("simultaneous team feeds retain separate routes even with identical message and agent names", () => {
  const m = concurrentTeams(),
    records = routeRecords(m);
  assert.equal(records.length, 2);
  assert.notEqual(records[0].key, records[1].key);
  assert.notEqual(records[0].fromKey, records[1].fromKey);
  assert.deepEqual(
    new Set(records.map((r) => r.teamId)),
    new Set(["alpha:wA", "alpha:wB"]),
  );
});
test("a missing legacy primary board does not disable independent attached team feeds", () => {
  const m = concurrentTeams();
  m.boardTeamId = null;
  m.routingAvailable = false;
  m.online = false;
  m.state.updated = 0;
  assert.equal(routeRecords(m).length, 2);
  assert.equal(teamRoutingAvailable(m, m.teams[1]), true);
  assert.equal(teamTelemetryFresh(m, m.teams[1], now), true);
});
test("one stale team does not suppress new routes from its fresh sibling", () => {
  const m = concurrentTeams(),
    tracker = new RouteTracker();
  tracker.ingest(m, now);
  m.teams[0].telemetry.stale = true;
  for (const team of m.teams)
    team.telemetry.state.hops.push({
      ...team.telemetry.state.hops[0],
      id: "new",
    });
  const result = tracker.ingest(m, now);
  assert.equal(result.animate.length, 1);
  assert.equal(result.animate[0].teamId, "alpha:wB");
});
test("removing and rejoining one team never reseeds its continuously connected sibling", () => {
  const m = concurrentTeams(),
    tracker = new RouteTracker();
  tracker.ingest(m, now);
  const removed = m.teams.shift();
  m.teams[0].telemetry.state.hops.push({
    ...m.teams[0].telemetry.state.hops[0],
    id: "sibling-new",
  });
  assert.equal(tracker.ingest(m, now).animate.length, 1);
  removed.telemetry.state.hops.push({
    ...removed.telemetry.state.hops[0],
    id: "outage-history",
  });
  m.teams.unshift(removed);
  assert.equal(tracker.ingest(m, now).animate.length, 0);
});
test("controller supplied label never proves a live session or model", () => {
  const facts = controllerFacts({ label: "Controller" }, now);
  assert.equal(facts.sessionObserved, false);
  assert.equal(facts.model, null);
  assert.equal(facts.task, null);
  assert.equal(facts.status, "Activity unknown");
});
test("controller reachability alone cannot turn task or model hints into observed agent activity", () => {
  const controller = {
    online: true,
    stale: false,
    updated: now,
    healthObserved: true,
    sessionObserved: false,
    status: "working",
    task: "unverified task",
    model: "unverified model",
    modelVerified: true,
  };
  const facts = controllerFacts(controller, now);
  assert.equal(facts.healthObserved, true);
  assert.equal(facts.sessionObserved, false);
  assert.equal(facts.model, null);
  assert.equal(facts.task, null);
  assert.equal(facts.status, "controller reachable · session unknown");
});
test("controller verified session exposes current task and model only while fresh", () => {
  const controller = {
    online: true,
    stale: false,
    updated: now,
    healthObserved: true,
    sessionObserved: true,
    status: "working",
    task: "Reviewing team output",
    model: "actual-session-model",
    modelVerified: true,
  };
  assert.equal(controllerFacts(controller, now).model, "actual-session-model");
  assert.equal(controllerFacts(controller, now).task, "Reviewing team output");
  assert.equal(controllerFacts(controller, now + 20).model, null);
  assert.equal(controllerFacts(controller, now + 20).task, null);
  controller.modelVerified = false;
  assert.equal(controllerFacts(controller, now).model, null);
});
test("a reported offline controller is distinct from an unobserved controller", () => {
  assert.equal(
    controllerFacts(
      {
        online: false,
        stale: false,
        updated: now,
        healthObserved: true,
        sessionObserved: false,
      },
      now,
    ).status,
    "controller offline",
  );
});

test("switching runtime feeds within the same workspace seeds its own route history", () => {
  const m = concurrentTeams(),
    tracker = new RouteTracker();
  m.teams[0].runtimeId = "legacy";
  tracker.ingest(m, now);
  m.teams[0].runtimeId = "claude";
  m.teams[0].telemetry.state.hops.push({
    ...m.teams[0].telemetry.state.hops[0],
    id: "new-runtime-history",
  });
  assert.equal(tracker.ingest(m, now).animate.length, 0);
  m.teams[0].telemetry.state.hops.push({
    ...m.teams[0].telemetry.state.hops[0],
    id: "new-runtime-live",
  });
  assert.equal(tracker.ingest(m, now).animate.length, 1);
});

test("an observed controller session does not claim working when its status hook is stale", () => {
  const facts = controllerFacts(
    {
      online: true,
      stale: false,
      updated: now,
      healthObserved: true,
      sessionObserved: true,
      status: "working",
      statusObserved: false,
    },
    now,
  );
  assert.equal(facts.sessionObserved, true);
  assert.equal(facts.statusObserved, false);
  assert.equal(facts.status, "Session observed · activity unknown");
});

function explicitMachine() {
  const m = machine();
  const hop = m.state.hops[0];
  Object.assign(hop, {
    decision: "forward",
    verified: true,
    text: "Short excerpt",
  });
  m.state.feed = [
    {
      ...hop,
      kind: "route",
      addressed: hop.to,
      to: [hop.to],
    },
  ];
  return m;
}

test("explicit peer addressing requires corroboration from the same router occurrence", () => {
  const m = explicitMachine();
  const record = routeRecords(m)[0];
  assert.equal(record.communicationMode, "direct");
  assert.equal(record.addressed, "studio-worker-2");
  assert.equal(record.addressedTitle, "Haiku 2");
  assert.equal(record.delivery, "unconfirmed");
  assert.notEqual(record.fromKey, record.toKey);
  m.state.feed[0].t += 0.0005;
  assert.equal(routeRecords(m)[0].communicationMode, "direct");
});

test("auto, broadcast, escalation, self-addressed and uncorroborated notes stay routed", () => {
  const changes = [
    (m) => {
      m.state.feed[0].addressed = "auto";
    },
    (m) => {
      m.state.feed[0].decision = "broadcast";
    },
    (m) => {
      m.state.hops[0].decision = "escalate";
    },
    (m) => {
      m.state.feed[0].to.push("studio-architect");
    },
    (m) => {
      m.state.feed[0].from = "another-sender";
    },
    (m) => {
      m.state.feed[0].id = "other-message";
    },
    (m) => {
      m.state.feed[0].t += 0.002;
    },
    (m) => {
      m.state.feed[0].t = NaN;
    },
    (m) => {
      m.state.feed[0].to = ["studio-architect"];
    },
    (m) => {
      m.state.feed[0].kind = "delivered";
    },
    (m) => {
      m.state.feed[0].addressed = { to: "studio-worker-2" };
    },
    (m) => {
      m.state.feed = [null, 7, {}];
    },
    (m) => {
      m.state.feed = {};
    },
    (m) => {
      m.state.feed = [];
      m.state.hops[0].addressed = "studio-worker-2";
    },
    (m) => {
      m.state.hops[0].to = m.state.hops[0].from;
      m.state.feed[0].to = [m.state.hops[0].from];
      m.state.feed[0].addressed = m.state.hops[0].from;
    },
  ];
  for (const change of changes) {
    const m = explicitMachine();
    change(m);
    assert.equal(routeRecords(m)[0].communicationMode, "routed");
  }
});

test("conflicting matching feed rows cannot lend an invented explicit address", () => {
  const m = explicitMachine();
  m.state.feed.push({ ...m.state.feed[0] });
  assert.equal(routeRecords(m)[0].communicationMode, "direct");
  m.state.feed[1].addressed = "auto";
  assert.equal(routeRecords(m)[0].communicationMode, "routed");
  assert.equal(routeRecords(m)[0].addressed, null);
});

test("matching feed proof is confined to its own machine, runtime and team", () => {
  const m = concurrentTeams();
  const source = explicitMachine().state;
  m.teams[0].telemetry.state = structuredClone(source);
  m.teams[1].telemetry.state.hops[0].decision = "forward";
  const [first, second] = routeRecords(m);
  assert.equal(first.communicationMode, "direct");
  assert.equal(second.communicationMode, "routed");
  assert.notEqual(first.key, second.key);
  assert.equal(routeRecords(machine("beta"))[0].communicationMode, "routed");
});

test("only a late confirmed direct delivery creates a peer flight, and never replays after reconnect", () => {
  const m = explicitMachine(),
    tracker = new RouteTracker();
  const scheduler = createMailSchedule();
  assert.equal(tracker.ingest(m, now).animate.length, 0);
  const hop = { ...m.state.hops[0], id: "new-note", t: now };
  m.state.hops.push(hop);
  m.state.feed.push({ ...m.state.feed[0], id: hop.id, t: hop.t });
  const route = tracker.ingest(m, now).animate[0];
  const schedule = (event, time) =>
    scheduler.schedule({
      id: event.key,
      mode: event.communicationMode,
      leg: event.leg,
      delivered: event.delivery === "delivered",
      now: time,
    });
  assert.equal(schedule(route, 0).direct, null);
  m.state.deliveries = [{ id: hop.id, to: hop.to, kind: "held", t: now }];
  assert.equal(tracker.ingest(m, now).animate.length, 0);
  m.state.updated = now + 30;
  m.state.deliveries = [
    { id: hop.id, to: hop.to, kind: "delivered", t: now + 30 },
  ];
  const confirmation = tracker.ingest(m, now + 30).animate[0];
  assert.equal(confirmation.leg, "delivery");
  assert.equal(schedule(confirmation, 5000).direct.start, 5840);
  assert.equal(tracker.ingest(m, now + 30).animate.length, 0);
  m.online = false;
  tracker.ingest(m, now + 30);
  m.online = true;
  assert.equal(tracker.ingest(m, now + 30).animate.length, 0);
});

function savedNoteMachine() {
  const m = explicitMachine(),
    hop = m.state.hops[0];
  hop.messageKey = `${hop.id}:${hop.from}`;
  m.state.messageDetails = {
    [hop.messageKey]: {
      source: "saved-note",
      routeTime: hop.t,
      text: "The full saved original note, beyond the short preview.",
      textTruncated: false,
      routerTrimmed: false,
    },
  };
  return m;
}

test("a saved original replaces only its exact occurrence's excerpt", () => {
  const m = savedNoteMachine(),
    hop = m.state.hops[0];
  const original = routeRecords(m)[0];
  assert.equal(original.text, m.state.messageDetails[hop.messageKey].text);
  assert.equal(original.originalExcerpt, hop.text);
  assert.equal(original.source, "saved-note");
  assert.equal(original.textTruncated, false);
  assert.equal(original.routerTrimmed, false);
  m.state.messageDetails[hop.messageKey].textTruncated = true;
  m.state.messageDetails[hop.messageKey].routerTrimmed = true;
  m.state.feed[0].trimmed = true;
  assert.equal(routeRecords(m)[0].textTruncated, true);
  assert.equal(routeRecords(m)[0].routerTrimmed, true);
  assert.equal(routeRecords(m)[0].text, hop.text);
});

test("wrong occurrence, key, source, type or oversized saved details fall back honestly", () => {
  for (const change of [
    (m, h, d) => {
      d.routeTime += 0.001;
    },
    (m, h, d) => {
      d.routeTime = String(h.t);
    },
    (m, h, d) => {
      d.source = "guessed-note";
    },
    (m, h, d) => {
      d.text = "x".repeat(4097);
    },
    (m, h, d) => {
      d.text = {};
    },
    (m, h, d) => {
      delete d.textTruncated;
    },
    (m, h, d) => {
      d.routerTrimmed = "false";
    },
    (m, h, d) => {
      d.routerTrimmed = true;
    },
    (m, h) => {
      h.routerTrimmed = true;
    },
    (m) => {
      m.state.feed[0].trimmed = true;
    },
    (m, h) => {
      h.messageKey = "other:sender";
    },
    (m) => {
      m.state.messageDetails = [];
    },
    (m) => {
      delete m.state.messageDetails;
    },
  ]) {
    const m = savedNoteMachine(),
      h = m.state.hops[0];
    change(m, h, m.state.messageDetails[h.messageKey]);
    const result = routeRecords(m)[0];
    assert.equal(result.text, h.text);
    assert.equal(result.source, "route-excerpt");
    assert.equal(result.textTruncated, true);
  }
});

test("saved-note limits count Unicode characters consistently with the board", () => {
  const m = savedNoteMachine(),
    h = m.state.hops[0],
    d = m.state.messageDetails[h.messageKey];
  d.text = "🙂".repeat(4096);
  assert.equal(routeRecords(m)[0].source, "saved-note");
  d.text += "a";
  assert.equal(routeRecords(m)[0].source, "route-excerpt");
});

test("a newest retry cannot inherit an older saved note occurrence", () => {
  const m = savedNoteMachine(),
    hop = m.state.hops[0];
  const newer = { ...hop, t: hop.t + 15 };
  m.state.hops.push(newer);
  m.state.feed.push({ ...m.state.feed[0], t: newer.t });
  assert.equal(routeRecords(m)[0].source, "route-excerpt");
  m.state.messageDetails[hop.messageKey].routeTime = newer.t;
  assert.equal(routeRecords(m)[0].source, "saved-note");
});

test("delivery receipts require matching sender and a finite timestamp after their route", () => {
  const m = explicitMachine(),
    hop = m.state.hops[0];
  const valid = {
    id: hop.id,
    from: hop.from,
    to: hop.to,
    kind: "delivered",
    t: now,
  };
  for (const change of [
    { from: "another-sender" },
    { from: null },
    { t: null },
    { t: undefined },
    { t: true },
    { t: String(now) },
    { t: NaN },
    { t: Infinity },
    { t: hop.t - 0.002 },
    { kind: "claimed-delivery" },
  ]) {
    m.state.deliveries = [{ ...valid, ...change }];
    assert.equal(routeRecords(m)[0].delivery, "unconfirmed");
  }
  m.state.deliveries = [{ ...valid, t: hop.t - 0.0005 }];
  assert.equal(routeRecords(m)[0].delivery, "delivered");
  delete m.state.deliveries[0].from;
  assert.equal(
    routeRecords(m)[0].delivery,
    "delivered",
    "older schemas without a from field still join by scoped ID and recipient",
  );
});

test("a previous attempt's receipt cannot confirm a newer router retry", () => {
  const m = explicitMachine(),
    hop = m.state.hops[0];
  m.state.deliveries = [
    { id: hop.id, from: hop.from, to: hop.to, kind: "delivered", t: hop.t + 1 },
  ];
  m.state.hops.push({ ...hop, t: hop.t + 15 });
  m.state.feed.push({ ...m.state.feed[0], t: hop.t + 15 });
  assert.equal(routeRecords(m)[0].delivery, "unconfirmed");
  m.state.deliveries.push({ ...m.state.deliveries[0], t: hop.t + 16 });
  assert.equal(routeRecords(m)[0].delivery, "delivered");
});

test("a new already-delivered explicit note produces exactly one direct flight", () => {
  const m = explicitMachine(),
    tracker = new RouteTracker();
  const scheduler = createMailSchedule();
  tracker.ingest(m, now);
  const hop = { ...m.state.hops[0], id: "new-confirmed-note", t: now };
  m.state.hops.push(hop);
  m.state.feed.push({ ...m.state.feed[0], id: hop.id, t: hop.t });
  m.state.deliveries = [
    { id: hop.id, from: hop.from, to: hop.to, kind: "delivered", t: now },
  ];
  const events = tracker.ingest(m, now).animate;
  assert.equal(events.length, 1);
  const event = events[0];
  assert.equal(event.leg, "route");
  const planned = scheduler.schedule({
    id: event.key,
    mode: event.communicationMode,
    leg: event.leg,
    delivered: event.delivery === "delivered",
    now: 0,
  });
  assert.deepEqual(planned, {
    inbound: null,
    outbound: null,
    direct: { gestureStart: 0, start: 840, duration: 2100 },
  });
  assert.equal(tracker.ingest(m, now).animate.length, 0);
});

test("a future receipt stays visible but cannot launch a direct flight until its clock is plausible", () => {
  const m = explicitMachine(),
    tracker = new RouteTracker();
  const scheduler = createMailSchedule();
  tracker.ingest(m, now);
  const hop = { ...m.state.hops[0], id: "future-confirmation", t: now };
  m.state.hops.push(hop);
  m.state.feed.push({ ...m.state.feed[0], id: hop.id, t: hop.t });
  m.state.deliveries = [
    { id: hop.id, from: hop.from, to: hop.to, kind: "delivered", t: now + 6 },
  ];
  const first = tracker.ingest(m, now);
  assert.equal(
    first.events.find((event) => event.id === hop.id).delivery,
    "delivered",
  );
  assert.equal(first.animate[0].delivery, "unconfirmed");
  const plan = (event, time) =>
    scheduler.schedule({
      id: event.key,
      mode: event.communicationMode,
      leg: event.leg,
      delivered: event.delivery === "delivered",
      now: time,
    });
  assert.equal(plan(first.animate[0], 0).direct, null);
  const confirmation = tracker.ingest(m, now + 1).animate;
  assert.equal(confirmation.length, 1);
  assert.equal(confirmation[0].leg, "delivery");
  assert.equal(plan(confirmation[0], 1000).direct.start, 1840);
  assert.equal(tracker.ingest(m, now + 1).animate.length, 0);
});

test("invalid delivery metadata never consumes a later valid confirmation", () => {
  const m = explicitMachine(),
    tracker = new RouteTracker();
  const hop = m.state.hops[0];
  m.state.deliveries = [
    { id: hop.id, from: hop.from, to: hop.to, kind: "delivered", t: true },
  ];
  tracker.ingest(m, now);
  m.state.deliveries[0].t = now;
  assert.equal(tracker.ingest(m, now).animate[0].leg, "delivery");
  assert.equal(tracker.ingest(m, now).animate.length, 0);
});
