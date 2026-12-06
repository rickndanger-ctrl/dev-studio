import { machineLabel, applyMachineLabels } from "./machine-label.js";
import "./style.css";
import { createAgentCharacter, createDeskLamp } from "./agent-character.js";
import { createRoutePulse } from "./route-effects.js";
import { createMailFlight } from "./mail-flight.js";
import { createMailSchedule } from "./mail-schedule.js";
import { formatCommunication } from "./communication-copy.js";
import { applyOfficeFinishes } from "./office-finishes.js";
import { localModelFacts } from "./local-model-state.js";
import { createJevCharacter } from "./jev-character.js";
import { createResidentCharacter } from "./resident-character.js";
import { createOwnerCharacter } from "./owner-character.js";
import { createOfficeBreaks } from "./office-breaks.js";
import { createLoungeContest } from "./lounge-contest.js";
import { officeNavigation, residentNooks } from "./office-navigation.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import {
  fitSceneBounds,
  sceneViewDirections,
  visibleSceneLabels,
} from "./camera-framing.js";
import {
  roleColors,
  roleSlot,
  isFresh,
  statusLabel,
  agentTitle,
  agentProvider,
  providerLabel,
  machineTeams,
  boardTeam,
  teamFresh,
  teamTelemetry,
  teamRoutingAvailable,
  teamTelemetryFresh,
  controllerFacts,
  providerMatches,
  RouteTracker,
} from "./telemetry.js";

const $ = (s) => document.querySelector(s);
const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const V = (a) => new THREE.Vector3(...a);
let lastAnimationTime = performance.now(),
  motionTime = 0;
const nodes = new Map(),
  pickables = [],
  paths = new Map(),
  pulses = [],
  tracker = new RouteTracker(),
  mailSchedule = createMailSchedule();
let framePoints = [],
  baseFramePoints = [],
  labelBounds = null;
const residents = new Map();
const satellites = new Map(),
  primaryAssignments = new Map();
let layout,
  scene,
  camera,
  renderer,
  controls,
  composer,
  hierarchy,
  controllerLabel,
  ownerAvatar,
  selection = null,
  snapshot = null,
  records = [],
  filter = "all",
  providerFilter = "all",
  stream = null,
  lastReceived = 0,
  ready = false,
  fly = false,
  dragging = false,
  flightYaw = 0,
  flightPitch = 0,
  cameraTween = null,
  cameraFollow = null,
  cameraFitMode = null,
  hoveredLabelKey = null,
  overviewLabels = false,
  lastPointer = null,
  journalSignature = "",
  teamSignature = "",
  detailAbort = null,
  detailKey = null;
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
let reduceMotion = motionPreference.matches;
const energyLevels = { calm: 0.65, lively: 1.25, charged: 1.6 };
let energyMode = "lively";
let ownerOutfit = "photo";
try {
  const saved = localStorage.getItem("devStudio.animationEnergy");
  if (Object.hasOwn(energyLevels, saved)) energyMode = saved;
  if (localStorage.getItem("devStudio.ownerOutfit") === "dude")
    ownerOutfit = "dude";
} catch {
  /* Storage may be unavailable; animation still works. */
}
let motionIntensity = energyLevels[energyMode],
  controllerActivity,
  controllerLamp,
  officeBreaks,
  loungeContest;
const pressed = new Set();
const recordMap = new Map();
const colors = {
  architect: 0xffb878,
  main: 0x6ee3ee,
  worker: 0xb8b0ed,
  router: 0x84deba,
};
const fmtTime = (t) =>
  new Date(t * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const shortRole = (a) =>
  a.role === "architect"
    ? "Workspace architect"
    : a.role === "main"
      ? "Main session"
      : a.role === "worker"
        ? "Worker"
        : "Agent";
const stateMachine = (id) => snapshot?.machines?.find((m) => m.id === id);
const viewFresh = (m) => isFresh(m) && Date.now() - lastReceived < 8000;
const inventoryFresh = (m) => teamFresh(m) && Date.now() - lastReceived < 8000;
const telemetryFresh = (machine, team) =>
  !!team &&
  teamTelemetryFresh(machine, team) &&
  Date.now() - lastReceived < 8000;
const controllerView = () =>
  controllerFacts({
    ...snapshot?.controller,
    stale: !!snapshot?.controller?.stale || Date.now() - lastReceived >= 8000,
  });
const nodeFresh = (n) =>
  n.role === "router"
    ? telemetryFresh(stateMachine(n.machine), n.team)
    : inventoryFresh(stateMachine(n.machine));
const breakDescription = (outing) =>
  outing?.contest
    ? `${outing.contest.brand} · ${{ race: "cube race", win: "victory dance", lose: "rematch?" }[outing.contest.phase]}`
    : {
        standing: "Stretch break",
        walking: "Taking a breather",
        coffee: "Coffee break",
        lounge: "Lounge philosophy",
        returning: "Back to the desk",
      }[outing?.activity] || "At their desk";
function toast(text) {
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("#toast").hidden = true), 4500);
}
function material(color, metal = 0.4) {
  return new THREE.MeshStandardMaterial({
    color,
    metalness: metal,
    roughness: 0.32,
  });
}
function addMesh(group, geometry, mat, pos) {
  const m = new THREE.Mesh(geometry, mat);
  m.position.copy(V(pos));
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}
function lineCurve(a, b, arc = 2) {
  const mid = a.clone().lerp(b, 0.5);
  mid.y += arc;
  return new THREE.QuadraticBezierCurve3(a, mid, b);
}
function drawPath(key, a, b, color, dashed = false) {
  const curve = lineCurve(a, b, dashed ? 0.6 : 1.9);
  const geometry = new THREE.BufferGeometry().setFromPoints(
    curve.getPoints(42),
  );
  const mat = dashed
    ? new THREE.LineDashedMaterial({
        color,
        transparent: true,
        opacity: 0.35,
        dashSize: 0.18,
        gapSize: 0.14,
      })
    : new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.24 });
  const line = new THREE.Line(geometry, mat);
  if (dashed) {
    line.computeLineDistances();
    hierarchy.add(line);
  } else {
    scene.add(line);
    paths.set(key, { curve, line });
  }
  return curve;
}
function createNode(key, pos, role) {
  const group = new THREE.Group();
  group.position.copy(V(pos));
  group.userData.key = key;
  scene.add(group);
  const accent = colors[role] || 0xa6bccb;
  const glow = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.5,
    metalness: 0.2,
    roughness: 0.25,
  });
  const character =
    role === "router"
      ? createJevCharacter({ seed: key })
      : createAgentCharacter({ role, seed: key, glowMaterial: glow });
  applyOfficeFinishes(character.group, {
    anisotropy: renderer.capabilities.getMaxAnisotropy(),
  });
  group.add(character.group);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(
      role === "router" ? 0.76 : 1.43,
      role === "router" ? 0.785 : 1.455,
      60,
    ),
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  group.add(ring);
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(
      role === "router" ? 0.7 : 1.35,
      role === "router" ? 0.7 : 1.35,
      2.6,
      10,
    ),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = 1.2;
  hit.userData.key = key;
  group.add(hit);
  pickables.push(hit);
  let avatarHit = null;
  if (role !== "router") {
    avatarHit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.48, 0.48, 2.6, 10),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    avatarHit.position.y = 1.2;
    avatarHit.userData.key = key;
    group.add(avatarHit);
    pickables.push(avatarHit);
  }
  const label = make("button", "node-label");
  label.setAttribute("aria-label", `Inspect ${key}`);
  label.addEventListener("click", () => selectNode(key));
  label.addEventListener("pointerenter", () => {
    hoveredLabelKey = key;
  });
  label.addEventListener("pointerleave", () => {
    if (hoveredLabelKey === key) hoveredLabelKey = null;
  });
  const title = make(
    "strong",
    "",
    role === "router"
      ? "JEV"
      : role === "architect"
        ? "Opus"
        : role === "main"
          ? "Sonnet"
          : "Haiku",
  );
  const sub = make("small");
  sub.append(make("span", "dot"), make("span", "", "Connecting"));
  const providerChip = make("span", "provider-pill");
  providerChip.hidden = role === "router";
  const breakBadge = make("span", "break-label");
  breakBadge.hidden = true;
  label.append(title, providerChip, sub, breakBadge);
  $("#labels").append(label);
  nodes.set(key, {
    group,
    pos: V(pos),
    role,
    character,
    avatarHit,
    avatarPosition: V(pos),
    outing: null,
    phase: [...key].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 31,
    glow,
    ring,
    label,
    title,
    providerChip,
    breakBadge,
    sub: sub.lastChild,
    dot: sub.firstChild,
    status: "unknown",
    agent: null,
    machine: key.split(":")[0],
  });
  return nodes.get(key);
}
function residentView(id) {
  return localModelFacts(
    stateMachine(id)?.localModel,
    Date.now() / 1000,
    Date.now() - lastReceived < 8000,
  );
}
function createResidents() {
  for (const nook of residentNooks) {
    const character = createResidentCharacter({
      seed: nook.id,
      accent: nook.accent,
      floorSide: nook.floorSide,
    });
    const pos = V(nook.position);
    character.group.position.copy(pos);
    scene.add(character.group);
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(2.35, 1.8, 2.56),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.set(nook.floorSide * 0.475, 0.8, 0);
    hit.userData.resident = nook.id;
    character.group.add(hit);
    pickables.push(hit);
    const label = make("button", "node-label resident-label");
    label.setAttribute(
      "aria-label",
      `Inspect ${machineLabel(stateMachine(nook.id), nook.id)} Ornith 9B resident`,
    );
    label.append(
      make("strong", "", "Ornith 9B"),
      make("small", "", "Local resident"),
    );
    label.addEventListener("click", () => selectResident(nook.id));
    label.addEventListener("pointerenter", () => {
      hoveredLabelKey = `resident:${nook.id}`;
    });
    label.addEventListener("pointerleave", () => {
      if (hoveredLabelKey === `resident:${nook.id}`) hoveredLabelKey = null;
    });
    $("#labels").append(label);
    residents.set(nook.id, { ...nook, character, pos, label });
  }
}
function focusResident(id) {
  const r = residents.get(id);
  if (r)
    cameraTo(
      [r.pos.x + r.floorSide * 3, 3.4, r.pos.z + 4.6],
      [r.pos.x + r.floorSide * 0.45, 0.8, r.pos.z],
    );
}
function selectResident(id) {
  if (!residents.has(id)) return;
  selection = { kind: "resident", key: id };
  detailKey = null;
  detailAbort?.abort();
  cameraFollow = null;
  for (const node of nodes.values()) node.label.classList.remove("selected");
  document
    .querySelectorAll("[data-node]")
    .forEach((row) => row.classList.remove("selected"));
  $("#selection").dataset.signature = "";
  $("#inspector").classList.add("open");
  $("#inspector").classList.remove("journal-open");
  $("#close-inspector").hidden = false;
  refreshPanelViewport();
  focusResident(id);
  renderSelection();
}
function disposeObject(object) {
  object.removeFromParent();
  const materials = new Set(),
    geometries = new Set();
  object.traverse((part) => {
    if (part.isInstancedMesh) part.dispose();
    if (part.geometry) geometries.add(part.geometry);
    for (const material of Array.isArray(part.material)
      ? part.material
      : [part.material])
      if (material) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}
function removeNode(key) {
  const node = nodes.get(key);
  if (!node) return;
  node.label.remove();
  for (let i = pickables.length - 1; i >= 0; i--)
    if (pickables[i].userData.key === key) pickables.splice(i, 1);
  disposeObject(node.group);
  nodes.delete(key);
}
function satelliteDeck(key, center, agents) {
  const rows = Math.ceil(agents.length / 3),
    depth = Math.max(4.7, rows * 3.7 + 1);
  const signature = JSON.stringify([center, agents.map((agent) => agent.id)]);
  let deck = satellites.get(key);
  if (deck?.signature === signature) return deck;
  if (deck) disposeObject(deck.group);
  const group = new THREE.Group();
  group.position.copy(V(center));
  scene.add(group);
  // An ordinary floor under every additional team also supports rosters that
  // grow beyond the authored shell. All desks share the same ground height.
  addMesh(
    group,
    new THREE.BoxGeometry(11.8, 0.18, depth),
    material(0xb19373, 0),
    [0, -0.095, 0],
  );
  const provider = agentProvider(
    agents.find((agent) => agent.role !== "router"),
  );
  addMesh(
    group,
    new THREE.BoxGeometry(11.5, 0.025, depth - 0.2),
    material(provider === "codex" ? 0x6f8a7b : 0xb8785e, 0),
    [0, 0.0125, 0],
  );
  const positions = new Map();
  agents.forEach((agent, index) => {
    const x = ((index % 3) - 1) * 4.0,
      z = (Math.floor(index / 3) - (rows - 1) / 2) * 3.7;
    positions.set(agent.id, [center[0] + x, 0.04, center[2] + z]);
  });
  const points = [];
  for (const x of [-6.0, 6.0])
    for (const y of [-0.3, 3.2])
      for (const z of [-depth / 2, depth / 2])
        points.push(V([center[0] + x, y, center[2] + z]));
  deck = { group, signature, positions, points };
  satellites.set(key, deck);
  return deck;
}
let topologySignature = "";
function syncSceneTeams() {
  if (!ready) return;
  const priorDeckLayout = JSON.stringify(
    [...satellites].map(([key, deck]) => [key, deck.signature]),
  );
  const active = new Set(),
    activeDecks = new Set();
  const routingNodes = [],
    hierarchicalTeams = [];
  for (const machine of snapshot.machines) {
    const teams = machineTeams(machine),
      bound = boardTeam(machine);
    if (bound) primaryAssignments.set(machine.id, bound.id);
    else if (
      !teams.some((team) => team.id === primaryAssignments.get(machine.id)) &&
      teams[0]
    )
      primaryAssignments.set(machine.id, teams[0].id);
    let rearZ = -12;
    for (const team of teams) {
      const primary = primaryAssignments.get(machine.id) === team.id;
      const connected = teamRoutingAvailable(machine, team),
        routerKey = `${team.id}:router`;
      const occupied = new Set(),
        positions = new Map(),
        overflow = [];
      team.agents.forEach((agent, index) => {
        const slot = roleSlot(agent, index),
          pad = layout.nodes[`${machine.id}:${slot}`];
        if (primary && pad && !occupied.has(slot)) {
          positions.set(agent.id, pad.position);
          occupied.add(slot);
        } else overflow.push(agent);
      });
      if (connected) {
        if (primary)
          positions.set(
            routerKey,
            layout.nodes[`${machine.id}:router`].position,
          );
        else
          overflow.push({ id: routerKey, role: "router", provider: "unknown" });
      }
      if (overflow.length) {
        const deckKey = `${team.id}:satellite`;
        const deck = satelliteDeck(
          deckKey,
          [layout.machineCenters[machine.id][0], 0, rearZ],
          overflow,
        );
        for (const [id, pos] of deck.positions) positions.set(id, pos);
        rearZ -= Math.max(8, Math.ceil(overflow.length / 3) * 3.7 + 3);
        activeDecks.add(deckKey);
      }
      const teamNodes = [];
      for (const [index, agent] of team.agents.entries()) {
        const key = agent.id,
          pos = positions.get(key);
        let node = nodes.get(key);
        if (node && node.role !== agent.role) {
          removeNode(key);
          node = null;
        }
        if (!node) node = createNode(key, pos, agent.role || "agent");
        node.group.position.copy(V(pos));
        node.pos.copy(V(pos));
        node.machine = machine.id;
        node.team = team;
        node.agent = agent;
        node.agentIndex = index;
        node.boardConnected = connected;
        node.routerKey = routerKey;
        if (
          node.lastAgentIdentity !==
          `${key}:${agent.name}:${agent.provider}:${agent.model}`
        ) {
          node.detail = null;
          if (detailKey === key) detailKey = null;
          node.lastAgentIdentity = `${key}:${agent.name}:${agent.provider}:${agent.model}`;
        }
        active.add(key);
        teamNodes.push(node);
        if (node.boardConnected) routingNodes.push(node);
      }
      if (connected) {
        let router = nodes.get(routerKey);
        if (!router)
          router = createNode(routerKey, positions.get(routerKey), "router");
        router.pos.copy(V(positions.get(routerKey)));
        router.group.position.copy(router.pos);
        router.team = team;
        router.machine = machine.id;
        router.agent = null;
        router.boardConnected = true;
        router.label.setAttribute(
          "aria-label",
          `Inspect ${machineLabel(machine)} ${team.label || team.workspaceId} JEV`,
        );
        active.add(routerKey);
        hierarchicalTeams.push(teamNodes);
      }
    }
  }
  for (const key of [...nodes.keys()]) if (!active.has(key)) removeNode(key);
  for (const [key, deck] of satellites)
    if (!activeDecks.has(key)) {
      disposeObject(deck.group);
      satellites.delete(key);
    }
  framePoints = [
    ...baseFramePoints,
    ...[...satellites.values()].flatMap((deck) => deck.points),
  ];
  const nextDeckLayout = JSON.stringify(
    [...satellites].map(([key, deck]) => [key, deck.signature]),
  );
  if (priorDeckLayout !== nextDeckLayout && cameraFitMode && !fly)
    fitSceneView(cameraFitMode);
  const signature = JSON.stringify(
    routingNodes.map((node) => [
      node.group.userData.key,
      node.role,
      node.pos.toArray(),
      node.routerKey,
      node.lastAgentIdentity,
      node.team?.runtimeId,
      nodes.get(node.routerKey)?.pos.toArray(),
    ]),
  );
  if (signature !== topologySignature) {
    topologySignature = signature;
    clearPulses();
    for (const { line } of paths.values()) disposeObject(line);
    paths.clear();
    for (const child of [...hierarchy.children]) disposeObject(child);
    for (const node of routingNodes) {
      const key = node.group.userData.key,
        router = nodes.get(node.routerKey);
      drawPath(
        key,
        node.pos.clone().add(new THREE.Vector3(0, 1.25, 0)),
        router.pos.clone().add(new THREE.Vector3(0, 1.18, 0.25)),
        colors[node.role] || 0xa6bccb,
      );
      paths.get(key).line.userData.agentKey = key;
    }
    for (const team of hierarchicalTeams) {
      const architects = team.filter((node) => node.role === "architect"),
        mains = team.filter((node) => node.role === "main");
      const pairs = [];
      if (architects.length === 1 && mains.length === 1)
        pairs.push([architects[0], mains[0]]);
      if (mains.length === 1)
        for (const worker of team.filter((node) => node.role === "worker"))
          pairs.push([mains[0], worker]);
      for (const [a, b] of pairs) {
        drawPath(
          "hierarchy",
          a.pos.clone().add(new THREE.Vector3(0, 0.1, 0)),
          b.pos.clone().add(new THREE.Vector3(0, 0.1, 0)),
          0xd4dce7,
          true,
        );
        hierarchy.children.at(-1).userData.agentKeys = [
          a.group.userData.key,
          b.group.userData.key,
        ];
      }
    }
  }
  if (selection?.kind === "node" && !nodes.has(selection.key)) {
    $("#close-inspector").click();
  }
  applyProviderFilter();
}
function applyProviderFilter() {
  for (const node of nodes.values()) {
    node.group.visible =
      node.role === "router"
        ? [...nodes.values()].some(
            (agent) =>
              agent.team?.id === node.team?.id &&
              agent.role !== "router" &&
              agent.boardConnected &&
              providerMatches(agent.agent, providerFilter),
          )
        : providerMatches(node.agent, providerFilter);
    if (!node.group.visible) node.label.hidden = true;
  }
  for (const { line } of paths.values())
    line.visible = !!nodes.get(line.userData.agentKey)?.group.visible;
  for (const line of hierarchy.children)
    line.visible = (line.userData.agentKeys || []).every(
      (key) => nodes.get(key)?.group.visible,
    );
  if (selection?.kind === "node" && !nodes.get(selection.key)?.group.visible)
    $("#close-inspector").click();
  document.body.dataset.providerFilter = providerFilter;
}
function setProviderFilter(provider) {
  providerFilter = provider;
  for (const button of document.querySelectorAll("[data-provider]")) {
    const selected = button.dataset.provider === provider;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  for (const pulse of pulses) disposePulse(pulse);
  pulses.length = 0;
  stopReplay();
  applyProviderFilter();
  teamSignature = "";
  journalSignature = "";
  renderTeams();
  renderJournal();
}
async function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color("#202a2a");
  scene.fog = new THREE.FogExp2("#202a2a", 0.0025);
  camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 300);
  camera.position.set(27, 27, 34);
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  if (import.meta.env.DEV) renderer.info.autoReset = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  $("#scene").append(renderer.domElement);
  renderer.domElement.tabIndex = 0;
  renderer.domElement.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    toast(
      "The graphics context was lost. Reload this page to restore the scene.",
    );
  });
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.5, 1);
  controls.enableDamping = !reduceMotion;
  controls.dampingFactor = 0.08;
  controls.minDistance = 3;
  controls.maxDistance = 76;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.enablePan = true;
  controls.addEventListener("start", () => {
    cameraFitMode = null;
    cameraTween = null;
  });
  const env = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(env, 0.04);
  scene.environment = envMap.texture;
  scene.environmentIntensity = 0.38;
  env.dispose();
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xffeed5, 0x48554a, 1.0));
  const key = new THREE.DirectionalLight(0xffe6c0, 2.5);
  key.position.set(-10, 24, 15);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -28,
    right: 28,
    top: 28,
    bottom: -30,
    near: 1,
    far: 80,
  });
  key.shadow.normalBias = 0.03;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xb1ddd3, 0.9);
  rim.position.set(-15, 8, -14);
  scene.add(rim);
  const warm = new THREE.DirectionalLight(0xffca91, 0.7);
  warm.position.set(20, 10, 8);
  scene.add(warm);
  const ground = addMesh(
    scene,
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshStandardMaterial({
      color: 0x1e2928,
      roughness: 1,
      envMapIntensity: 0,
    }),
    [0, -0.65, 0],
  );
  ground.rotation.x = -Math.PI / 2;
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(
    new UnrealBloomPass(
      new THREE.Vector2(innerWidth, innerHeight),
      0.23,
      0.55,
      1.25,
    ),
  );
  composer.addPass(new OutputPass());
  const results = await Promise.all([
    fetch("/office-layout.json").then((r) => {
      if (!r.ok) throw Error("Layout unavailable");
      return r.json();
    }),
    new GLTFLoader().loadAsync("/office.glb"),
  ]);
  layout = results[0];
  officeBreaks = createOfficeBreaks(officeNavigation);
  loungeContest = createLoungeContest({ officeBreaks });
  controllerLabel = make("button", "node-label controller-label");
  controllerLabel.setAttribute("aria-label", "Inspect controller");
  controllerLabel.title = "Open controller reachability and activity details.";
  controllerLabel.append(
    make("strong", "", "Richard’s desk"),
    make("small", "", "controller"),
    make("span", "controller-signal", "Activity unknown"),
  );
  controllerLabel.addEventListener("click", () => $("#controller").click());
  controllerLabel.addEventListener("pointerenter", () => {
    hoveredLabelKey = "controller";
  });
  controllerLabel.addEventListener("pointerleave", () => {
    if (hoveredLabelKey === "controller") hoveredLabelKey = null;
  });
  $("#labels").append(controllerLabel);
  controllerActivity = new THREE.Mesh(
    new THREE.RingGeometry(1.12, 1.18, 64),
    new THREE.MeshBasicMaterial({
      color: 0x6ee3ee,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
    }),
  );
  controllerActivity.position.copy(V(layout.nodes.controller.position));
  controllerActivity.position.y += 0.04;
  controllerActivity.rotation.x = -Math.PI / 2;
  scene.add(controllerActivity);
  controllerLamp = createDeskLamp({ shadeColor: 0xc6804f });
  controllerLamp.group.position.copy(V(layout.controllerLamp.position));
  scene.add(controllerLamp.group);
  ownerAvatar = createOwnerCharacter();
  ownerAvatar.setOutfit(ownerOutfit);
  ownerAvatar.group.position.fromArray(ownerAvatar.placement);
  scene.add(ownerAvatar.group);
  const controllerHit = new THREE.Mesh(
    new THREE.BoxGeometry(2.7, 2.8, 2.7),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  controllerHit.position
    .copy(V(layout.nodes.controller.position))
    .add(new THREE.Vector3(0, 1.1, 0));
  controllerHit.userData.controller = true;
  scene.add(controllerHit);
  pickables.push(controllerHit);
  const model = results[1].scene;
  applyOfficeFinishes(model, {
    anisotropy: renderer.capabilities.getMaxAnisotropy(),
  });
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  scene.add(model);
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (o.isMesh) {
      const a = o.geometry.attributes.position;
      for (let i = 0; i < a.count; i += Math.max(1, Math.floor(a.count / 500)))
        framePoints.push(
          new THREE.Vector3()
            .fromBufferAttribute(a, i)
            .applyMatrix4(o.matrixWorld),
        );
    }
  });
  hierarchy = new THREE.Group();
  hierarchy.visible = false;
  scene.add(hierarchy);
  createResidents();
  baseFramePoints = framePoints.slice();

  ready = true;
  $("#loading").hidden = true;
  $("#scene-status").textContent = "The office · connected";
  document.body.dataset.sceneReady = "true";
  if (snapshot) applySnapshot(snapshot);
  fitOverview(false);
  animate();
}
function cameraTo(pos, target) {
  cameraFollow = null;
  frameViewport();
  cameraFitMode = null;
  overviewLabels = false;
  if (fly) setFly(false);
  cameraTween = {
    from: camera.position.clone(),
    to: V(pos),
    targetFrom: controls.target.clone(),
    targetTo: V(target),
    start: performance.now(),
    duration: reduceMotion ? 0 : 950,
  };
}
function frameViewport() {
  const r = $(".scene-overlay").getBoundingClientRect();
  const toolsTop = $("#view-tools").getBoundingClientRect().top;
  labelBounds = {
    left: r.left + 8,
    right: r.right - 8,
    top: r.top + 4,
    bottom: Math.min(r.bottom - 20, toolsTop - 8),
  };
  const top = r.top + 20;
  const bottom = Math.max(top + 80, Math.min(r.bottom - 28, toolsTop - 28));
  const width = Math.max(80, r.width - Math.min(128, r.width * 0.2));
  const height = Math.max(80, bottom - top);
  const centerX = r.left + r.width / 2,
    centerY = top + height / 2;
  camera.setViewOffset(
    innerWidth,
    innerHeight,
    innerWidth / 2 - centerX,
    innerHeight / 2 - centerY,
    innerWidth,
    innerHeight,
  );
  return { width, height, centerX, centerY };
}
function refreshPanelViewport() {
  if (!ready) return;
  const inspector = $("#inspector");
  $("#journal-toggle").setAttribute(
    "aria-expanded",
    String(
      inspector.classList.contains("open") ||
        inspector.classList.contains("journal-open"),
    ),
  );
  if (cameraFitMode && !fly) fitSceneView(cameraFitMode);
  else frameViewport();
}
function fitSceneView(view, smooth = true) {
  cameraFollow = null;
  const frame = frameViewport();
  const points = framePoints.slice();
  if (!points.length)
    for (const x of [layout.bounds.min[0], layout.bounds.max[0]])
      for (const y of [layout.bounds.min[1], layout.bounds.max[1]])
        for (const z of [layout.bounds.min[2], layout.bounds.max[2]])
          points.push(V([x, y, z]));
  for (const node of nodes.values())
    points.push(node.pos.clone().add(new THREE.Vector3(0, 3.1, 0)));
  points.push(
    V(layout.nodes.controller.position).add(new THREE.Vector3(0, 2.3, 0)),
  );
  const fit = fitSceneBounds(points, {
    direction: sceneViewDirections[view],
    fov: camera.getEffectiveFOV(),
    screenHeight: innerHeight,
    width: frame.width,
    height: frame.height,
    near: camera.near,
  });
  controls.maxDistance = Math.max(76, fit.distance * 1.25);
  camera.far = Math.max(300, fit.distance * 3);
  camera.updateProjectionMatrix();
  if (smooth) cameraTo(fit.position.toArray(), fit.target.toArray());
  else {
    cameraTween = null;
    camera.position.copy(fit.position);
    controls.target.copy(fit.target);
    controls.update();
  }
  cameraFitMode = view;
  overviewLabels = true;
}
function fitOverview(smooth = true) {
  fitSceneView("overview", smooth);
}
function focusMachine(id) {
  document
    .querySelectorAll("[data-focus]")
    .forEach((b) => b.classList.toggle("selected", b.dataset.focus === id));
  if (id === "all") {
    fitOverview();
    return;
  }
  const c = layout?.machineCenters[id];
  if (c) cameraTo([c[0] + 9, 14, 18], [c[0], 0.5, 0.8]);
}
function selectNode(key) {
  const n = nodes.get(key);
  if (!n) return;
  if (cameraFollow?.key !== key) cameraFollow = null;
  selection = { kind: "node", key };
  detailKey = null;
  detailAbort?.abort();
  $("#inspector").classList.add("open");
  $("#inspector").classList.remove("journal-open");
  $("#close-inspector").hidden = false;
  refreshPanelViewport();
  for (const [k, x] of nodes) x.label.classList.toggle("selected", k === key);
  document
    .querySelectorAll("[data-node]")
    .forEach((b) => b.classList.toggle("selected", b.dataset.node === key));
  renderSelection();
}
function focusLounge() {
  if (
    $("#inspector").classList.contains("open") ||
    $("#inspector").classList.contains("journal-open")
  )
    $("#close-inspector").click();
  const frame = frameViewport();
  const points = [-2.8, 2.8].flatMap((x) =>
    [0, 2.7].flatMap((y) => [-5.1, 0.5].map((z) => new THREE.Vector3(x, y, z))),
  );
  const fit = fitSceneBounds(points, {
    direction: [0, 3.8, 7],
    fov: camera.fov,
    screenHeight: innerHeight,
    width: frame.width,
    height: frame.height,
    near: camera.near,
  });
  cameraTo(fit.position.toArray(), fit.target.toArray());
}
function focusController() {
  const frame = frameViewport();
  const points = [-1.6, 1.6].flatMap((x) =>
    [0.4, 2.4].flatMap((y) =>
      [7.7, 10.1].map((z) => new THREE.Vector3(x, y, z)),
    ),
  );
  const fit = fitSceneBounds(points, {
    direction: [3.8, 2.5, 5.5],
    fov: camera.getEffectiveFOV(),
    screenHeight: innerHeight,
    width: frame.width,
    height: frame.height,
    near: camera.near,
  });
  cameraTo(fit.position.toArray(), fit.target.toArray());
}
function focusNode(key) {
  const n = nodes.get(key);
  if (n) {
    const at = n.avatarPosition || n.pos;
    cameraTo([at.x + 3.4, at.y + 3.1, at.z + 4.8], [at.x, at.y + 1, at.z]);
  }
}
function detailItem(label, value) {
  const el = make("div");
  el.append(make("small", "", label), make("strong", "", value));
  return el;
}
function action(text, fn) {
  const b = make("button", "detail-action", text);
  b.addEventListener("click", fn);
  return b;
}
function renderSelection() {
  if (!selection) return;
  const panel = $("#selection");
  if (selection.kind === "resident") {
    const facts = residentView(selection.key);
    const machine = stateMachine(selection.key);
    const signature = JSON.stringify(["resident", selection.key, facts]);
    if (panel.dataset.signature === signature) return;
    panel.dataset.signature = signature;
    $("#inspector-title").textContent = "Local resident";
    panel.replaceChildren(
      make("h3", "", "Ornith 9B"),
      make(
        "div",
        "detail-subtitle",
        `${machineLabel(machine, selection.key)} · permanent couch surfer`,
      ),
    );
    const badge = make("div", `detail-state ${facts.observed ? "" : "stale"}`);
    badge.append(
      make(
        "span",
        `dot ${facts.working ? "live" : facts.observed ? "" : "amber"}`,
      ),
      make("span", "", facts.status),
    );
    const metadata = make("div", "data-grid");
    metadata.append(
      detailItem("Configured model", facts.model),
      detailItem(
        "Runtime",
        facts.runtimeOnline === null
          ? "Not observed"
          : facts.runtimeOnline
            ? "Online"
            : "Offline",
      ),
      detailItem(
        "Model available",
        facts.available === null
          ? "Not verified"
          : facts.available
            ? "Yes"
            : "No",
      ),
      detailItem(
        "Model loaded",
        facts.loaded === null ? "Not observed" : facts.loaded ? "Yes" : "No",
      ),
    );
    panel.append(
      badge,
      metadata,
      make(
        "p",
        "",
        facts.working
          ? "Laptop on the floor. Blanket within reach. Very serious business."
          : "Lives here. Pays rent in tokens. Sleeps beside the office until a local job needs the laptop.",
      ),
      make(
        "p",
        "fine",
        "Laptop work follows observed Ornith jobs. When activity is unknown, the sleeping pose is decorative.",
      ),
      action("Visit the cozy corner", () => focusResident(selection.key)),
    );
    return;
  }
  if (selection.kind === "controller") {
    const controller = snapshot?.controller || {},
      facts = controllerView();
    const signature = JSON.stringify([
      "controller",
      ownerOutfit,
      facts,
      controller.label,
      controller.source,
      controller.error,
      controller.events,
      controller.statusTransitions,
      controller.statusReason,
    ]);
    if (panel.dataset.signature === signature) return;
    panel.dataset.signature = signature;
    $("#inspector-title").textContent = "Studio controller";
    panel.replaceChildren(
      make("h3", "", controller.label || "Controller"),
      make("div", "detail-subtitle", "controller machine · sole controller"),
    );
    const badge = make(
      "div",
      `detail-state ${facts.statusObserved ? "" : "stale"}`,
    );
    badge.append(
      make("span", `dot ${facts.statusObserved ? "live" : "amber"}`),
      make("span", "", facts.status),
    );
    panel.append(badge);
    const wardrobe = make("label", "wardrobe", "Your front-desk look"),
      outfits = make("select");
    outfits.setAttribute("aria-label", "Your front-desk outfit");
    for (const [value, label] of [
      ["photo", "Plaid jacket · photo look"],
      ["dude", "The Dude · off duty"],
    ]) {
      const option = make("option", "", label);
      option.value = value;
      option.selected = value === ownerOutfit;
      outfits.append(option);
    }
    outfits.addEventListener("change", () => {
      ownerOutfit = outfits.value === "dude" ? "dude" : "photo";
      ownerAvatar.setOutfit(ownerOutfit);
      try {
        localStorage.setItem("devStudio.ownerOutfit", ownerOutfit);
      } catch {
        /* Optional preference. */
      }
      renderSelection();
    });
    wardrobe.append(outfits);
    panel.append(wardrobe);
    const metadata = make("div", "data-grid");
    metadata.append(
      detailItem(
        "controller reachability",
        facts.healthObserved
          ? "Observed reachable"
          : controller.healthObserved && controller.online === false
            ? "Reported offline"
            : "Unknown",
      ),
      detailItem(
        "Controller session",
        facts.sessionObserved ? "Observed" : "Not observed",
      ),
      detailItem("Actual model", facts.model || "Not verified"),
      detailItem("Source", controller.source || "No live source"),
    );
    panel.append(
      metadata,
      make("h4", "", "Observed task / window title"),
      make(
        "p",
        "",
        facts.task || "No current controller task has been observed.",
      ),
      make(
        "p",
        "fine",
        `${controller.label || "Controller"} is your supplied controller label. The model field above is shown only when a fresh controller session verifies it. Desktop reachability alone does not establish agent activity.`,
      ),
    );
    if (controller.error) panel.append(make("p", "fine", controller.error));
    if (controller.statusReason)
      panel.append(make("p", "fine", controller.statusReason));
    const transitions = (
      Array.isArray(controller.statusTransitions)
        ? controller.statusTransitions
        : []
    )
      .filter(
        (event) =>
          event &&
          Number.isFinite(Number(event.at)) &&
          typeof event.status === "string",
      )
      .slice(-5)
      .reverse();
    if (transitions.length) {
      panel.append(make("h4", "", "Recent controller activity"));
      for (const event of transitions) {
        const entry = make("div", "controller-event");
        entry.append(
          make("small", "", fmtTime(Number(event.at))),
          make("p", "", statusLabel(event.status)),
        );
        panel.append(entry);
      }
    }
    const events = (Array.isArray(controller.events) ? controller.events : [])
      .filter(
        (event) =>
          event && Number.isFinite(event.t) && typeof event.text === "string",
      )
      .slice(-5)
      .reverse();
    if (events.length) {
      panel.append(make("h4", "", "Observed controller events"));
      for (const event of events) {
        const entry = make("div", "controller-event");
        entry.append(
          make("small", "", `${fmtTime(event.t)} · ${event.kind || "event"}`),
          make("p", "", event.text),
        );
        panel.append(entry);
      }
    }
    panel.append(
      make(
        "p",
        "fine",
        "The controller desk represents your studio controller. Controller traffic appears only when there is a correlated message record.",
      ),
    );
    return;
  }
  if (selection.kind === "event") {
    const e = recordMap.get(selection.key);
    if (!e) return;
    const copy = formatCommunication(e);
    const signature = JSON.stringify(e);
    if (panel.dataset.signature === signature) return;
    panel.dataset.signature = signature;
    $("#inspector-title").textContent = "Who’s saying what";
    panel.replaceChildren();
    panel.append(
      make("h3", "", `${e.fromTitle} → ${e.toTitle}`),
      make(
        "div",
        "detail-subtitle",
        `${e.machineLabel} · ${e.teamLabel || e.teamId} · ${fmtTime(e.t)}`,
      ),
    );
    const path = make("div", "path-explainer");
    path.append(make("span", "", e.fromTitle), make("i"));
    if (e.communicationMode !== "direct")
      path.append(make("strong", "", "JEV"), make("i"));
    path.append(make("span", "", e.toTitle));
    panel.append(
      make("p", "communication-status", copy.status),
      make("h4", "communication-heading", copy.textLabel),
      make("p", "communication-note", copy.readableText),
    );
    if (e.routerTrimmed)
      panel.append(
        make(
          "p",
          "fine",
          "JEV shortened this note before passing it along. Only the recorded excerpt is shown.",
        ),
      );
    if (copy.glossary.length) {
      const explanation = make("details", "communication-terms");
      explanation.open = true;
      explanation.append(make("summary", "", "In everyday language"));
      const list = make("dl");
      for (const item of copy.glossary)
        list.append(
          make("dt", "", item.term),
          make("dd", "", item.explanation),
        );
      explanation.append(list);
      panel.append(explanation);
    }
    const original = make("details", "communication-original");
    original.append(
      make("summary", "", "Original wording & delivery details"),
      make("p", "communication-note", e.text || "No text was recorded."),
      path,
      make(
        "p",
        "fine",
        e.communicationMode === "direct"
          ? "The plane shows a note addressed to this coworker. JEV handles delivery behind the scenes."
          : "JEV chose where to send this note.",
      ),
    );
    const g = make("div", "data-grid");
    g.append(
      detailItem("Route decision", e.decision || "Unknown"),
      detailItem(
        "Delivery",
        e.delivery === "unconfirmed" ? "Not confirmed" : e.delivery,
      ),
      detailItem(
        "Confidence",
        Number.isFinite(e.p) ? `${Math.round(e.p * 100)}%` : "Not reported",
      ),
      detailItem(
        "Sender signature",
        e.verified === true
          ? "Verified"
          : e.verified === false
            ? "Unverified"
            : "Not reported",
      ),
    );
    original.append(g);
    panel.append(
      original,
      action("Replay this route", () => replay(e)),
      make(
        "p",
        "fine",
        "Replay visualizes this recorded event only. It does not send a message.",
      ),
    );
    return;
  }
  const n = nodes.get(selection.key);
  if (!n) return;
  const machine = stateMachine(n.machine),
    fresh = nodeFresh(n),
    a = n.agent;
  $("#inspector-title").textContent =
    n.role === "router" ? "JEV mailroom" : "Agent desk";
  const source = teamTelemetry(machine, n.team || {});
  const signature = `${selection.key}:${a?.name}:${a?.model}:${n.status}:${a?.now}:${n.boardConnected}:${n.team?.terminalAvailable}:${source?.state?.router?.decisions}:${source?.state?.mail?.queued}:${fresh}:${telemetryFresh(machine, n.team)}:${n.outing?.activity}:${n.outing?.contest?.phase}:${n.outing?.contest?.brand}:${cameraFollow?.key}`;
  if (panel.dataset.signature === signature) return;
  panel.dataset.signature = signature;
  panel.replaceChildren();
  panel.append(
    make(
      "h3",
      "",
      n.role === "router" ? "JEV" : a ? agentTitle(a) : "Waiting for agent",
    ),
    make(
      "div",
      "detail-subtitle",
      `${machineLabel(machine, n.machine)} · ${n.team?.label || n.team?.workspaceId || "Workspace"} · ${n.role === "router" ? "Chief paper-plane officer" : a ? shortRole(a) : n.role}`,
    ),
  );
  const badge = make("div", `detail-state${fresh ? "" : " stale"}`);
  badge.append(
    make(
      "span",
      `dot ${fresh && n.status === "working" ? "live" : fresh ? "" : "amber"}`,
    ),
    make(
      "span",
      "",
      fresh ? statusLabel(n.status) : "Signal lost · last known state",
    ),
  );
  panel.append(badge);
  if (n.role === "router") {
    const r = source?.state?.router || {},
      m = source?.state?.mail || {};
    const grid = make("div", "data-grid");
    grid.append(
      detailItem("Backend", r.backend || "Unknown"),
      detailItem("Decisions", r.decisions ?? "—"),
      detailItem("Routes / minute", r.rate_per_min ?? "—"),
      detailItem("Queued", m.queued ?? "—"),
    );
    panel.append(
      grid,
      make(
        "p",
        "",
        "JEV delivers the office’s notes. Notes addressed to a coworker fly between their desks after delivery is confirmed. Other notes stop at JEV’s chair on the way.",
      ),
    );
  } else if (a) {
    const metadata = make("div", "data-grid");
    metadata.append(
      detailItem("Provider", providerLabel(agentProvider(a))),
      detailItem("Workspace", n.team?.workspaceId || "Not reported"),
      detailItem("Model", a.model || "Not reported"),
      detailItem("Source", "Herdr inventory"),
      detailItem("Avatar", breakDescription(n.outing)),
    );
    panel.append(metadata);
    panel.append(
      make(
        "p",
        "",
        telemetryFresh(machine, n.team) && a.now
          ? a.now
          : "No current activity text reported.",
      ),
      make("div", "detail-subtitle", a.name),
    );
    if (n.team?.terminalAvailable && inventoryFresh(machine))
      panel.append(action("Open terminal view", () => loadDetail(n)));
    else
      panel.append(
        make(
          "p",
          "fine",
          n.boardConnected
            ? "Terminal output is unavailable for this workspace."
            : "Status inventory only. Routing records and terminal output are not connected for this workspace.",
        ),
      );
    if (detailKey === selection.key && n.detail) {
      panel.append(
        make(
          "pre",
          "terminal",
          (n.detail.tail || []).join("\n") || "No terminal output available.",
        ),
      );
    }
  }
  panel.append(action("Get closer", () => focusNode(selection.key)));
  if (n.character && n.role !== "router") {
    panel.append(
      action(
        cameraFollow?.key === selection.key
          ? "Stop following"
          : "Follow avatar",
        () => {
          if (cameraFollow?.key === selection.key) cameraFollow = null;
          else {
            focusNode(selection.key);
            cameraFollow = { key: selection.key, at: n.avatarPosition.clone() };
          }
          renderSelection();
        },
      ),
    );
  }
  if (machine && (n.boardConnected || n.role === "router")) {
    const link = make("a", "detail-action", "Open machine board ↗");
    link.href = machine.url;
    link.target = "_blank";
    link.rel = "noopener";
    panel.append(link);
  }
}
async function loadDetail(n) {
  if (
    !n.agent ||
    !n.team?.terminalAvailable ||
    !inventoryFresh(stateMachine(n.machine))
  ) {
    toast("This workspace has no connected terminal view.");
    return;
  }
  detailAbort?.abort();
  const abort = new AbortController();
  const requestedIdentity = n.lastAgentIdentity;
  detailAbort = abort;
  toast("Reading the current terminal…");
  try {
    const r = await fetch(
      `/api/agent?machine=${encodeURIComponent(n.machine)}&team=${encodeURIComponent(n.team.id)}&name=${encodeURIComponent(n.agent.name)}&agentId=${encodeURIComponent(n.agent.id)}`,
      { signal: abort.signal },
    );
    if (!r.ok) throw Error("Terminal unavailable");
    const data = await r.json();
    if (
      selection?.key !== n.group.userData.key ||
      requestedIdentity !== n.lastAgentIdentity ||
      !n.team?.terminalAvailable ||
      !inventoryFresh(stateMachine(n.machine))
    )
      return;
    n.detail = data;
    detailKey = selection.key;
    $("#selection").dataset.signature = "";
    renderSelection();
    $("#toast").hidden = true;
  } catch (e) {
    if (e.name !== "AbortError")
      toast("The terminal view is unavailable. The board may be reconnecting.");
  }
}
function renderTeams() {
  const machines = snapshot?.machines || [];
  const signature = JSON.stringify([
    providerFilter,
    machines.map((machine) => [
      machine.id,
      inventoryFresh(machine),
      viewFresh(machine),
      machineTeams(machine).map((team) => [
        team.id,
        team.label,
        teamRoutingAvailable(machine, team),
        team.terminalAvailable,
        telemetryFresh(machine, team),
        team.agents.map((agent) => [
          agent.id,
          agent.name,
          agent.status,
          agent.provider,
          agent.model,
        ]),
      ]),
    ]),
  ]);
  if (signature === teamSignature) return;
  teamSignature = signature;
  $("#teams").replaceChildren();
  let count = 0,
    total = 0;
  for (const machine of machines) {
    const fresh = inventoryFresh(machine),
      section = make("section"),
      head = make("div", "machine-heading"),
      state = make("small");
    head.append(make("strong", "", machineLabel(machine)));
    state.append(
      make("span", `dot ${fresh ? "live" : "amber"}`),
      make("span", "", fresh ? "Inventory connected" : "Inventory stale"),
    );
    head.append(state);
    section.append(head);
    for (const team of machineTeams(machine)) {
      total += team.agents.length;
      const agents = team.agents.filter((agent) =>
        providerMatches(agent, providerFilter),
      );
      if (!agents.length) continue;
      const title = make("div", "workspace-heading");
      title.append(
        make("strong", "", team.label || team.workspaceId),
        make("small", "", team.workspaceId),
      );
      section.append(title);
      const list = make("div", "team-list");
      for (const [index, agent] of agents.entries()) {
        count++;
        const key = agent.id,
          provider = agentProvider(agent),
          button = make(
            "button",
            `agent-row${selection?.key === key ? " selected" : ""}`,
          );
        button.dataset.node = key;
        button.style.setProperty(
          "--role-color",
          roleColors[agent.role] || roleColors.worker,
        );
        button.setAttribute(
          "aria-label",
          `Inspect ${machineLabel(machine)} ${agentTitle(agent, index)} ${providerLabel(provider)} ${team.workspaceId}`,
        );
        const info = make("span", "agent-info"),
          title = make("strong", "", agentTitle(agent, index));
        const chip = make(
          "span",
          `provider-pill ${provider}`,
          providerLabel(provider),
        );
        title.append(chip);
        info.append(title, make("small", "", shortRole(agent)));
        button.append(
          make(
            "span",
            "role-mark",
            agent.role === "architect"
              ? "◇"
              : agent.role === "main"
                ? "◈"
                : "▧",
          ),
          info,
          make(
            "span",
            `status-tag ${fresh ? agent.status : "stale"}`,
            fresh ? statusLabel(agent.status) : "Stale",
          ),
        );
        button.addEventListener("click", () => selectNode(key));
        list.append(button);
      }
      if (teamRoutingAvailable(machine, team)) {
        const key = `${team.id}:router`,
          button = make(
            "button",
            `agent-row${selection?.key === key ? " selected" : ""}`,
          );
        button.dataset.node = key;
        button.style.setProperty("--role-color", roleColors.router);
        button.setAttribute(
          "aria-label",
          `Inspect ${machineLabel(machine)} ${team.label || team.workspaceId} JEV`,
        );
        const info = make("span", "agent-info");
        info.append(
          make("strong", "", "JEV"),
          make("small", "", "Team routing records"),
        );
        button.append(
          make("span", "role-mark", "⬡"),
          info,
          make(
            "span",
            "status-tag",
            telemetryFresh(machine, team) ? "Data available" : "Stale",
          ),
        );
        button.addEventListener("click", () => selectNode(key));
        list.append(button);
      }
      section.append(list);
      const note = make(
        "p",
        "workspace-source",
        `${teamRoutingAvailable(machine, team) ? (telemetryFresh(machine, team) ? "Routing connected" : "Routing signal stale") : "Routing unconnected"} · ${team.terminalAvailable ? "Terminal connected" : "Terminal unconnected"}`,
      );
      section.append(note);
    }
    $("#teams").append(section);
  }
  $("#agent-count").textContent =
    providerFilter === "all" ? `${count} agents` : `${count} / ${total} agents`;
  const empty = $("#provider-empty");
  empty.hidden = count > 0;
  const provider =
    providerFilter === "all" ? "agent" : providerLabel(providerFilter);
  empty.textContent = machines.some(inventoryFresh)
    ? `No ${provider} sessions discovered on the connected machines. New sessions will appear here automatically.`
    : `No ${provider} sessions in the available inventory. Waiting for a current inventory from the machines.`;
}
function renderJournal() {
  const shown = records
    .filter(
      (e) =>
        (filter === "all" || e.machineId === filter) &&
        (providerFilter === "all" ||
          e.fromProvider === providerFilter ||
          e.toProvider === providerFilter),
    )
    .slice(0, 60);
  const signature = JSON.stringify(shown) + selection?.key;
  if (signature === journalSignature) return;
  journalSignature = signature;
  $("#journal-count").textContent = `${shown.length} recent`;
  $("#journal").replaceChildren();
  if (!shown.length) {
    $("#journal").append(
      make(
        "p",
        "muted empty",
        "No recorded routes yet. The scene will light up when the team exchanges messages.",
      ),
    );
    return;
  }
  for (const e of shown) {
    const copy = formatCommunication(e);
    const b = make(
        "button",
        `event${selection?.key === e.key ? " selected" : ""}`,
      ),
      top = make("div", "event-top");
    top.append(
      make("span", "", `${e.machineLabel} · ${e.teamLabel || e.teamId}`),
      make("time", "", fmtTime(e.t)),
    );
    b.append(
      top,
      make("strong", "", `${e.fromTitle} → ${e.toTitle}`),
      make(
        "p",
        "",
        copy.readableText.length > 260
          ? `${copy.readableText.slice(0, 260).trimEnd()}…`
          : copy.readableText,
      ),
      make(
        "span",
        "event-result",
        e.delivery === "delivered"
          ? "✓ JEV delivered the note"
          : e.delivery === "held"
            ? "Waiting to be delivered"
            : e.delivery === "failed"
              ? "Delivery failed"
              : "Delivery not confirmed",
      ),
      make(
        "span",
        "event-read",
        copy.excerpt
          ? "Recorded excerpt · Read & explain →"
          : "Read the note & explain terms →",
      ),
    );
    b.dataset.communication = e.communicationMode || "routed";
    b.dataset.excerpt = String(copy.excerpt);
    b.setAttribute(
      "aria-label",
      `${copy.heading}. ${copy.status} Read and explain.`,
    );
    b.addEventListener("click", () => {
      selection = { kind: "event", key: e.key };
      cameraFollow = null;
      $("#inspector").classList.remove("journal-open");
      detailAbort?.abort();
      $("#selection").dataset.signature = "";
      $("#close-inspector").hidden = false;
      $("#inspector").classList.add("open");
      refreshPanelViewport();
      renderSelection();
      $("#selection").scrollTop = 0;
      renderJournal();
    });
    $("#journal").append(b);
  }
}
function applySnapshot(data) {
  if (!Array.isArray(data.machines)) return;
  snapshot = data;
  applyMachineLabels(document, data.machines);
  records = [];
  recordMap.clear();
  if (ready) syncSceneTeams();
  for (const machine of data.machines) {
    const result = tracker.ingest(machine);
    records.push(...result.events);
    for (const event of result.events) recordMap.set(event.key, event);
    if (ready)
      for (const event of result.animate) animateRoute(event, false, event.leg);
    if (!ready) continue;
    for (const [key, node] of nodes) {
      if (node.machine !== machine.id) continue;
      const fresh = nodeFresh(node),
        agent = node.agent;
      if (node.role === "router") {
        node.status = fresh ? "connected" : "stale";
        node.sub.textContent = fresh
          ? `${teamTelemetry(machine, node.team)?.state?.router?.backend || "JEV"} · ${node.team?.workspaceId || "team"}`
          : "Signal lost";
        node.dot.className = `dot ${fresh ? "live" : "amber"}`;
        node.glow.emissiveIntensity = fresh ? 1.15 : 0.08;
        continue;
      }
      node.status = fresh ? agent.status : "stale";
      node.title.textContent = agentTitle(agent, node.agentIndex);
      node.providerChip.textContent = providerLabel(agentProvider(agent));
      node.providerChip.className = `provider-pill ${agentProvider(agent)}`;
      node.label.setAttribute(
        "aria-label",
        `Inspect ${machineLabel(machine)} ${agentTitle(agent, node.agentIndex)} ${node.team.workspaceId}`,
      );
      node.sub.textContent = fresh ? statusLabel(agent.status) : "Signal lost";
      node.dot.className = `dot ${fresh && agent.status === "working" ? "live" : fresh ? "" : "amber"}`;
      node.glow.emissiveIntensity = fresh
        ? agent.status === "working"
          ? 1.8
          : 0.45
        : 0.08;
    }
  }
  records.sort((a, b) => Number(b.t) - Number(a.t));
  renderTeams();
  renderJournal();
  renderSelection();
  updateConnection();
}
function updateConnection() {
  const age = (Date.now() - lastReceived) / 1000;
  const machines = snapshot?.machines || [];
  const fresh = machines.filter(
    (machine) =>
      inventoryFresh(machine) ||
      machineTeams(machine).some((team) => telemetryFresh(machine, team)),
  ).length;
  const connected = age < 8 && fresh === 2;
  $("#connection-dot").className = `dot ${connected ? "live" : "amber"}`;
  $("#connection-status").textContent = connected
    ? "Both machines connected"
    : age >= 8
      ? "Connection interrupted"
      : fresh === 1
        ? "One machine connected"
        : "Waiting for the machines";
  $("#freshness").textContent = lastReceived ? `${Math.floor(age)}s ago` : "";
  const working = machines
    .filter(inventoryFresh)
    .reduce(
      (count, machine) =>
        count +
        machineTeams(machine).reduce(
          (n, team) =>
            n +
            team.agents.filter((agent) => agent.status === "working").length,
          0,
        ),
      0,
    );
  const inventorySources = machines.filter(inventoryFresh).length;
  const liveTeams = machines.reduce(
    (count, machine) =>
      count +
      machineTeams(machine).filter(
        (team) =>
          teamRoutingAvailable(machine, team) && telemetryFresh(machine, team),
      ).length,
    0,
  );
  $("#live-summary").textContent =
    `${liveTeams} team feeds · ${inventorySources}/2 inventories · ${working} agents working`;
  document.body.dataset.liveMachines = String(fresh);
  if (age >= 8) tracker.initialized.clear();
  for (const node of nodes.values())
    if (!nodeFresh(node)) {
      node.status = "stale";
      node.sub.textContent = "Signal lost";
      node.dot.className = "dot amber";
      node.glow.emissiveIntensity = 0.08;
    }
  const controller = controllerView();
  $("#controller-status").textContent = controller.status;
  $("#controller-status").classList.toggle(
    "observed",
    controller.statusObserved,
  );
  if (controllerLabel) {
    const signal = controllerLabel.querySelector(".controller-signal");
    signal.textContent = controller.status;
    signal.classList.toggle("observed", controller.statusObserved);
    controllerLabel.title = `${controller.status}. ${controller.task || "No current task observed."}`;
  }
  document.body.dataset.controllerSession = controller.sessionObserved
    ? "observed"
    : "unknown";
  document.body.dataset.controllerHealth = controller.healthObserved
    ? "reachable"
    : "unknown";
}
function signalNode(key, kind, replaying = false) {
  const node = nodes.get(key);
  if (!node || reduceMotion || !nodeFresh(node)) return;
  node.signalUntil = motionTime + 1.4;
  node.reactionReplay = replaying;
  node.character?.react(kind, motionTime);
}
function mailPoint(key) {
  const node = nodes.get(key);
  if (!node) return new THREE.Vector3();
  const point = new THREE.Vector3();
  if (node.character?.getMailPoint) node.character.getMailPoint(point);
  else point.set(0, 1.25, 0.25);
  return point.add(node.pos);
}
function throwLead(key) {
  return (nodes.get(key)?.character?.throwDelay ?? 0.28) * 1000;
}
function addPulse(color, schedule, replay, fromKey, toKey, pathKey) {
  if (pulses.length >= 80) return;
  const flight = createMailFlight(mailPoint(fromKey), mailPoint(toKey));
  const effect = createRoutePulse({ curve: flight.curve, color, replay });
  scene.add(effect.group);
  pulses.push({
    effect,
    flight,
    ...schedule,
    replay,
    fromKey,
    toKey,
    pathKey,
    sourceKey: nodes.get(fromKey)?.routerKey || fromKey,
    gestured: false,
    started: false,
    catching: false,
  });
}
function animateRoute(e, replaying = false, leg = "route") {
  if (!ready || reduceMotion || document.hidden || pulses.length >= 80) return;
  const inbound = paths.get(e.fromKey),
    outbound = paths.get(e.toKey),
    routerKey = nodes.get(e.fromKey)?.routerKey;
  if (
    !inbound ||
    !outbound ||
    !routerKey ||
    !inbound.line.visible ||
    !outbound.line.visible
  )
    return;
  const color = replaying ? 0xffb878 : 0x8dffda;
  const planned = mailSchedule.schedule({
    id: e.key,
    replay: replaying,
    leg,
    mode: e.communicationMode || "routed",
    delivered: e.delivery === "delivered",
    now: motionTime * 1000,
    sendDelay: throwLead(e.fromKey),
    routerDelay: throwLead(routerKey),
  });
  if (planned.direct)
    addPulse(color, planned.direct, replaying, e.fromKey, e.toKey, null);
  if (planned.inbound)
    addPulse(
      color,
      planned.inbound,
      replaying,
      e.fromKey,
      routerKey,
      e.fromKey,
    );
  if (planned.outbound)
    addPulse(color, planned.outbound, replaying, routerKey, e.toKey, e.toKey);
}

function replay(e) {
  stopReplay();
  if (
    providerFilter !== "all" &&
    (!nodes.get(e.fromKey)?.group.visible || !nodes.get(e.toKey)?.group.visible)
  )
    setProviderFilter("all");
  focusMachine(e.machineId);
  $("#replay-banner").hidden = false;
  $("#replay-text").textContent =
    `Recorded · ${fmtTime(e.t)} · ${e.fromTitle} → ${e.communicationMode === "direct" ? "" : "JEV → "}${e.toTitle}`;
  if (reduceMotion) {
    toast("Recorded route selected. Enable motion to animate its path.");
  } else animateRoute(e, true);
  replay.until = motionTime + 7.2;
}
function disposePulse(p) {
  p.effect.dispose();
}
function clearPulses() {
  mailSchedule.clear();
  for (const pulse of pulses) disposePulse(pulse);
  pulses.length = 0;
  for (const node of nodes.values()) {
    node.signalUntil = 0;
    node.reactionReplay = false;
    node.character?.clearReaction();
  }
}
function stopReplay() {
  replay.until = null;
  for (const node of nodes.values()) {
    if (!node.reactionReplay) continue;
    node.reactionReplay = false;
    node.signalUntil = 0;
    node.character?.clearReaction();
  }
  $("#replay-banner").hidden = true;
  for (let i = pulses.length - 1; i >= 0; i--)
    if (pulses[i].replay) {
      disposePulse(pulses[i]);
      pulses.splice(i, 1);
    }
}
function setFly(on) {
  cameraFollow = null;
  cameraFitMode = null;
  overviewLabels = false;
  fly = on;
  controls.enabled = !on;
  $("#fly-mode").setAttribute("aria-pressed", String(on));
  cameraTween = null;
  pressed.clear();
  if (on) {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    flightYaw = Math.atan2(-dir.x, -dir.z);
    flightPitch = Math.asin(dir.y);
    toast(
      "Fly: WASD to move, Q/E down/up, drag to look. Escape returns to orbit.",
    );
  } else {
    const d = new THREE.Vector3();
    camera.getWorldDirection(d);
    controls.target.copy(camera.position).addScaledVector(d, 8);
    controls.update();
  }
  $("#navigation-help").textContent = on
    ? "WASD move · Q / E down / up · Shift faster · Drag to look · Escape to orbit"
    : "Drag to orbit · Scroll to zoom · Right-drag to pan · Click an agent to inspect";
}
function declutterSceneLabels() {
  if (!$("#show-labels").checked) return;
  const candidates = [];
  const add = (key, label, priority, selected) => {
    if (label.hidden) return;
    const measured = label.getBoundingClientRect();
    let rect = measured;
    if (labelBounds) {
      const dx = Math.max(
        labelBounds.left - measured.left,
        Math.min(0, labelBounds.right - measured.right),
      );
      const dy = Math.max(
        labelBounds.top - measured.top,
        Math.min(0, labelBounds.bottom - measured.bottom),
      );
      if (!selected && (Math.abs(dx) > 85 || Math.abs(dy) > 65)) {
        label.hidden = true;
        return;
      }
      if (dx || dy) {
        label.style.left = `${parseFloat(label.style.left) + dx}px`;
        label.style.top = `${parseFloat(label.style.top) + dy}px`;
        rect = {
          left: measured.left + dx,
          right: measured.right + dx,
          top: measured.top + dy,
          bottom: measured.bottom + dy,
        };
      }
    }
    candidates.push({
      key,
      label,
      rect,
      priority,
      pinned:
        selected || hoveredLabelKey === key || document.activeElement === label,
    });
  };
  add("controller", controllerLabel, -1, selection?.kind === "controller");
  for (const [id, resident] of residents)
    add(
      `resident:${id}`,
      resident.label,
      0,
      selection?.kind === "resident" && selection.key === id,
    );
  for (const [key, node] of nodes)
    add(
      key,
      node.label,
      { architect: 0, router: 1, main: 2, worker: 3 }[node.role] ?? 4,
      selection?.kind === "node" && selection.key === key,
    );
  if (fly) return;
  const visible = visibleSceneLabels(candidates);
  for (const item of candidates) item.label.hidden = !visible.has(item.key);
}
let measuredFrames = 0,
  measuredSince = performance.now();
function animate() {
  requestAnimationFrame(animate);
  if (document.hidden) return;
  const now = performance.now(),
    delta = Math.min((now - lastAnimationTime) / 1000, 0.05),
    t = motionTime;
  lastAnimationTime = now;
  if (!reduceMotion) motionTime += delta;
  if (cameraTween) {
    const c = cameraTween,
      progress = c.duration ? Math.min(1, (now - c.start) / c.duration) : 1,
      e = 1 - Math.pow(1 - progress, 3);
    camera.position.lerpVectors(c.from, c.to, e);
    controls.target.lerpVectors(c.targetFrom, c.targetTo, e);
    if (progress === 1) cameraTween = null;
  }
  if (fly) {
    const speed = delta * (pressed.has("Shift") ? 13 : 5);
    const front = new THREE.Vector3(
        -Math.sin(flightYaw),
        0,
        -Math.cos(flightYaw),
      ),
      right = new THREE.Vector3(Math.cos(flightYaw), 0, -Math.sin(flightYaw));
    if (pressed.has("w")) camera.position.addScaledVector(front, speed);
    if (pressed.has("s")) camera.position.addScaledVector(front, -speed);
    if (pressed.has("a")) camera.position.addScaledVector(right, -speed);
    if (pressed.has("d")) camera.position.addScaledVector(right, speed);
    if (pressed.has("q")) camera.position.y -= speed;
    if (pressed.has("e")) camera.position.y += speed;
    camera.position.y = Math.max(0.2, Math.min(70, camera.position.y));
    camera.rotation.set(flightPitch, flightYaw, 0, "YXZ");
  } else controls.update();
  const breakRoster = [...nodes].map(([id, node]) => ({
    id,
    position: node.pos.toArray(),
    role: node.role,
    status: node.status,
    fresh: nodeFresh(node),
    visible: node.group.visible,
  }));
  const outings = officeBreaks.update({
    delta,
    motion: !reduceMotion,
    agents: breakRoster,
  });
  const contests = loungeContest.update({
    delta,
    motion: !reduceMotion,
    agents: breakRoster,
    outings,
  });
  for (const [key, n] of nodes) {
    const fresh = nodeFresh(n),
      working = fresh && n.status === "working",
      moving = !reduceMotion && fresh,
      signal = moving
        ? Math.max(0, (n.signalUntil || 0) - motionTime) / 1.4
        : 0;
    const outing = outings.get(key);
    n.outing = outing
      ? { ...outing, contest: contests.get(key) || null }
      : null;
    n.character?.update({
      time: motionTime,
      delta,
      status: n.status,
      fresh,
      motion: !reduceMotion,
      intensity: motionIntensity,
      selected: selection?.key === key,
      outing: n.outing,
    });
    n.avatarPosition.copy(n.pos);
    if (n.outing) n.avatarPosition.add(V(n.outing.offset));
    if (cameraFollow?.key === key) {
      if (!n.group.visible) cameraFollow = null;
      else {
        const shift = n.avatarPosition.clone().sub(cameraFollow.at);
        camera.position.add(shift);
        controls.target.add(shift);
        if (cameraTween) {
          cameraTween.from.add(shift);
          cameraTween.to.add(shift);
          cameraTween.targetFrom.add(shift);
          cameraTween.targetTo.add(shift);
        }
        cameraFollow.at.copy(n.avatarPosition);
        camera.updateMatrixWorld();
      }
    }
    if (n.avatarHit) {
      n.avatarHit.position.copy(n.avatarPosition).sub(n.pos);
      n.avatarHit.position.y += 1.2;
    }
    const activity = n.outing?.activity || "desk";
    n.label.dataset.avatarActivity = activity;
    n.label.dataset.cubePhase = n.outing?.contest?.phase || "";
    n.label.dataset.cubeBrand = n.outing?.contest?.brand || "";
    const description = breakDescription(n.outing);
    if (n.breakBadge.textContent !== description)
      n.breakBadge.textContent = description;
    n.breakBadge.hidden = activity === "desk" || n.role === "router" || !fresh;
    const breath =
      moving && working ? (Math.sin(t * 3.5 + n.phase) + 1) * 0.5 : 0;
    n.ring.material.opacity =
      selection?.key === key
        ? 1
        : !fresh
          ? 0.12
          : n.role === "router"
            ? 0.035 + signal * 0.35
            : 0.035 + breath * 0.12 + signal * 0.45;
    n.ring.scale.setScalar(
      moving ? 1 + breath * 0.055 * motionIntensity + signal * 0.1 : 1,
    );
    if (n.role === "router")
      n.glow.emissiveIntensity = fresh ? 0.5 + signal * 0.8 : 0.08;
    const p = n.character?.getLabelPoint
      ? n.character
          .getLabelPoint(new THREE.Vector3())
          .add(n.pos)
          .project(camera)
      : n.avatarPosition
          .clone()
          .add(new THREE.Vector3(0, n.role === "router" ? 2.1 : 2.55, 0))
          .project(camera);
    const visible =
      n.group.visible &&
      $("#show-labels").checked &&
      p.z < 1 &&
      p.z > -1 &&
      Math.abs(p.x) < 1.15 &&
      Math.abs(p.y) < 1.1;
    n.label.hidden = !visible;
    n.label.classList.toggle(
      "compact",
      camera.position.distanceTo(n.avatarPosition) > 31,
    );
    if (visible) {
      n.label.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
      n.label.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
    }
  }
  for (const [id, resident] of residents) {
    const facts = residentView(id);
    resident.character.update({
      time: motionTime,
      delta,
      motion: !reduceMotion,
      intensity: motionIntensity,
      working: facts.working,
    });
    resident.label.dataset.residentActivity = facts.working
      ? "working"
      : facts.observed
        ? "idle"
        : "unknown";
    const labelText = `${machineLabel(stateMachine(id), id)} · ${facts.status}`;
    if (resident.label.lastChild.textContent !== labelText)
      resident.label.lastChild.textContent = labelText;
    resident.label.classList.toggle(
      "selected",
      selection?.kind === "resident" && selection.key === id,
    );
    const p = resident.pos
      .clone()
      .add(
        new THREE.Vector3(
          facts.working ? resident.floorSide * 1.15 : 0,
          resident.character.labelHeight,
          facts.working ? 0.25 : 0,
        ),
      )
      .project(camera);
    resident.label.hidden = !(
      $("#show-labels").checked &&
      p.z < 1 &&
      p.z > -1 &&
      Math.abs(p.x) < 1.15 &&
      Math.abs(p.y) < 1.1
    );
    resident.label.classList.toggle(
      "compact",
      camera.position.distanceTo(resident.pos) > 31,
    );
    if (!resident.label.hidden) {
      resident.label.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
      resident.label.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
    }
  }
  ownerAvatar.update({
    time: motionTime,
    delta,
    motion: !reduceMotion,
    intensity: motionIntensity,
  });
  document.body.dataset.ownerOutfit = ownerAvatar.getOutfit();
  const controllerPoint = ownerAvatar
    .getLabelPoint()
    .add(ownerAvatar.group.position)
    .project(camera);
  controllerLabel.hidden = !(
    $("#show-labels").checked &&
    controllerPoint.z < 1 &&
    controllerPoint.z > -1 &&
    Math.abs(controllerPoint.x) < 1.15 &&
    Math.abs(controllerPoint.y) < 1.1
  );
  controllerLabel.classList.toggle(
    "selected",
    selection?.kind === "controller",
  );
  if (!controllerLabel.hidden) {
    controllerLabel.style.left = `${(controllerPoint.x * 0.5 + 0.5) * innerWidth}px`;
    controllerLabel.style.top = `${(-controllerPoint.y * 0.5 + 0.5) * innerHeight}px`;
  }
  declutterSceneLabels();
  const controller = controllerView(),
    controllerWorking =
      !reduceMotion &&
      controller.statusObserved &&
      snapshot?.controller?.status === "working";
  controllerLamp.update({
    working:
      controller.statusObserved && snapshot?.controller?.status === "working",
  });
  controllerActivity.material.opacity = controllerWorking
    ? 0.45 + (Math.sin(t * 3) + 1) * 0.18
    : controller.fresh
      ? 0.25
      : 0.08;
  controllerActivity.scale.setScalar(
    controllerWorking ? 1 + (Math.sin(t * 3) + 1) * 0.045 * motionIntensity : 1,
  );
  for (const path of paths.values()) path.line.material.opacity = 0.24;
  const mailNow = motionTime * 1000;
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i],
      u = (mailNow - p.start) / p.duration;
    if (
      !nodes.has(p.fromKey) ||
      !nodes.has(p.toKey) ||
      (!p.replay &&
        (!nodes.has(p.sourceKey) ||
          !nodeFresh(nodes.get(p.sourceKey)) ||
          !nodeFresh(nodes.get(p.fromKey)) ||
          !nodeFresh(nodes.get(p.toKey))))
    ) {
      disposePulse(p);
      pulses.splice(i, 1);
    } else if (u >= 1) {
      disposePulse(p);
      pulses.splice(i, 1);
    } else {
      if (!p.gestured && mailNow >= p.gestureStart) {
        p.gestured = true;
        signalNode(p.fromKey, "send", p.replay);
      }
      if (u < 0) continue;
      if (!p.started) {
        p.started = true;
        p.flight.curve.v0.copy(mailPoint(p.fromKey));
      }
      if (
        !p.catching &&
        mailNow >=
          p.start +
            p.duration -
            (nodes.get(p.toKey)?.character?.catchDelay ?? 0.28) * 1000
      ) {
        p.catching = true;
        signalNode(p.toKey, "receive", p.replay);
      }
      p.flight.target(mailPoint(p.toKey));
      p.effect.update(u, motionIntensity);
      const path = paths.get(p.pathKey);
      if (path) path.line.material.opacity = p.replay ? 0.48 : 0.65;
    }
  }
  if (replay.until && motionTime >= replay.until) stopReplay();
  if (import.meta.env.DEV) {
    const visibleMail = pulses.filter((pulse) => pulse.effect.group.visible);
    document.body.dataset.paperPlanes = String(visibleMail.length);
    document.body.dataset.mailLeg = visibleMail
      .map((pulse) =>
        !pulse.pathKey
          ? "direct"
          : nodes.get(pulse.fromKey)?.role === "router"
            ? "outbound"
            : "inbound",
      )
      .join(",");
    renderer.info.reset();
  }
  composer.render();
  if (import.meta.env.DEV && ++measuredFrames >= 60) {
    document.body.dataset.renderFps = String(
      Math.round((measuredFrames * 1000) / (now - measuredSince)),
    );
    document.body.dataset.renderCalls = String(renderer.info.render.calls);
    document.body.dataset.renderTriangles = String(
      renderer.info.render.triangles,
    );
    measuredFrames = 0;
    measuredSince = now;
  }
}
function connect() {
  stream?.close();
  stream = new EventSource("/api/events");
  stream.addEventListener("state", (e) => {
    try {
      if (document.hidden) return;
      const data = JSON.parse(e.data);
      lastReceived = Date.now();
      applySnapshot(data);
    } catch {
      toast(
        "A telemetry update could not be read. Waiting for the next update.",
      );
    }
  });
  stream.onerror = () => {
    tracker.initialized.clear();
    clearPulses();
    lastReceived = 0;
    $("#connection-status").textContent = "Reconnecting to the studio…";
    $("#connection-dot").className = "dot amber";
  };
}
function events() {
  $("#lounge-view").onclick = focusLounge;
  document
    .querySelectorAll("[data-resident]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        selectResident(button.dataset.resident),
      ),
    );
  document
    .querySelectorAll("[data-provider]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        setProviderFilter(button.dataset.provider),
      ),
    );
  document
    .querySelectorAll("[data-focus]")
    .forEach((b) =>
      b.addEventListener("click", () => focusMachine(b.dataset.focus)),
    );
  document.querySelectorAll("[data-filter]").forEach((b) =>
    b.addEventListener("click", () => {
      filter = b.dataset.filter;
      document
        .querySelectorAll("[data-filter]")
        .forEach((x) => x.classList.toggle("selected", x === b));
      renderJournal();
    }),
  );
  $("#home-view").onclick = () => focusMachine("all");
  $("#top-view").onclick = () => {
    document
      .querySelectorAll("[data-focus]")
      .forEach((button) =>
        button.classList.toggle("selected", button.dataset.focus === "all"),
      );
    fitSceneView("top");
  };
  $("#show-hierarchy").onchange = (e) => {
    if (hierarchy) hierarchy.visible = e.target.checked;
  };
  $("#fly-mode").onclick = () => setFly(!fly);
  function syncMotionControls() {
    $("#motion-toggle").setAttribute("aria-pressed", String(!reduceMotion));
    $("#motion-toggle").title = reduceMotion
      ? "Resume studio animation"
      : "Pause studio animation";
    $("#motion-energy").disabled = reduceMotion;
    document.body.dataset.motion = reduceMotion ? "paused" : energyMode;
  }
  function setMotionPaused(paused) {
    reduceMotion = paused;
    controls.enableDamping = !paused;
    if (paused) {
      clearPulses();
      stopReplay();
      cameraTween = null;
    }
    lastAnimationTime = performance.now();
    syncMotionControls();
  }
  $("#motion-energy").value = energyMode;
  $("#motion-energy").onchange = (e) => {
    if (!Object.hasOwn(energyLevels, e.target.value)) return;
    energyMode = e.target.value;
    motionIntensity = energyLevels[energyMode];
    try {
      localStorage.setItem("devStudio.animationEnergy", energyMode);
    } catch {
      /* Optional preference. */
    }
    syncMotionControls();
  };
  syncMotionControls();
  $("#motion-toggle").onclick = () => {
    setMotionPaused(!reduceMotion);
    toast(
      reduceMotion
        ? "Animation paused. Live status keeps updating."
        : "Studio animation resumed.",
    );
  };
  motionPreference.addEventListener("change", (event) =>
    setMotionPaused(event.matches),
  );
  $("#fullscreen").onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast("Fullscreen is unavailable in this browser.");
    }
  };
  $("#roster-toggle").onclick = () => $("#roster").classList.toggle("open");
  $("#journal-toggle").onclick = () => {
    cameraFollow = null;
    const inspector = $("#inspector");
    if (inspector.classList.contains("journal-open")) {
      inspector.classList.remove("journal-open");
    } else {
      selection = null;
      detailAbort?.abort();
      detailKey = null;
      for (const node of nodes.values())
        node.label.classList.remove("selected");
      for (const row of document.querySelectorAll("[data-node]"))
        row.classList.remove("selected");
      $("#inspector-title").textContent = "Office notebook";
      inspector.classList.remove("open");
      inspector.classList.add("journal-open");
      $("#close-inspector").hidden = false;
      renderJournal();
    }
    refreshPanelViewport();
  };
  $("#close-inspector").onclick = () => {
    cameraFollow = null;
    selection = null;
    detailAbort?.abort();
    $("#selection").dataset.signature = "";
    $("#selection").replaceChildren(
      make("p", "", "Select an agent or a message to inspect it."),
    );
    $("#inspector-title").textContent = "Desk notes";
    $("#close-inspector").hidden = true;
    $("#inspector").classList.remove("open", "journal-open");
    refreshPanelViewport();
    for (const n of nodes.values()) n.label.classList.remove("selected");
    teamSignature = "";
    renderTeams();
  };
  $("#controller").onclick = () => {
    selection = { kind: "controller" };
    detailAbort?.abort();
    for (const node of nodes.values()) node.label.classList.remove("selected");
    document
      .querySelectorAll("[data-node]")
      .forEach((row) => row.classList.remove("selected"));
    $("#selection").dataset.signature = "";
    $("#inspector").classList.add("open");
    $("#inspector").classList.remove("journal-open");
    refreshPanelViewport();
    $("#close-inspector").hidden = false;
    focusController();
    renderSelection();
  };
  $("#end-replay").onclick = stopReplay;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    dragging = true;
    lastPointer = {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
    };
    cameraTween = null;
  });
  renderer.domElement.addEventListener(
    "wheel",
    () => {
      overviewLabels = false;
    },
    { passive: true },
  );
  renderer.domElement.addEventListener("pointerleave", () => {
    hoveredLabelKey = null;
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (
      dragging &&
      lastPointer &&
      Math.hypot(
        e.clientX - lastPointer.startX,
        e.clientY - lastPointer.startY,
      ) > 5
    )
      overviewLabels = false;
    if (overviewLabels && !fly && !dragging) {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          (e.clientX / innerWidth) * 2 - 1,
          (-e.clientY / innerHeight) * 2 + 1,
        ),
        camera,
      );
      const hit = ray.intersectObjects(
        pickables.filter((item) => item.parent.visible),
      )[0];
      hoveredLabelKey = hit?.object.userData.controller
        ? "controller"
        : hit?.object.userData.key || null;
    }
    if (fly && dragging && lastPointer) {
      flightYaw -= (e.clientX - lastPointer.x) * 0.003;
      flightPitch = Math.max(
        -1.4,
        Math.min(1.4, flightPitch - (e.clientY - lastPointer.y) * 0.003),
      );
      lastPointer.x = e.clientX;
      lastPointer.y = e.clientY;
    }
  });
  renderer.domElement.addEventListener("pointerup", (e) => {
    dragging = false;
    if (
      !lastPointer ||
      Math.hypot(
        e.clientX - lastPointer.startX,
        e.clientY - lastPointer.startY,
      ) > 5
    )
      return;
    const r = new THREE.Raycaster();
    r.setFromCamera(
      new THREE.Vector2(
        (e.clientX / innerWidth) * 2 - 1,
        (-e.clientY / innerHeight) * 2 + 1,
      ),
      camera,
    );
    const hit = r.intersectObjects(
      pickables.filter((hit) => hit.parent.visible),
    )[0];
    if (hit?.object.userData.controller) $("#controller").click();
    else if (hit?.object.userData.resident)
      selectResident(hit.object.userData.resident);
    else if (hit) selectNode(hit.object.userData.key);
  });
  addEventListener("pointerup", () => (dragging = false));
  addEventListener("blur", () => {
    pressed.clear();
    dragging = false;
  });
  addEventListener("keydown", (e) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (fly && ["w", "a", "s", "d", "q", "e", "Shift"].includes(key)) {
      e.preventDefault();
      pressed.add(key);
    }
    if (key === "Escape" && fly) setFly(false);
    if (key === "1") focusMachine("all");
    if (key === "2") $("#top-view").click();
  });
  addEventListener("keyup", (e) =>
    pressed.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key),
  );
  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    if (cameraFitMode && !fly) fitSceneView(cameraFitMode, false);
    else frameViewport();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
  });
  document.addEventListener("visibilitychange", () => {
    pressed.clear();
    if (document.hidden) {
      stream?.close();
      loungeContest?.reset();
      clearPulses();
      stopReplay();
      tracker.initialized.clear();
      lastReceived = 0;
    } else {
      tracker.initialized.clear();
      connect();
      lastAnimationTime = performance.now();
    }
  });
  setInterval(() => {
    updateConnection();
    if (snapshot) {
      renderTeams();
      renderSelection();
    }
  }, 1000);
}
initScene()
  .then(() => {
    events();
    connect();
  })
  .catch((e) => {
    $("#loading strong").textContent = "The 3D scene could not load";
    $("#loading span").textContent =
      "Reload this page. Your existing studio remains available on port 8790.";
    console.error(e);
  });
