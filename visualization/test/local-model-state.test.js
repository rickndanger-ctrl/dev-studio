import test from "node:test";
import assert from "node:assert/strict";
import { localModelFacts } from "../src/local-model-state.js";

test("only fresh observed inference switches the resident to floor work", () => {
  const state = {
    activity: "working",
    activityObserved: true,
    lastSeen: 100,
    loaded: true,
  };
  assert.equal(localModelFacts(state, 102).working, true);
  for (const bad of [
    undefined,
    { ...state, activityObserved: false },
    { ...state, lastSeen: 80 },
    { ...state, lastSeen: 200 },
    { ...state, lastSeen: "bad" },
    { ...state, activity: "loaded" },
  ]) {
    assert.equal(localModelFacts(bad, 102).working, false);
    assert.equal(localModelFacts(bad, 102).observed, false);
  }
  assert.equal(localModelFacts(state, 102, false).working, false);
  assert.equal(
    localModelFacts({ ...state, activity: "idle" }, 102).status,
    "Off duty",
  );
});

test("runtime availability and loaded state remain separate from observed work", () => {
  const state = {
    activity: "unknown",
    activityObserved: false,
    lastSeen: 100,
    loaded: true,
    available: true,
    runtimeOnline: true,
  };
  assert.equal(localModelFacts(state, 102).loaded, true);
  assert.equal(localModelFacts(state, 102).working, false);
  assert.equal(
    localModelFacts({ ...state, runtimeOnline: false }, 102).status,
    "Local runtime offline",
  );
  assert.equal(
    localModelFacts({ ...state, available: false }, 102).status,
    "Local model unavailable",
  );
  assert.equal(
    localModelFacts(
      {
        ...state,
        activity: "working",
        activityObserved: true,
        runtimeOnline: false,
      },
      102,
    ).working,
    false,
  );
  assert.equal(localModelFacts(state, 120).loaded, null);
});
