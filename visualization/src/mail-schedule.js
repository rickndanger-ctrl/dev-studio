const FLIGHT_DURATION = 2100;
const HANDOFF_DELAY = 650;

// All times are milliseconds on the caller's visual clock. Wall time must not
// advance a plane ahead of its throw when a busy scene renders fewer frames.
export function createMailSchedule({
  maxEntries = 256,
  retentionMs = 30000,
} = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1)
    throw new RangeError("Mail schedule capacity must be a positive integer");
  if (!Number.isFinite(retentionMs) || retentionMs < 0)
    throw new RangeError("Mail schedule retention must be nonnegative");
  const deadlines = new Map();
  const delay = (value, fallback) =>
    Number.isFinite(value) ? Math.max(0, value) : fallback;
  const spec = (gestureStart, throwDelay) => ({
    gestureStart,
    start: gestureStart + throwDelay,
    duration: FLIGHT_DURATION,
  });
  const remember = (key, entry) => {
    deadlines.delete(key);
    deadlines.set(key, entry);
    while (deadlines.size > maxEntries)
      deadlines.delete(deadlines.keys().next().value);
  };

  function schedule({
    id,
    replay = false,
    leg,
    mode = "routed",
    delivered = false,
    now,
    sendDelay = 840,
    routerDelay = 280,
  } = {}) {
    const result = { inbound: null, outbound: null, direct: null };
    if (
      typeof id !== "string" ||
      !id ||
      (leg !== "route" && leg !== "delivery") ||
      (mode !== "routed" && mode !== "direct") ||
      !Number.isFinite(now) ||
      now < 0
    )
      return result;
    for (const [key, entry] of deadlines)
      if (entry.expiresAt <= now) deadlines.delete(key);

    const key = `${replay === true ? "recorded" : "live"}:${mode}:${id}`;
    if (mode === "direct") {
      // A saved replay may be restarted deliberately. Live repeats and a late
      // duplicate confirmation must not throw the same note a second time.
      if (replay === true && leg === "route") deadlines.delete(key);
      if (delivered !== true || deadlines.has(key)) return result;
      result.direct = spec(now, delay(sendDelay, 840));
      remember(key, {
        expiresAt: result.direct.start + result.direct.duration + retentionMs,
      });
      return result;
    }
    if (leg === "route") {
      result.inbound = spec(now, delay(sendDelay, 840));
      const readyAt = result.inbound.start + FLIGHT_DURATION + HANDOFF_DELAY;
      // Replaying the same event starts a new recorded sequence, without
      // replacing the live event's pending handoff deadline.
      remember(key, { readyAt, expiresAt: readyAt + retentionMs });
    }
    if (delivered === true)
      result.outbound = spec(
        Math.max(now, deadlines.get(key)?.readyAt ?? now),
        delay(routerDelay, 280),
      );
    return result;
  }

  return {
    schedule,
    clear() {
      deadlines.clear();
    },
    get size() {
      return deadlines.size;
    },
  };
}
