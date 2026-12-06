// Friendly lounge entertainment only: never changes real agent state, routing,
// or productivity. The two participants must already be on their own breaks.
const RACE_SECONDS = 8;
const OUTCOME_SECONDS = 2;
const COOLDOWN_SECONDS = 8;
const SETTLED_SECONDS = 0.65;
const EPSILON = 1e-7;
const RESTING = new Set(["idle", "done"]);

function eligible(agent, outing) {
  return (
    agent?.fresh === true &&
    agent.visible !== false &&
    agent.role !== "router" &&
    RESTING.has(String(agent.status ?? "").toLowerCase()) &&
    outing?.activity === "lounge" &&
    outing.walking === false &&
    outing.atDesk === false &&
    Number.isFinite(outing.standing) &&
    outing.standing >= 0.98 &&
    Number.isFinite(outing.phase) &&
    outing.phase >= SETTLED_SECONDS &&
    outing.spotId != null
  );
}

/** Call after officeBreaks.update with that same roster and outings Map.
 * Returned time is phase-local visual time, frozen exactly when motion is off.
 * Invalid/stale/hidden/duty participants still abort immediately while paused.
 * Optional officeBreaks.ensureLoungeTime keeps a new match inside bounded dwell.
 */
export function createLoungeContest({ officeBreaks } = {}) {
  let match = null;
  let cooldown = 0;
  let round = 0;
  const played = new Map();

  function poses() {
    if (!match) return new Map();
    const outcome = match.elapsed + EPSILON >= RACE_SECONDS;
    const time = Math.max(0, match.elapsed - (outcome ? RACE_SECONDS : 0));
    return new Map(
      match.ids.map((id, index) => [
        id,
        {
          brand:
            (index + Math.floor(match.round / 2)) % 2 === 0 ? "MoYu" : "GAN16",
          phase: outcome
            ? index === match.round % 2
              ? "win"
              : "lose"
            : "race",
          time,
        },
      ]),
    );
  }

  function update({
    delta = 0,
    motion = true,
    agents = [],
    outings = new Map(),
  } = {}) {
    const dt =
      motion === true && Number.isFinite(delta)
        ? Math.max(0, Math.min(0.1, delta))
        : 0;
    const roster = new Map();
    const duplicate = new Set();
    for (const agent of agents) {
      if (agent?.id == null) continue;
      if (roster.has(agent.id)) duplicate.add(agent.id);
      roster.set(agent.id, agent);
    }
    const visitors = new Map();
    for (const [id, agent] of roster) {
      const outing = outings.get(id);
      if (!duplicate.has(id) && eligible(agent, outing))
        visitors.set(id, outing);
    }
    for (const id of played.keys()) if (!roster.has(id)) played.delete(id);

    if (match) {
      if (
        match.ids.some(
          (id, index) =>
            !visitors.has(id) || visitors.get(id).spotId !== match.spots[index],
        )
      ) {
        match = null;
        cooldown = COOLDOWN_SECONDS;
        return new Map();
      }
      match.elapsed += dt;
      if (match.elapsed + EPSILON >= RACE_SECONDS + OUTCOME_SECONDS) {
        match = null;
        cooldown = COOLDOWN_SECONDS;
      }
      return poses();
    }
    if (!dt) return new Map();
    cooldown = Math.max(0, cooldown - dt);
    if (cooldown > EPSILON) return new Map();

    const candidates = [...visitors.keys()].sort(
      (a, b) =>
        (played.get(a) ?? 0) - (played.get(b) ?? 0) ||
        String(a).localeCompare(String(b)),
    );
    if (candidates.length < 2) return new Map();
    const first = candidates[0];
    const second = candidates.find(
      (id) =>
        id !== first && visitors.get(id).spotId !== visitors.get(first).spotId,
    );
    if (second == null) return new Map();
    const ids = [first, second].sort((a, b) =>
      String(a).localeCompare(String(b)),
    );
    if (
      officeBreaks?.ensureLoungeTime &&
      !ids.every((id) =>
        officeBreaks.ensureLoungeTime(id, RACE_SECONDS + OUTCOME_SECONDS),
      )
    )
      return new Map();

    match = {
      ids,
      spots: ids.map((id) => visitors.get(id).spotId),
      elapsed: 0,
      round: round++,
    };
    for (const id of ids) played.set(id, (played.get(id) ?? 0) + 1);
    return poses();
  }
  return {
    update,
    reset() {
      match = null;
      cooldown = 0;
      round = 0;
      played.clear();
    },
  };
}
