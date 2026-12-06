// Cosmetic office life only. This module never changes an agent's real status or
// sends work to it. Positions are relative to its permanent workstation.
const RADIUS = 0.43;
const CELL = 0.2;
const EPSILON = 1e-7;
const RESTING = new Set(["idle", "done"]);
const ON_DUTY = new Set([
  "working",
  "waiting",
  "blocked",
  "attention",
  "waiting_input",
  "needs_input",
  "error",
]);
const DEFAULT_BOUNDS = { minX: -16.2, maxX: 16.2, minZ: -17.1, maxZ: 12.45 };
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const point = (position) => [position[0], position[2]];
const within = (p, box) =>
  p[0] >= box.minX && p[0] <= box.maxX && p[1] >= box.minZ && p[1] <= box.maxZ;
const padded = (box, amount = RADIUS) => ({
  ...box,
  minX: box.minX - amount,
  maxX: box.maxX + amount,
  minZ: box.minZ - amount,
  maxZ: box.maxZ + amount,
});

function seedFor(id) {
  let hash = 2166136261;
  for (const char of String(id))
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function intersects(a, b, box) {
  let enter = 0;
  let leave = 1;
  for (const [axis, min, max] of [
    [0, box.minX, box.maxX],
    [1, box.minZ, box.maxZ],
  ]) {
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < EPSILON) {
      if (a[axis] < min || a[axis] > max) return false;
    } else {
      const first = (min - a[axis]) / delta;
      const last = (max - a[axis]) / delta;
      enter = Math.max(enter, Math.min(first, last));
      leave = Math.min(leave, Math.max(first, last));
      if (enter > leave) return false;
    }
  }
  return true;
}

// The grid covers public aisles. A workstation is solid to everyone, including
// its owner after leaving; only that owner's authored side-door route enters it.
function createNavigation(bounds, obstacles) {
  const safeBounds = padded(bounds, -RADIUS);
  const boxes = obstacles.map((box) => padded(box));
  const clear = (a, b = a, ignoreId) =>
    within(a, safeBounds) &&
    within(b, safeBounds) &&
    !boxes.some(
      (box) =>
        (ignoreId == null || box.owner !== ignoreId) && intersects(a, b, box),
    );
  const width = Math.floor((safeBounds.maxX - safeBounds.minX) / CELL) + 1;
  const height = Math.floor((safeBounds.maxZ - safeBounds.minZ) / CELL) + 1;
  const count = width * height;
  const coordinates = (index) => [
    safeBounds.minX + (index % width) * CELL,
    safeBounds.minZ + Math.floor(index / width) * CELL,
  ];
  const blocked = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) blocked[i] = clear(coordinates(i)) ? 0 : 1;

  function connect(p) {
    const x = Math.round((p[0] - safeBounds.minX) / CELL);
    const z = Math.round((p[1] - safeBounds.minZ) / CELL);
    const options = [];
    for (let dz = -2; dz <= 2; dz += 1)
      for (let dx = -2; dx <= 2; dx += 1) {
        const nx = x + dx;
        const nz = z + dz;
        const index = nz * width + nx;
        if (
          nx >= 0 &&
          nx < width &&
          nz >= 0 &&
          nz < height &&
          !blocked[index] &&
          clear(p, coordinates(index))
        )
          options.push(index);
      }
    return options;
  }

  function route(start, goal) {
    if (!clear(start) || !clear(goal)) return null;
    if (clear(start, goal)) return [start, goal];
    const starts = connect(start);
    const goals = new Set(connect(goal));
    if (!starts.length || !goals.size) return null;
    const costs = new Float64Array(count).fill(Infinity);
    const previous = new Int32Array(count).fill(-1);
    const closed = new Uint8Array(count);
    const heap = [];
    function push(entry) {
      let index = heap.length;
      heap.push(entry);
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (heap[parent].score <= entry.score) break;
        heap[index] = heap[parent];
        index = parent;
      }
      heap[index] = entry;
    }
    function pop() {
      const first = heap[0];
      const last = heap.pop();
      if (heap.length) {
        let index = 0;
        while (index * 2 + 1 < heap.length) {
          let child = index * 2 + 1;
          if (
            child + 1 < heap.length &&
            heap[child + 1].score < heap[child].score
          )
            child += 1;
          if (heap[child].score >= last.score) break;
          heap[index] = heap[child];
          index = child;
        }
        heap[index] = last;
      }
      return first;
    }
    for (const index of starts) {
      costs[index] = distance(start, coordinates(index));
      push({ index, score: costs[index] + distance(coordinates(index), goal) });
    }
    let found = -1;
    while (heap.length) {
      const { index } = pop();
      if (closed[index]) continue;
      closed[index] = 1;
      if (goals.has(index)) {
        found = index;
        break;
      }
      const x = index % width;
      const z = Math.floor(index / width);
      const current = coordinates(index);
      for (let dz = -1; dz <= 1; dz += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dz) continue;
          const nx = x + dx;
          const nz = z + dz;
          const next = nz * width + nx;
          if (
            nx < 0 ||
            nx >= width ||
            nz < 0 ||
            nz >= height ||
            blocked[next] ||
            closed[next]
          )
            continue;
          if (dx && dz && (blocked[z * width + nx] || blocked[nz * width + x]))
            continue;
          const cost = costs[index] + CELL * (dx && dz ? Math.SQRT2 : 1);
          if (cost >= costs[next] || !clear(current, coordinates(next)))
            continue;
          costs[next] = cost;
          previous[next] = index;
          push({
            index: next,
            score: cost + distance(coordinates(next), goal),
          });
        }
    }
    if (found < 0) return null;
    const reverse = [goal];
    for (let index = found; index >= 0; index = previous[index])
      reverse.push(coordinates(index));
    const path = [start, ...reverse.reverse()];
    const smooth = [start];
    for (let index = 0; index < path.length - 1;) {
      let next = path.length - 1;
      while (next > index + 1 && !clear(path[index], path[next])) next -= 1;
      smooth.push(path[next]);
      index = next;
    }
    return smooth;
  }
  return { clear, route };
}

function newState(agent) {
  const seed = seedFor(agent.id);
  return {
    id: agent.id,
    seed,
    anchor: [...agent.position],
    world: point(agent.position),
    mode: "desk",
    phase: 0,
    standing: 0,
    heading: 0,
    gait: 0,
    idleFor: 0,
    delay: 5 + (seed % 1500) / 100,
    breakCount: 0,
    loungeExtension: 0,
    breakEligible: false,
    target: null,
    route: [],
    routeIndex: 0,
    traversed: [],
  };
}

function turn(state, heading, delta) {
  const difference = Math.atan2(
    Math.sin(heading - state.heading),
    Math.cos(heading - state.heading),
  );
  state.heading += Math.max(-delta * 8, Math.min(delta * 8, difference));
}

/** Deterministic, bounded office outings driven only by explicit fresh idle/done.
 * Paused/stale/unknown agents hold their exact pose and keep their reservation.
 * Explicitly hidden agents reset offscreen so provider filters cannot hoard spots.
 * Router nodes contribute collision geometry but never produce an outing.
 */
export function createOfficeBreaks({
  spots = [],
  obstacles = [],
  bounds = DEFAULT_BOUNDS,
  maxOutings = 4,
} = {}) {
  const states = new Map();
  const reservations = new Map();
  const destinations = spots.filter(
    (spot) =>
      ["coffee", "lounge"].includes(spot.kind) &&
      spot.position?.length === 3 &&
      spot.position.every(Number.isFinite),
  );
  let signature = "";
  let navigation;
  function release(state) {
    if (state.target && reservations.get(state.target.id) === state.id)
      reservations.delete(state.target.id);
    state.target = null;
  }
  function changeMode(state, mode) {
    state.mode = mode;
    state.phase = 0;
  }
  function returnHome(state) {
    if (
      state.mode === "returning" ||
      state.mode === "sitting" ||
      state.mode === "desk"
    )
      return;
    if (distance(state.world, point(state.anchor)) < EPSILON) {
      changeMode(state, "sitting");
      return;
    }
    // Reverse the actual traveled polyline, even if work interrupts mid-segment.
    // This guarantees the return uses the same doors and aisles as the outbound.
    state.route = [state.world.slice(), ...state.traversed.slice().reverse()];
    state.routeIndex = 1;
    changeMode(state, "returning");
  }
  function startBreak(state) {
    if (reservations.size >= maxOutings) return false;
    const [x, z] = point(state.anchor);
    const doorway = [
      [x, z],
      [x - 0.65, z - 0.4],
      [x - 1.95, z - 0.4],
    ];
    if (
      doorway.some(
        (p, index) =>
          !navigation.clear(p, doorway[Math.max(0, index - 1)], state.id),
      )
    )
      return false;
    const preferred = (state.seed + state.breakCount) % 2 ? "coffee" : "lounge";
    const choices = destinations
      .filter((spot) => !reservations.has(spot.id))
      .sort(
        (a, b) =>
          Number(b.kind === preferred) - Number(a.kind === preferred) ||
          distance(doorway[2], point(a.position)) -
            distance(doorway[2], point(b.position)) ||
          String(a.id).localeCompare(String(b.id)),
      );
    for (const spot of choices) {
      const aisle = navigation.route(doorway[2], point(spot.position));
      if (!aisle) continue;
      state.target = spot;
      reservations.set(spot.id, state.id);
      state.route = [...doorway, ...aisle.slice(1)];
      state.routeIndex = 1;
      state.traversed = [doorway[0]];
      state.breakCount += 1;
      state.loungeExtension = 0;
      changeMode(state, "standing");
      return true;
    }
    return false;
  }
  function advance(state, delta, resting) {
    if (!resting) {
      state.idleFor = 0;
      returnHome(state);
    }
    state.phase += delta;
    if (state.mode === "desk") {
      if (resting) {
        state.idleFor += delta;
        if (state.idleFor >= state.delay) {
          // Stay in the queue when the room is busy. A fresh retry timer here
          // could repeatedly miss short openings and starve one workstation.
          if (reservations.size >= maxOutings) return;
          state.idleFor = 0;
          // Bounded retries if another person owns a spot or this station has no
          // safe exit. Never invent an accessible destination or teleport there.
          state.delay = 5 + (state.seed % 300) / 100;
          startBreak(state);
        }
      }
      return;
    }
    if (state.mode === "standing") {
      state.standing = Math.min(1, state.standing + delta / 0.8);
      turn(state, -Math.PI / 2, delta);
      if (state.standing === 1) changeMode(state, "walking");
    } else if (state.mode === "walking" || state.mode === "returning") {
      const returning = state.mode === "returning";
      let remaining =
        delta * (returning ? 3.15 : 1.45 + (state.seed % 30) / 100);
      while (remaining > EPSILON && state.routeIndex < state.route.length) {
        const target = state.route[state.routeIndex];
        const length = distance(state.world, target);
        if (length > EPSILON) {
          const step = Math.min(remaining, length);
          turn(
            state,
            Math.atan2(target[0] - state.world[0], target[1] - state.world[1]),
            delta,
          );
          const next = [
            state.world[0] + ((target[0] - state.world[0]) * step) / length,
            state.world[1] + ((target[1] - state.world[1]) * step) / length,
          ];
          // A newly discovered station may alter the topology during an outing.
          // Hold position if its geometry now obstructs the previously safe path.
          if (!navigation.clear(state.world, next, state.id)) break;
          state.world = next;
          state.gait += step;
          remaining -= step;
        }
        if (distance(state.world, target) < EPSILON) {
          state.world = target.slice();
          if (!returning) state.traversed.push(target.slice());
          state.routeIndex += 1;
          // The renderer interpolates between frame poses. Advancing across a
          // corner in one frame would turn two safe segments into an unsafe
          // straight chord through the fixture, so finish this frame here.
          if (length > EPSILON) remaining = 0;
        }
      }
      if (state.routeIndex === state.route.length) {
        if (returning) changeMode(state, "sitting");
        else changeMode(state, state.target.kind);
      }
    } else if (state.mode === "coffee" || state.mode === "lounge") {
      turn(state, state.target.heading ?? 0, delta);
      const extension = state.mode === "lounge" ? state.loungeExtension : 0;
      if (state.phase >= 12 + (state.seed % 110) / 10 + extension)
        returnHome(state);
    } else if (state.mode === "sitting") {
      state.standing = Math.max(0, state.standing - delta / 0.7);
      turn(state, 0, delta);
      if (state.standing === 0) {
        state.heading = 0;
        state.world = point(state.anchor);
        state.delay = 32 + ((state.seed >>> 8) % 270) / 10;
        state.idleFor = 0;
        state.route = [];
        state.traversed = [];
        release(state);
        changeMode(state, "desk");
      }
    }
  }
  function update({ delta = 0, motion = true, agents = [] } = {}) {
    const valid = agents.filter(
      (agent) =>
        agent.id != null &&
        agent.position?.length === 3 &&
        agent.position.every(Number.isFinite),
    );
    const humans = valid
      .filter((agent) => agent.role !== "router")
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const ids = new Set(humans.map((agent) => agent.id));
    for (const [id, state] of states)
      if (!ids.has(id)) {
        release(state);
        states.delete(id);
      }
    for (const agent of humans) {
      const current = states.get(agent.id);
      if (
        !current ||
        current.anchor.some(
          (value, index) => value !== agent.position[index],
        ) ||
        agent.visible === false
      ) {
        if (current) release(current);
        states.set(agent.id, newState(agent));
      }
    }
    const nextSignature = JSON.stringify(
      valid
        .map((agent) => [agent.id, agent.role, ...agent.position])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    if (signature !== nextSignature || !navigation) {
      const stations = valid.map((agent) => {
        const [x, z] = point(agent.position);
        const router = agent.role === "router";
        return {
          owner: agent.id,
          minX: x - (router ? 0.7 : 1.395),
          maxX: x + (router ? 0.7 : 1.395),
          minZ: z - (router ? 0.5 : 1.25),
          maxZ: z + (router ? 0.5 : 1.28),
        };
      });
      navigation = createNavigation(bounds, [...obstacles, ...stations]);
      signature = nextSignature;
    }
    // Limit a background-tab frame to 100ms: elapsed real time must not cause a
    // visible teleport, nor must pausing accumulate a queue of missed footsteps.
    const dt =
      motion && Number.isFinite(delta) ? Math.max(0, Math.min(delta, 0.1)) : 0;
    const result = new Map();
    humans.sort((a, b) => {
      const first = states.get(a.id);
      const second = states.get(b.id);
      return (
        first.breakCount - second.breakCount ||
        second.idleFor - second.delay - (first.idleFor - first.delay) ||
        String(a.id).localeCompare(String(b.id))
      );
    });
    for (const agent of humans) {
      const state = states.get(agent.id);
      const status = String(agent.status ?? "").toLowerCase();
      const live =
        agent.fresh === true &&
        agent.visible !== false &&
        (RESTING.has(status) || ON_DUTY.has(status));
      state.breakEligible = live && RESTING.has(status);
      if (dt && live) advance(state, dt, RESTING.has(status));
      result.set(agent.id, {
        offset: [
          state.world[0] - state.anchor[0],
          0,
          state.world[1] - state.anchor[2],
        ],
        heading: state.heading,
        standing: state.standing,
        walking: state.mode === "walking" || state.mode === "returning",
        activity: state.mode === "sitting" ? "returning" : state.mode,
        phase: state.phase,
        gait: state.gait,
        atDesk: state.mode === "desk",
        flavor: state.seed % 6,
        spotId: state.target?.id ?? null,
      });
    }
    return result;
  }
  return {
    update,
    /** Reserve up to 10 more seconds beyond this outing's original lounge
     * deadline. Seconds means remaining dwell, not another additive extension.
     * Fresh idle eligibility is captured by update; duty always returns home.
     * False means the current outing cannot safely fit the requested duration.
     */
    ensureLoungeTime(id, seconds) {
      const state = states.get(id);
      if (
        !state?.breakEligible ||
        state.mode !== "lounge" ||
        !Number.isFinite(seconds) ||
        seconds <= 0 ||
        seconds > 10
      )
        return false;
      const originalEnd = 12 + (state.seed % 110) / 10;
      const requestedEnd = state.phase + seconds;
      if (requestedEnd > originalEnd + 10 + EPSILON) return false;
      state.loungeExtension = Math.max(
        state.loungeExtension,
        Math.min(10, Math.max(0, requestedEnd - originalEnd)),
      );
      return true;
    },
    reset() {
      states.clear();
      reservations.clear();
      signature = "";
      navigation = undefined;
    },
  };
}
