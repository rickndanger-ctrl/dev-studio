export const roleColors = {
  architect: "#ffb878",
  main: "#6ee3ee",
  worker: "#b8b0ed",
  router: "#84deba",
  controller: "#a6bccb",
};
export function agentProvider(agent) {
  if (["claude", "codex", "unknown"].includes(agent?.provider))
    return agent.provider;
  const model = String(agent?.model || "");
  if (/claude|opus|sonnet|haiku/i.test(model)) return "claude";
  if (/codex|^gpt-/i.test(model)) return "codex";
  return "unknown";
}
export function providerLabel(provider) {
  return (
    { claude: "Claude", codex: "Codex", unknown: "Unidentified" }[provider] ||
    "Unidentified"
  );
}
export function agentIdentity(machine, team, agent, index = 0) {
  if (typeof agent.id === "string" && agent.id) return agent.id;
  return `${machine.id}:${team.workspaceId || team.id || "board"}:${agent.pane || agent.name || `unnamed-${index}`}`;
}
export function machineTeams(machine) {
  if (Array.isArray(machine?.teams))
    return machine.teams.map((team) => ({
      ...team,
      agents: (Array.isArray(team.agents) ? team.agents : []).map(
        (agent, index) => ({
          ...agent,
          id: agentIdentity(machine, team, agent, index),
          provider: agentProvider(agent),
        }),
      ),
    }));
  const team = {
    id: `${machine.id}:board`,
    workspaceId: "board",
    label: "Board workspace",
    routingAvailable: true,
    terminalAvailable: true,
  };
  team.agents = (machine?.state?.agents || []).map((agent, index) => ({
    ...agent,
    id: agentIdentity(machine, team, agent, index),
    provider: agentProvider(agent),
  }));
  team.providers = [...new Set(team.agents.map((agent) => agent.provider))];
  return [team];
}
export function boardTeam(machine) {
  const teams = machineTeams(machine);
  if (Array.isArray(machine?.teams))
    return teams.find((team) => team.id === machine.boardTeamId) || null;
  return teams[0] || null;
}
export function teamTelemetry(machine, team) {
  if (Object.hasOwn(team, "telemetry")) return team.telemetry || null;
  if (!Array.isArray(machine?.teams) || machine.boardTeamId === team.id) {
    return {
      online: machine.online,
      stale: machine.stale,
      updated: machine.state?.updated,
      error: machine.error,
      state: machine.state,
    };
  }
  return null;
}
export function teamRoutingAvailable(machine, team) {
  if (!team || team.routingAvailable === false) return false;
  if (!Object.hasOwn(team, "telemetry") && machine.routingAvailable === false)
    return false;
  return !!teamTelemetry(machine, team)?.state;
}
export function teamTelemetryFresh(machine, team, now = Date.now() / 1000) {
  const source = teamTelemetry(machine, team),
    updated = Number(source?.state?.updated ?? source?.updated);
  return !!(
    source?.online &&
    !source?.stale &&
    Number.isFinite(updated) &&
    updated > 0 &&
    now - updated < 12 &&
    now - updated >= -5
  );
}
export function controllerFacts(controller, now = Date.now() / 1000) {
  const updated = Number(controller?.updated);
  const fresh = !!(
    controller?.online &&
    !controller?.stale &&
    Number.isFinite(updated) &&
    updated > 0 &&
    now - updated < 20 &&
    now - updated >= -5
  );
  const sessionObserved = fresh && controller?.sessionObserved === true;
  const statusObserved =
    sessionObserved &&
    controller?.statusObserved !== false &&
    !["unknown", "unselected", ""].includes(String(controller?.status || ""));
  const healthObserved = fresh && controller?.healthObserved === true;
  const stale =
    !!controller?.stale ||
    (!!(controller?.sessionObserved || controller?.healthObserved) &&
      (!Number.isFinite(updated) ||
        updated <= 0 ||
        now - updated >= 20 ||
        now - updated < -5));
  const status = statusObserved
    ? statusLabel(controller.status || "unknown")
    : sessionObserved
      ? "Session observed · activity unknown"
      : healthObserved
        ? "controller reachable · session unknown"
        : stale
          ? "Signal stale"
          : controller?.healthObserved && controller?.online === false
            ? "controller offline"
            : "Activity unknown";
  return {
    fresh,
    sessionObserved,
    statusObserved,
    healthObserved,
    status,
    model:
      sessionObserved && controller.modelVerified === true && controller.model
        ? controller.model
        : null,
    task:
      sessionObserved && typeof controller.task === "string" && controller.task
        ? controller.task
        : null,
  };
}
export function teamFresh(machine, now = Date.now() / 1000) {
  if (!machine?.inventory) return isFresh(machine, now);
  const source = machine.inventory,
    updated = Number(source.updated);
  return !!(
    source.online &&
    !source.stale &&
    Number.isFinite(updated) &&
    updated > 0 &&
    now - updated < 20 &&
    now - updated >= -5
  );
}
export function providerMatches(agent, filter = "all") {
  return filter === "all" || agentProvider(agent) === filter;
}
export function roleSlot(agent, index = 0) {
  if (agent.role === "architect" || agent.role === "main") return agent.role;
  const match = String(agent.name || "").match(/worker[-_](\d+)$/);
  return match ? `worker-${match[1]}` : `worker-${index + 1}`;
}
export function isFresh(machine, now = Date.now() / 1000) {
  const updated = Number(machine?.state?.updated);
  return !!(
    machine?.online &&
    !machine?.stale &&
    Number.isFinite(updated) &&
    updated > 0 &&
    now - updated < 12 &&
    now - updated >= -5
  );
}
export function statusLabel(status) {
  return (
    {
      connected: "Data available",
      working: "Working",
      idle: "Idle",
      done: "Finished",
      offline: "Offline",
      unknown: "Unknown",
      waiting: "Needs input",
      blocked: "Needs input",
      attention: "Needs attention",
      waiting_input: "Needs input",
      needs_input: "Needs input",
      error: "Error",
      stale: "Signal lost",
    }[status] || String(status || "Unknown")
  );
}
export function agentTitle(agent, index = 0) {
  if (
    agentProvider(agent) === "codex" &&
    ["architect", "main"].includes(agent.role)
  )
    return `Codex ${agent.role}`;
  const model = String(agent.model || "").replace(/^claude-/, "");
  const title =
    agentProvider(agent) === "codex"
      ? "Codex"
      : /opus/i.test(model)
        ? "Opus"
        : /sonnet/i.test(model)
          ? "Sonnet"
          : /haiku/i.test(model)
            ? "Haiku"
            : model ||
              (agentProvider(agent) === "codex"
                ? "Codex"
                : agentProvider(agent) === "claude"
                  ? "Claude"
                  : agent.name || "Agent");
  return agent.role === "worker"
    ? `${title} ${roleSlot(agent, index).split("-").pop()}`
    : title;
}
function teamSource(team) {
  return team.runtimeId ? `${team.id}:${team.runtimeId}` : team.id;
}
function routeMetadata(state, hop) {
  // Hops omit the original address on older boards. Only the same router
  // occurrence can restore it: retries and separate messages cannot lend proof.
  const matches = (Array.isArray(state.feed) ? state.feed : []).filter(
    (row) =>
      row?.kind === "route" &&
      row.id === hop.id &&
      row.from === hop.from &&
      Array.isArray(row.to) &&
      row.to.includes(hop.to) &&
      Number.isFinite(row.t) &&
      Math.abs(row.t - hop.t) <= 0.001,
  );
  const first = matches[0];
  if (!first) return null;
  const signature = JSON.stringify([first.addressed, first.decision, first.to]);
  return matches.every(
    (row) =>
      JSON.stringify([row.addressed, row.decision, row.to]) === signature,
  )
    ? first
    : null;
}
function messageContent(state, hop, metadata) {
  const originalExcerpt = typeof hop.text === "string" ? hop.text : "";
  const key = `${hop.id}:${hop.from}`;
  const details = state.messageDetails;
  const detail =
    hop.messageKey === key &&
    details &&
    typeof details === "object" &&
    !Array.isArray(details) &&
    Object.hasOwn(details, key)
      ? details[key]
      : null;
  if (
    detail &&
    hop.routerTrimmed !== true &&
    metadata?.trimmed !== true &&
    detail.source === "saved-note" &&
    Number.isFinite(detail.routeTime) &&
    detail.routeTime === hop.t &&
    typeof detail.text === "string" &&
    detail.text.length <= 8192 &&
    Array.from(detail.text).length <= 4096 &&
    typeof detail.textTruncated === "boolean" &&
    detail.routerTrimmed === false
  )
    return {
      text: detail.text,
      originalExcerpt,
      textTruncated: detail.textTruncated,
      routerTrimmed: detail.routerTrimmed,
      source: "saved-note",
    };
  return {
    text: originalExcerpt,
    originalExcerpt,
    // A short excerpt does not prove that the complete original was retained.
    textTruncated: true,
    routerTrimmed: metadata?.trimmed === true,
    source: "route-excerpt",
  };
}
function recordsForTeam(machine, team) {
  if (!teamRoutingAvailable(machine, team)) return [];
  const state = teamTelemetry(machine, team)?.state || {};
  const duplicates = new Set(),
    uniqueNames = new Map();
  for (const [i, agent] of team.agents.entries()) {
    if (uniqueNames.has(agent.name)) duplicates.add(agent.name);
    uniqueNames.set(agent.name, {
      title: agentTitle(agent, i),
      slot: roleSlot(agent, i),
      id: agent.id,
      provider: agentProvider(agent),
    });
  }
  const names = new Map(
    (Array.isArray(state.agents) ? state.agents : [])
      .filter((a) => a && typeof a.name === "string")
      .map((a, i) => [a.name, uniqueNames.get(a.name)]),
  );
  for (const [name, identity] of names)
    if (!identity || duplicates.has(name)) names.delete(name);
  const unique = new Map();
  for (const h of Array.isArray(state.hops) ? state.hops : []) {
    if (
      !h ||
      typeof h.id !== "string" ||
      !h.id ||
      !names.has(h.from) ||
      !names.has(h.to) ||
      !Number.isFinite(h.t)
    )
      continue;
    const key = `${team.id}:${h.id}:${names.get(h.to).id}`,
      previous = unique.get(key);
    if (!previous || h.t >= previous.t) unique.set(key, h);
  }
  return [...unique.values()].map((h) => {
    const metadata = routeMetadata(state, h);
    const addressed =
      typeof metadata?.addressed === "string" &&
      (metadata.addressed === "auto" || names.has(metadata.addressed))
        ? metadata.addressed
        : null;
    // "Direct" describes an explicit peer address, never a router bypass.
    const communicationMode =
      addressed === h.to &&
      metadata?.decision === "forward" &&
      h.decision === "forward" &&
      metadata.to.length === 1 &&
      names.get(h.from).id !== names.get(h.to).id
        ? "direct"
        : "routed";
    const deliveries = (Array.isArray(state.deliveries) ? state.deliveries : [])
      .filter(
        (d) =>
          d &&
          d.id === h.id &&
          (!Object.hasOwn(d, "from") || d.from === h.from) &&
          ["delivered", "held", "failed"].includes(d.kind) &&
          Number.isFinite(d.t) &&
          d.t >= h.t - 0.001 &&
          (d.to === h.to || (Array.isArray(d.to) && d.to.includes(h.to))),
      )
      .sort((a, b) => b.t - a.t);
    const delivery = deliveries[0]?.kind || "unconfirmed";
    return {
      ...h,
      ...messageContent(state, h, metadata),
      addressed,
      addressedTitle: names.get(addressed)?.title || null,
      communicationMode,
      key: `${teamSource(team)}:${h.id}:${names.get(h.to).id}`,
      machineId: machine.id,
      machineLabel: machine.label,
      teamId: team.id,
      teamLabel: team.label,
      fromTitle: names.get(h.from).title,
      toTitle: names.get(h.to).title,
      fromSlot: names.get(h.from).slot,
      toSlot: names.get(h.to).slot,
      fromKey: names.get(h.from).id,
      toKey: names.get(h.to).id,
      fromProvider: names.get(h.from).provider,
      toProvider: names.get(h.to).provider,
      delivery,
      deliveryTime: deliveries[0]?.t,
    };
  });
}
export function routeRecords(machine) {
  return machineTeams(machine).flatMap((team) => recordsForTeam(machine, team));
}
export class RouteTracker {
  constructor() {
    this.seen = new Map();
    this.initialized = new Set();
    this.sources = new Map();
  }
  ingest(machine, now = Date.now() / 1000) {
    const events = [],
      animate = [];
    const teams = machineTeams(machine).filter((team) =>
      teamRoutingAvailable(machine, team),
    );
    const sources = new Set(teams.map(teamSource));
    const previousSources = this.sources.get(machine.id) || new Set();
    for (const source of previousSources)
      if (!sources.has(source)) this.initialized.delete(source);
    for (const source of sources)
      if (!previousSources.has(source)) this.initialized.delete(source);
    this.sources.set(machine.id, sources);
    for (const team of teams) {
      const source = teamSource(team),
        fresh = teamTelemetryFresh(machine, team, now),
        initialized = this.initialized.has(source);
      const records = recordsForTeam(machine, team);
      events.push(...records);
      for (const event of records) {
        const previous = this.seen.get(event.key);
        const deliveryInWindow =
          event.deliveryTime > now - 15 && event.deliveryTime <= now + 5;
        if (initialized && fresh) {
          if (!previous && event.t > now - 15 && event.t <= now + 5)
            animate.push({
              ...event,
              // A valid new routing attempt can reach JEV, but an implausibly
              // future receipt cannot yet release its outgoing/direct plane.
              delivery:
                event.delivery === "delivered" && !deliveryInWindow
                  ? "unconfirmed"
                  : event.delivery,
              leg: "route",
            });
          else if (
            previous &&
            previous !== "delivered" &&
            event.delivery === "delivered" &&
            deliveryInWindow
          )
            animate.push({ ...event, leg: "delivery" });
        }
        this.seen.set(
          event.key,
          event.delivery === "delivered" && event.deliveryTime > now + 5
            ? "unconfirmed"
            : event.delivery,
        );
      }
      if (fresh) this.initialized.add(source);
      else this.initialized.delete(source);
    }

    if (this.seen.size > 2400) this.seen = new Map([...this.seen].slice(-1200));
    return { events, animate };
  }
}
