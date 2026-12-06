import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createSpeedCube } from "./speed-cube.js";

const attentionStates = new Set([
  "waiting",
  "blocked",
  "attention",
  "waiting_input",
  "needs_input",
  "error",
]);
const restingStates = new Set(["idle", "done"]);
const TAU = Math.PI * 2;

function seedHash(seed) {
  let hash = 2166136261;
  for (const character of String(seed)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
function mesh(parent, name, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.name = name;
  object.position.set(x, y, z);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}
const paint = (color, roughness = 0.8) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.04 });
const rounded = (w, h, d, radius = 0.035) =>
  new RoundedBoxGeometry(w, h, d, 2, Math.min(radius, w / 4, h / 4, d / 4));
function box(parent, name, size, mat, pos) {
  return mesh(parent, name, rounded(...size), mat, ...pos);
}
function limb(parent, name, a, b, radius, mat) {
  const from = new THREE.Vector3(...a),
    to = new THREE.Vector3(...b);
  const object = mesh(
    parent,
    name,
    new THREE.CylinderGeometry(radius, radius, from.distanceTo(to), 8),
    mat,
  );
  object.position.copy(from).add(to).multiplyScalar(0.5);
  object.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    to.sub(from).normalize(),
  );
  return object;
}
// Bake static decoration by material. Furniture and facial details stay cheap
// even when every live role owns a fully furnished cubicle.
function batchStatic(parent) {
  const batches = new Map();
  parent.updateMatrixWorld(true);
  const inverse = parent.matrixWorld.clone().invert();
  parent.traverse((object) => {
    if (!object.isMesh) return;
    const geometry = object.geometry
      .clone()
      .applyMatrix4(inverse.clone().multiply(object.matrixWorld));
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (flat !== geometry) geometry.dispose();
    const list = batches.get(object.material) || [];
    list.push(flat);
    batches.set(object.material, list);
  });
  parent.clear();
  for (const [mat, list] of batches) {
    const merged = mergeGeometries(list, false);
    for (const geometry of list) geometry.dispose();
    mesh(parent, `static-${parent.name}-${batches.size}`, merged, mat);
  }
}

/** A task lamp with a soft desk pool, no per-desk dynamic light or texture. */
export function createDeskLamp({ shadeColor = 0x456b58 } = {}) {
  const group = new THREE.Group();
  group.name = "desk-lamp";
  const shell = paint(shadeColor, 0.45),
    brass = paint(0xbca578, 0.45);
  shell.name = "task-lamp-shell";
  shell.emissive.set(0xffbf66);
  shell.emissiveIntensity = 0;
  const hardware = new THREE.Group();
  hardware.name = "lamp-hardware";
  group.add(hardware);
  mesh(
    hardware,
    "lamp-base",
    new THREE.CylinderGeometry(0.17, 0.19, 0.035, 16),
    shell,
    0,
    0.02,
    0,
  );
  limb(
    hardware,
    "lamp-lower-arm",
    [0, 0.04, 0],
    [0.03, 0.31, 0.01],
    0.023,
    brass,
  );
  limb(
    hardware,
    "lamp-upper-arm",
    [0.03, 0.31, 0.01],
    [-0.19, 0.48, 0.01],
    0.023,
    brass,
  );
  mesh(
    hardware,
    "lamp-joint",
    new THREE.SphereGeometry(0.045, 10, 6),
    shell,
    0.03,
    0.31,
    0.01,
  );
  mesh(
    hardware,
    "lamp-shade",
    new THREE.CylinderGeometry(0.08, 0.2, 0.17, 16, 1, true),
    shell,
    -0.19,
    0.47,
    0.01,
  );
  mesh(
    hardware,
    "lamp-shade-cap",
    new THREE.CircleGeometry(0.08, 16),
    shell,
    -0.19,
    0.555,
    0.01,
  ).rotation.x = -Math.PI / 2;
  batchStatic(hardware);
  const bulbMaterial = new THREE.MeshStandardMaterial({
    color: 0xc1a270,
    emissive: 0xffca71,
    emissiveIntensity: 0,
    roughness: 0.8,
  });
  const bulb = mesh(
    group,
    "lamp-bulb",
    new THREE.SphereGeometry(0.075, 12, 8),
    bulbMaterial,
    -0.19,
    0.405,
    0.01,
  );
  bulb.castShadow = false;
  // The exposed warm rim remains legible from the room overview, where the
  // shade can hide the bulb. It shares the same strict work-state material.
  const rim = mesh(
    group,
    "lamp-work-rim",
    new THREE.TorusGeometry(0.198, 0.014, 5, 24),
    bulbMaterial,
    -0.19,
    0.385,
    0.01,
  );
  rim.rotation.x = Math.PI / 2;
  rim.castShadow = false;
  const poolMaterial = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(0xffc46c) } },
    vertexShader:
      "varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:
      "varying vec2 vUv; uniform vec3 color; void main(){float r=length((vUv-.5)*2.);float a=pow(max(0.,1.-r),1.7)*.58;gl_FragColor=vec4(color,a);}",
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pool = mesh(
    group,
    "lamp-pool",
    new THREE.PlaneGeometry(0.98, 0.88),
    poolMaterial,
    -0.22,
    0.008,
    -0.09,
  );
  pool.rotation.x = -Math.PI / 2;
  pool.castShadow = pool.receiveShadow = false;
  pool.renderOrder = 1;
  function update({ working = false } = {}) {
    const on = working === true;
    group.userData.working = on;
    bulbMaterial.emissiveIntensity = on ? 3.4 : 0;
    shell.emissiveIntensity = on ? 0.28 : 0;
    pool.visible = on;
  }
  update();
  return { group, update };
}

/**
 * A small, human developer and their cubicle. Time/delta are seconds. The
 * caller owns freshness and disposes geometry/materials on removal. Clothes
 * and idle quirks are decorative; typing and task lamps reflect live work.
 * `actor` is the movable human. Optional `outing` supplies station-relative
 * offset, +Z-forward heading, standing fraction, walking/activity, elapsed
 * phase, traveled-distance gait, atDesk and a stable decorative flavor.
 * Fresh idle lounge outings may carry a cosmetic contest with brand MoYu or
 * GAN16, phase race/win/lose, and phase-local time in seconds (8s race, 2s result).
 * The caller owns navigation; this module never invents destinations or work.
 */
export function createAgentCharacter({
  role = "agent",
  seed = role,
  bodyMaterial,
  darkMaterial,
  glowMaterial,
}) {
  const group = new THREE.Group();
  group.name = "agent-character";
  const actor = new THREE.Group();
  actor.name = "agent-avatar";
  group.add(actor);
  const hash = seedHash(seed),
    phase = (hash / 4294967296) * TAU;
  const pace = 0.88 + (phase / TAU) * 0.24;
  const restPeriod = 9.5 + (phase / TAU) * 4.2;
  const style = (hash >>> 7) % 5;
  const wearsCap = style === 4 || (style === 0 && (hash & 1) === 0);
  const wearsBeanie = style === 2 || (style === 0 && !wearsCap);
  const accent = glowMaterial.color.clone();
  const skin = paint(
    [0xe8b98d, 0xc48d64, 0x9c6246, 0x754a37, 0xf0c7a5][hash % 5],
  );
  const cloth = paint(
    [0x718770, 0xd58c5e, 0x9e8cb0, 0x5a8290, 0xc2a453][(hash >>> 3) % 5],
  );
  const hood = paint(cloth.color.clone().multiplyScalar(0.82));
  const trouser = paint([0x334656, 0x424740, 0x51414b][(hash >>> 12) % 3]);
  for (const fabric of [cloth, hood, trouser]) {
    fabric.roughness = 0.94;
    fabric.metalness = 0;
  }
  const hair = paint(
    [0x302722, 0x493025, 0x8c5935, 0x292d35][(hash >>> 15) % 4],
  );
  const cream = paint(0xe9dfc9),
    ink = paint(0x283239, 0.5),
    sole = paint(0xded5c0);
  hair.name = "developer-hair";
  cream.name = "canvas-trim";
  const hat = paint(
    [0x966c4d, 0x62705b, 0x555d60, 0x51656b, 0x776555][(hash >>> 17) % 5],
    0.96,
  );
  hat.name = wearsBeanie ? "Upholstery · knitted beanie" : "headwear-fabric";
  hat.metalness = 0;
  const wood = paint(0xbe956a),
    edge = paint(0x9b7653),
    felt = paint([0x6c8179, 0x8d7969, 0x7c8194][(hash >>> 18) % 3]);
  wood.name = "Oak · cubicle desktop";
  edge.name = "Oak · cubicle edge";
  felt.name = "Upholstery · cubicle felt";
  group.userData.personality = [
    wearsCap ? "flipped-brim cyclist" : "folded-beanie developer",
    "headphone daydreamer",
    "tie-dye debugger",
    "curly-haired creative",
    "biker-cap cardigan",
  ][style];
  group.userData.headwear = wearsCap
    ? "flipped-brim cap"
    : wearsBeanie
      ? "beanie"
      : style === 3
        ? "bare head"
        : "headphones";
  const jointGeometry = new THREE.SphereGeometry(0.095, 8, 6);

  // The human can leave the cubicle; furniture remains rooted at the station.
  const legs = [];
  for (const side of [-1, 1]) {
    const foot = mesh(
      actor,
      `foot-${side}`,
      rounded(0.25, 0.13, 0.38),
      sole,
      side * 0.18,
      0.075,
      -0.1,
    );
    box(
      foot,
      `sneaker-upper-${side}`,
      [0.21, 0.105, 0.29],
      cloth,
      [0, 0.055, -0.01],
    );
    box(
      foot,
      `sneaker-laces-${side}`,
      [0.13, 0.014, 0.1],
      cream,
      [0, 0.112, 0.025],
    );
    const shin = mesh(
      actor,
      `leg-${side}`,
      new THREE.CylinderGeometry(0.1, 0.11, 1, 8),
      trouser,
      side * 0.18,
      0.29,
      -0.15,
    );
    const thigh = mesh(
      actor,
      `thigh-${side}`,
      new THREE.CylinderGeometry(0.12, 0.11, 1, 8),
      trouser,
    );
    const knee = mesh(actor, `knee-${side}`, jointGeometry, trouser);
    legs.push({ side, foot, shin, thigh, knee });
  }
  const chair = new THREE.Group();
  chair.name = "office-chair";
  group.add(chair);
  mesh(
    chair,
    "chair-stem",
    new THREE.CylinderGeometry(0.055, 0.06, 0.32, 8),
    ink,
    0,
    0.28,
    -0.43,
  );
  box(chair, "chair-seat", [0.68, 0.13, 0.58], felt, [0, 0.51, -0.43]);
  box(chair, "chair-back", [0.67, 0.59, 0.11], felt, [0, 0.88, -0.72]);
  limb(chair, "back-support", [0, 0.28, -0.43], [0, 0.88, -0.72], 0.035, ink);
  for (let i = 0; i < 5; i++) {
    const a = (i * TAU) / 5,
      x = Math.cos(a) * 0.43,
      z = -0.43 + Math.sin(a) * 0.43;
    limb(chair, `chair-spoke-${i}`, [0, 0.13, -0.43], [x, 0.1, z], 0.025, ink);
    mesh(
      chair,
      `caster-${i}`,
      new THREE.SphereGeometry(0.055, 8, 6),
      ink,
      x,
      0.065,
      z,
    );
  }
  batchStatic(chair);

  const torso = new THREE.Group();
  torso.name = "torso-pivot";
  torso.position.set(0, 0.55, -0.18);
  actor.add(torso);
  const clothes = new THREE.Group();
  clothes.name = "hoodie";
  torso.add(clothes);
  const body = mesh(
    clothes,
    "body",
    new THREE.CapsuleGeometry(0.27, 0.25, 4, 12),
    cloth,
    0,
    0.31,
    -0.1,
  );
  body.scale.z = 0.84;
  mesh(
    clothes,
    "hood",
    new THREE.TorusGeometry(0.22, 0.075, 6, 14, Math.PI),
    hood,
    0,
    0.57,
    -0.18,
  ).rotation.x = Math.PI / 2;
  box(clothes, "hoodie-pocket", [0.31, 0.14, 0.025], hood, [0, 0.22, 0.13]);
  limb(
    clothes,
    "pocket-top-seam",
    [-0.14, 0.275, 0.147],
    [0.14, 0.275, 0.147],
    0.004,
    cloth,
  );
  box(clothes, "hoodie-hem", [0.38, 0.012, 0.02], hood, [0, 0.1, 0.105]);
  for (const side of [-1, 1])
    limb(
      clothes,
      `hoodie-cord-${side}`,
      [side * 0.065, 0.56, 0.13],
      [side * 0.075, 0.39, 0.15],
      0.009,
      cream,
    );
  if (style === 2) {
    for (let i = 0; i < 3; i++) {
      const patch = mesh(
        clothes,
        `tie-dye-${i}`,
        new THREE.CircleGeometry(0.11 - i * 0.023, 12),
        paint([0xd3ab72, 0xa889ac, 0x8cb6a5][i]),
        0.08,
        0.38,
        0.157 + i * 0.002,
      );
      patch.scale.y = 0.85;
    }
  } else if (style === 4) {
    box(
      clothes,
      "cardigan-placket",
      [0.028, 0.44, 0.023],
      cream,
      [0, 0.31, 0.14],
    );
    for (let i = 0; i < 3; i++)
      mesh(
        clothes,
        `cardigan-button-${i}`,
        new THREE.SphereGeometry(0.014, 6, 4),
        ink,
        0.025,
        0.18 + i * 0.1,
        0.16,
      );
  }
  mesh(
    clothes,
    "neck",
    new THREE.CylinderGeometry(0.09, 0.1, 0.15, 8),
    skin,
    0,
    0.72,
    -0.07,
  );
  batchStatic(clothes);

  const head = new THREE.Group();
  head.name = "head-pivot";
  head.position.set(0, 1.01, -0.07);
  torso.add(head);
  const face = mesh(
    head,
    "head",
    new THREE.SphereGeometry(0.285, 16, 12),
    skin,
  );
  face.scale.set(0.94, 1.07, 0.9);
  for (const side of [-1, 1]) {
    mesh(
      head,
      `ear-${side}`,
      new THREE.SphereGeometry(0.067, 8, 6),
      skin,
      side * 0.264,
      -0.015,
      0,
    );
    mesh(
      head,
      `eye-${side}`,
      new THREE.SphereGeometry(0.027, 8, 6),
      ink,
      side * 0.095,
      0.035,
      0.238,
    ).scale.y = 0.63;
    box(head, `brow-${side}`, [0.09, 0.022, 0.015], hair, [
      side * 0.097,
      0.112,
      0.226,
    ]).rotation.z = side * 0.12;
  }
  mesh(
    head,
    "nose",
    new THREE.SphereGeometry(0.046, 8, 6),
    skin,
    0,
    -0.015,
    0.253,
  ).scale.set(0.8, 1, 1.35);
  box(head, "smile", [0.081, 0.018, 0.012], hair, [0, -0.12, 0.233]);
  if (style === 0 || style === 4) {
    const beard = mesh(
      head,
      "beard",
      new THREE.SphereGeometry(0.19, 12, 8),
      hair,
      0,
      -0.12,
      0.11,
    );
    beard.scale.set(1, 0.7, 0.75);
    box(head, "beard-smile", [0.082, 0.018, 0.016], skin, [0, -0.1, 0.258]);
  }
  const hairCap = mesh(
    head,
    "hair-cap",
    // The old 55% dome reached below eye level, hiding faces even without a hat.
    new THREE.SphereGeometry(0.29, 14, 10, 0, TAU, 0, Math.PI * 0.38),
    hair,
    0,
    0.04,
    -0.018,
  );
  hairCap.scale.set(0.98, 1, 0.96);
  let bikeCap;
  if (wearsCap) {
    bikeCap = new THREE.Group();
    bikeCap.name = "flipped-brim-cap";
    const crown = mesh(
      bikeCap,
      "cap-crown",
      new THREE.SphereGeometry(0.307, 16, 10, 0, TAU, 0, Math.PI / 2),
      hat,
      0,
      0.18,
      -0.025,
    );
    crown.scale.y = 0.58;
    mesh(
      bikeCap,
      "cap-band",
      new THREE.CylinderGeometry(0.306, 0.302, 0.045, 16),
      hat,
      0,
      0.175,
      -0.025,
    );
    // A cloth cycling peak folds upward: its cream underside faces forward,
    // with a dark rim and a visibly lower crown than the remaining beanies.
    const peak = new THREE.BufferGeometry();
    const vertices = [];
    const edgePoint = (i, front) => {
      const a = (i / 12) * Math.PI;
      return [
        Math.cos(a) * (front ? 0.25 : 0.23),
        front ? 0.205 + Math.sin(a) * 0.16 : 0.17,
        (front ? 0.23 : 0.155) + Math.sin(a) * (front ? 0.23 : 0.1),
      ];
    };
    for (let i = 0; i < 12; i++) {
      const rear = edgePoint(i, false),
        nextRear = edgePoint(i + 1, false),
        front = edgePoint(i, true),
        nextFront = edgePoint(i + 1, true);
      vertices.push(
        ...rear,
        ...front,
        ...nextFront,
        ...rear,
        ...nextFront,
        ...nextRear,
      );
      limb(bikeCap, `cap-peak-rim-${i}`, front, nextFront, 0.012, hat);
    }
    peak.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    peak.computeVertexNormals();
    const peakCloth = cream.clone();
    peakCloth.name = "cycling-peak-cloth";
    peakCloth.side = THREE.DoubleSide;
    mesh(bikeCap, "upturned-peak", peak, peakCloth);
    box(
      bikeCap,
      "cap-center-stripe",
      [0.035, 0.012, 0.18],
      cream,
      [0, 0.355, -0.025],
    );
    batchStatic(bikeCap);
  } else if (wearsBeanie) {
    const beanie = mesh(
      head,
      "beanie",
      new THREE.SphereGeometry(0.288, 16, 10, 0, TAU, 0, Math.PI / 2),
      hat,
      0,
      0.186,
      -0.02,
    );
    beanie.scale.y = 0.66;
    // A compact folded cuff, with shallow ribs baked into its surface. The
    // entire lower edge clears the brows/glasses; no texture or extra draw call.
    const cuff = new THREE.CylinderGeometry(0.286, 0.282, 0.072, 64, 1, true);
    const cuffPositions = cuff.getAttribute("position");
    for (let i = 0; i < cuffPositions.count; i++) {
      const x = cuffPositions.getX(i),
        z = cuffPositions.getZ(i);
      const radius = Math.hypot(x, z);
      const rib = 0.0025 * (0.5 + 0.5 * Math.cos(Math.atan2(x, z) * 32));
      cuffPositions.setXYZ(
        i,
        x * (1 + rib / radius),
        cuffPositions.getY(i),
        z * (1 + rib / radius),
      );
    }
    cuff.computeVertexNormals();
    mesh(head, "beanie-cuff", cuff, hat, 0, 0.19, -0.02);
    mesh(
      head,
      "beanie-fold-seam",
      new THREE.TorusGeometry(0.284, 0.007, 4, 48),
      hat,
      0,
      0.158,
      -0.02,
    ).rotation.x = Math.PI / 2;
    box(head, "beanie-tag", [0.065, 0.042, 0.014], cream, [0.105, 0.193, 0.25]);
  } else if (style === 3) {
    for (let i = 0; i < 7; i++) {
      const a = (i * TAU) / 7;
      mesh(
        head,
        `curls-${i}`,
        new THREE.IcosahedronGeometry(0.105, 1),
        hair,
        Math.cos(a) * 0.19,
        0.26,
        Math.sin(a) * 0.17 - 0.015,
      );
    }
  }
  if (style === 0 || style === 3 || style === 4) {
    for (const side of [-1, 1])
      mesh(
        head,
        `glasses-${side}`,
        new THREE.TorusGeometry(0.079, 0.013, 5, 12),
        ink,
        side * 0.105,
        0.032,
        0.267,
      );
    box(head, "glasses-bridge", [0.055, 0.014, 0.016], ink, [0, 0.038, 0.267]);
    for (const side of [-1, 1])
      limb(
        head,
        `glasses-temple-${side}`,
        [side * 0.18, 0.04, 0.25],
        [side * 0.255, 0.05, 0.0],
        0.012,
        ink,
      );
  }
  if (style === 1 || style === 2) {
    const band = mesh(
      head,
      "headphone-band",
      new THREE.TorusGeometry(0.32, 0.034, 6, 20, Math.PI),
      ink,
      0,
      0.02,
      -0.025,
    );
    for (const side of [-1, 1]) {
      box(head, `headphone-cup-${side}`, [0.11, 0.18, 0.14], hat, [
        side * 0.3,
        0,
        -0.025,
      ]);
      box(head, `headphone-pad-${side}`, [0.035, 0.14, 0.115], ink, [
        side * 0.25,
        0,
        -0.025,
      ]);
    }
  }
  batchStatic(head);
  if (bikeCap) head.add(bikeCap);
  head.updateWorldMatrix(true, true);
  const headBounds = new THREE.Box3();
  const headInverse = head.matrixWorld.clone().invert();
  head.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.computeBoundingBox();
    headBounds.union(
      object.geometry.boundingBox
        .clone()
        .applyMatrix4(
          new THREE.Matrix4().multiplyMatrices(headInverse, object.matrixWorld),
        ),
    );
  });
  const headCorners = [];
  for (const x of [headBounds.min.x, headBounds.max.x])
    for (const y of [headBounds.min.y, headBounds.max.y])
      for (const z of [headBounds.min.z, headBounds.max.z])
        headCorners.push(new THREE.Vector3(x, y, z));
  const labelCorner = new THREE.Vector3();

  const upperArms = [],
    lowerArms = [],
    hands = [];
  const upperGeometry = new THREE.CapsuleGeometry(0.1, 0.1, 3, 8),
    lowerGeometry = new THREE.CapsuleGeometry(0.082, 0.12, 3, 8),
    handGeometry = new THREE.SphereGeometry(0.086, 10, 8);
  for (const side of [-1, 1]) {
    const upper = new THREE.Group();
    upper.name = `shoulder-${side}`;
    upper.position.set(side * 0.35, 0.56, -0.055);
    torso.add(upper);
    mesh(upper, `upper-arm-${side}`, upperGeometry, cloth, 0, -0.13, 0);
    const lower = new THREE.Group();
    lower.name = `elbow-${side}`;
    lower.position.y = -0.26;
    upper.add(lower);
    mesh(lower, `forearm-${side}`, lowerGeometry, cloth, 0, -0.12, 0);
    mesh(
      lower,
      `cuff-${side}`,
      new THREE.CylinderGeometry(0.086, 0.085, 0.055, 8),
      hood,
      0,
      -0.24,
      0,
    );
    const hand = mesh(lower, `hand-${side}`, handGeometry, skin, 0, -0.29, 0);
    hand.scale.set(0.9, 1, 1.05);
    upperArms.push(upper);
    lowerArms.push(lower);
    hands.push(hand);
  }
  const breakMug = new THREE.Group();
  breakMug.name = "break-mug";
  breakMug.position.set(-0.35, 1.2, 0);
  actor.add(breakMug);
  mesh(
    breakMug,
    "break-cup",
    new THREE.CylinderGeometry(0.09, 0.075, 0.18, 12),
    cream,
  );
  mesh(
    breakMug,
    "break-coffee",
    new THREE.CircleGeometry(0.078, 12),
    hair,
    0,
    0.091,
    0,
  ).rotation.x = -Math.PI / 2;
  mesh(
    breakMug,
    "break-handle",
    new THREE.TorusGeometry(0.06, 0.018, 6, 10),
    cream,
    -0.1,
    0,
    0,
  ).rotation.y = Math.PI / 2;
  batchStatic(breakMug);
  breakMug.visible = false;
  const cube = createSpeedCube();
  cube.group.position.set(0, 1.28, 0.23);
  cube.group.visible = false;
  actor.add(cube.group);

  // Low upholstered partitions read as cubicles without hiding faces or work.
  const consoleGroup = new THREE.Group();
  consoleGroup.name = "workstation";
  group.add(consoleGroup);
  const furniture = new THREE.Group();
  furniture.name = "cubicle-furniture";
  consoleGroup.add(furniture);
  box(furniture, "cubicle-back", [2.76, 1.0, 0.09], felt, [0, 0.5, -1.19]);
  for (const side of [-1, 1]) {
    // The left rear is an actual doorway into the aisle, not a wall the
    // strolling avatar has to pass through.
    const depth = side === -1 ? 0.98 : 2.38;
    const z = side === -1 ? 0.67 : -0.04;
    box(furniture, `cubicle-side-${side}`, [0.09, 1.0, depth], felt, [
      side * 1.335,
      0.5,
      z,
    ]);
    box(furniture, `cubicle-side-cap-${side}`, [0.12, 0.045, depth], wood, [
      side * 1.335,
      1.015,
      z,
    ]);
  }
  box(
    furniture,
    "cubicle-back-cap",
    [2.78, 0.045, 0.12],
    wood,
    [0, 1.015, -1.19],
  );
  box(furniture, "desk-top", [2.48, 0.1, 1.02], wood, [0, 0.78, 0.67]);
  for (const x of [-1.07, 1.07])
    for (const z of [0.28, 1.04])
      box(furniture, "desk-leg", [0.055, 0.72, 0.055], ink, [x, 0.36, z]);
  box(
    furniture,
    "drawer-pedestal",
    [0.42, 0.63, 0.64],
    cream,
    [-0.92, 0.34, 0.69],
  );
  for (let i = 0; i < 2; i++)
    box(furniture, `drawer-handle-${i}`, [0.18, 0.026, 0.035], edge, [
      -0.92,
      0.28 + i * 0.24,
      0.35,
    ]);
  box(furniture, "keyboard-deck", [0.88, 0.04, 0.3], ink, [0, 0.85, 0.38]);
  box(furniture, "mouse-pad", [0.3, 0.018, 0.33], felt, [0.64, 0.839, 0.39]);
  mesh(
    furniture,
    "mouse",
    new THREE.SphereGeometry(0.077, 10, 6),
    cream,
    0.64,
    0.87,
    0.37,
  ).scale.set(0.75, 0.45, 1.1);
  box(furniture, "monitor-base", [0.41, 0.025, 0.24], ink, [0, 0.85, 0.92]);
  box(furniture, "display-mount", [0.08, 0.28, 0.07], ink, [0, 0.99, 0.94]);
  // A proper monitor has a dark rear, a tiny sticker and a screen facing its owner.
  box(furniture, "monitor-case", [1.08, 0.62, 0.075], ink, [0, 1.27, 0.94]);
  box(
    furniture,
    "monitor-sticker",
    [0.19, 0.08, 0.008],
    hat,
    [0.28, 1.22, 0.983],
  );
  box(
    furniture,
    "sticky-note",
    [0.15, 0.17, 0.012],
    paint(0xe1bb6e),
    [-0.43, 1.06, 0.892],
  ).rotation.z = -0.15;
  // Coffee, succulent, headphones case and a cheeky donut/pizza desk snack.
  const mugColor = paint(
    [0xb96346, 0x6c9297, 0xd0ae62, 0x9a7d9d, 0x7d936b][style],
  );
  mesh(
    furniture,
    "coffee-mug",
    new THREE.CylinderGeometry(0.1, 0.085, 0.19, 12),
    mugColor,
    -0.76,
    0.935,
    0.44,
  );
  mesh(
    furniture,
    "coffee",
    new THREE.CircleGeometry(0.085, 12),
    hair,
    -0.76,
    1.033,
    0.44,
  ).rotation.x = -Math.PI / 2;
  mesh(
    furniture,
    "mug-handle",
    new THREE.TorusGeometry(0.07, 0.022, 6, 10),
    mugColor,
    -0.88,
    0.943,
    0.44,
  ).rotation.y = Math.PI / 2;
  mesh(
    furniture,
    "succulent-pot",
    new THREE.CylinderGeometry(0.095, 0.068, 0.13, 8),
    paint(0xc18060),
    -1.02,
    0.895,
    0.99,
  );
  const green = paint(0x64865a);
  for (let i = 0; i < 5; i++) {
    const a = (i * TAU) / 5;
    const leaf = mesh(
      furniture,
      `succulent-leaf-${i}`,
      new THREE.SphereGeometry(0.065, 8, 6),
      green,
      -1.02 + Math.cos(a) * 0.05,
      1.0,
      0.99 + Math.sin(a) * 0.05,
    );
    leaf.scale.set(0.55, 1.5, 0.6);
    leaf.rotation.z = Math.cos(a) * 0.45;
    leaf.rotation.x = Math.sin(a) * 0.45;
  }
  mesh(
    furniture,
    "snack-plate",
    new THREE.CylinderGeometry(0.16, 0.15, 0.022, 16),
    cream,
    0.98,
    0.845,
    0.34,
  );
  if (style % 2 === 0) {
    const pastry = paint(0xbf824c),
      icing = paint(0xc29ab5);
    mesh(
      furniture,
      "donut",
      new THREE.TorusGeometry(0.083, 0.035, 6, 12),
      pastry,
      0.98,
      0.878,
      0.34,
    ).rotation.x = Math.PI / 2;
    mesh(
      furniture,
      "donut-icing",
      new THREE.TorusGeometry(0.083, 0.027, 6, 12),
      icing,
      0.98,
      0.896,
      0.34,
    ).rotation.x = Math.PI / 2;
  } else {
    const pizza = mesh(
      furniture,
      "pizza-slice",
      new THREE.CylinderGeometry(0.13, 0.13, 0.035, 3),
      paint(0xe0b464),
      0.98,
      0.88,
      0.34,
    );
    for (let i = 0; i < 3; i++)
      mesh(
        furniture,
        "pepperoni",
        new THREE.CylinderGeometry(0.019, 0.019, 0.008, 8),
        paint(0xa6533e),
        0.95 + i * 0.025,
        0.902,
        0.32 + (i % 2) * 0.045,
      );
  }
  batchStatic(furniture);

  const matrix = new THREE.Matrix4();
  const keys = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.11, 0.012, 0.052),
    cream,
    15,
  );
  keys.name = "keyboard-keys";
  for (let i = 0; i < 15; i++) {
    matrix.makeTranslation(
      ((i % 5) - 2) * 0.15,
      0.878,
      0.29 + Math.floor(i / 5) * 0.085,
    );
    keys.setMatrixAt(i, matrix);
  }
  keys.instanceMatrix.needsUpdate = true;
  consoleGroup.add(keys);
  const display = new THREE.Group();
  display.name = "console-display";
  display.position.set(0, 1.27, 0.898);
  display.rotation.y = Math.PI;
  consoleGroup.add(display);
  const glassMaterial = new THREE.MeshBasicMaterial({
    color: 0x1b3535,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const glass = mesh(
    display,
    "display-glass",
    new THREE.PlaneGeometry(0.96, 0.5),
    glassMaterial,
  );
  glass.castShadow = false;
  const barsMaterial = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const bars = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.023, 0.012),
    barsMaterial,
    6,
  );
  bars.name = "screen-activity";
  bars.frustumCulled = false;
  display.add(bars);
  const indicatorMaterial = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.6,
  });
  const indicator = mesh(
    display,
    "status-light",
    new THREE.BoxGeometry(0.048, 0.018, 0.012),
    indicatorMaterial,
    0.43,
    -0.275,
    0.002,
  );
  const keyLightMaterial = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.35,
  });
  const keyLight = mesh(
    consoleGroup,
    "keyboard-light",
    new THREE.BoxGeometry(0.73, 0.009, 0.009),
    keyLightMaterial,
    0,
    0.877,
    0.51,
  );
  indicator.castShadow = keyLight.castShadow = false;
  const lamp = createDeskLamp({
    shadeColor: [0x487567, 0xa5684d, 0x657b92, 0x8c7654, 0x6e8268][style],
  });
  lamp.group.position.set(0.88, 0.835, 0.93);
  consoleGroup.add(lamp.group);

  const barPosition = new THREE.Vector3(),
    barScale = new THREE.Vector3(),
    barRotation = new THREE.Quaternion();
  let workMix = 0,
    attentionMix = 0,
    reactionAt = -Infinity,
    reactionKind = "receive",
    outingClock = 0,
    outingGait = 0,
    hasMug = false,
    contestPose = false,
    wasAway = false;
  const messageDuration = 1.35;
  const boneStart = new THREE.Vector3(),
    boneEnd = new THREE.Vector3(),
    kneePoint = new THREE.Vector3(),
    boneDirection = new THREE.Vector3(),
    upAxis = new THREE.Vector3(0, 1, 0),
    cupPosition = new THREE.Vector3();

  function placeBone(bone, from, to) {
    bone.position.copy(from).add(to).multiplyScalar(0.5);
    boneDirection.subVectors(to, from);
    bone.scale.y = boneDirection.length();
    bone.quaternion.setFromUnitVectors(upAxis, boneDirection.normalize());
  }

  function poseLegs(standing = 0, gait = 0, walking = false) {
    for (const [i, leg] of legs.entries()) {
      const cycle = (((gait / 0.93 + i * 0.5) % 1) + 1) % 1;
      const swing = walking && cycle > 0.58 ? (cycle - 0.58) / 0.42 : 0;
      const stride = !walking
        ? 0
        : cycle <= 0.58
          ? 0.27 - (0.54 * cycle) / 0.58
          : -0.27 + 0.54 * (swing * swing * (3 - 2 * swing));
      const lift = Math.sin(swing * Math.PI);
      leg.foot.position.set(
        leg.side * 0.18,
        0.075 + lift * 0.11 * standing,
        -0.1 + stride * standing,
      );
      leg.foot.rotation.set(-lift * 0.2 * standing, 0, 0);
      boneStart.set(
        leg.side * 0.18,
        0.5 + standing * 0.28,
        -0.46 + standing * 0.18,
      );
      boneEnd.set(
        leg.side * 0.18,
        leg.foot.position.y + 0.09,
        leg.foot.position.z - 0.05,
      );
      const dy = boneEnd.y - boneStart.y,
        dz = boneEnd.z - boneStart.z;
      const distance = Math.hypot(dy, dz);
      const along = (0.39 ** 2 - 0.37 ** 2 + distance ** 2) / (2 * distance);
      const bend = Math.sqrt(Math.max(0, 0.39 ** 2 - along ** 2));
      kneePoint.set(
        leg.side * 0.18,
        THREE.MathUtils.lerp(
          0.43,
          boneStart.y + (dy / distance) * along + (dz / distance) * bend,
          standing,
        ),
        THREE.MathUtils.lerp(
          -0.15,
          boneStart.z + (dz / distance) * along - (dy / distance) * bend,
          standing,
        ),
      );
      leg.knee.position.copy(kneePoint);
      placeBone(leg.thigh, boneStart, kneePoint);
      placeBone(leg.shin, kneePoint, boneEnd);
    }
  }

  function poseOuting(outing, standing, animated, strength, time, contest) {
    if (animated) {
      outingClock = Number.isFinite(outing.phase) ? outing.phase : 0;
      outingGait = Number.isFinite(outing.gait) ? outing.gait : 0;
    }
    const walking = outing.walking === true && standing > 0;
    const cycle = (outingGait / 0.93) * TAU;
    const fromDesk = Math.hypot(actor.position.x, actor.position.z);
    const elbowRoom = THREE.MathUtils.clamp((2.3 - fromDesk) / 0.6, 0, 1);
    const sway = walking
      ? Math.sin(cycle)
      : Math.sin(outingClock * 1.5 + phase);
    const activity = outing.activity;
    if (activity === "coffee" || activity === "lounge") hasMug = true;
    const breakTime =
      !walking && (activity === "coffee" || activity === "lounge");
    const sipPhase = (((outingClock + phase * 0.8) % 6.2) + 6.2) % 6.2;
    const sip =
      animated && breakTime && sipPhase > 4.5
        ? Math.sin(((sipPhase - 4.5) / 1.7) * Math.PI) ** 2
        : 0;
    const flavor = Number.isFinite(outing.flavor)
      ? Math.abs(Math.floor(outing.flavor)) % 4
      : style % 4;
    const quirkPeriod = 7.2 + (phase / TAU) * 1.6;
    const quirkPhase =
      (((outingClock + phase) % quirkPeriod) + quirkPeriod) % quirkPeriod;
    const quirk =
      animated && breakTime && quirkPhase > quirkPeriod - 3.6
        ? Math.sin(((quirkPhase - quirkPeriod + 3.6) / 3.6) * Math.PI) ** 2 *
          (1 - sip) *
          (0.6 + strength * 0.25) *
          (activity === "coffee" ? 0.6 : 1)
        : 0;
    const bounce = Math.sin(outingClock * (flavor === 1 ? 6 : 3.5) + phase);
    resetPose();
    poseLegs(standing, outingGait, walking);
    torso.position.y =
      0.55 +
      standing * 0.28 +
      (walking ? Math.abs(Math.sin(cycle)) * 0.017 * standing : 0);
    torso.rotation.set(
      walking
        ? 0.035 * standing
        : sip * 0.055 - quirk * (flavor === 0 ? 0.07 : 0.025),
      animated ? sway * (walking ? 0.035 : 0.025) * standing : 0,
      animated
        ? sway * (walking ? 0.025 : 0.012) * standing + quirk * bounce * 0.07
        : 0,
    );
    head.rotation.set(
      sip * 0.12 + quirk * (flavor === 1 ? bounce * 0.13 : -0.08),
      animated ? Math.sin(outingClock * 0.6 + phase) * 0.12 * standing : 0,
      animated
        ? quirk * (flavor === 1 ? Math.sin(outingClock * 5) * 0.16 : 0.11)
        : 0,
    );
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      upperArms[i].rotation.x = walking
        ? Math.sin(cycle + i * Math.PI) * 0.38 * standing
        : -0.08;
      upperArms[i].rotation.z = -side * 0.09;
      // Tuck elbows while turning past the desk edge. Once in the aisle,
      // the same walk eases into an ordinary relaxed arm swing.
      lowerArms[i].rotation.x = walking
        ? -0.18 -
          elbowRoom * 0.87 -
          Math.max(0, Math.sin(cycle + i * Math.PI)) * (0.22 + elbowRoom * 0.38)
        : -0.15;
    }
    if (hasMug) {
      upperArms[0].rotation.set(-0.45 - sip * 0.95, 0, 0.18 + sip * 0.15);
      lowerArms[0].rotation.set(-1.15 - sip * 0.18, 0, 0);
    }
    if (
      !walking &&
      elbowRoom > 0 &&
      (activity === "standing" || activity === "returning")
    ) {
      // Standing/sitting also rotates the avatar. Keep both hands above the
      // desk until that turn is complete, including a carried coffee cup.
      for (let i = 0; i < 2; i++) {
        upperArms[i].rotation.x = -0.95;
        lowerArms[i].rotation.x = -1.15;
      }
    }
    if (quirk) {
      // A disco point, enthusiastic coffee story, head scratch, or one-arm
      // stretch. The mug hand stays steady and gestures never invent work.
      upperArms[1].rotation.x =
        -0.08 -
        quirk * (flavor === 0 ? 2.0 + bounce * 0.16 : flavor === 1 ? 0.7 : 1.9);
      upperArms[1].rotation.z = -0.09 - quirk * (flavor === 3 ? 0.45 : 0.18);
      lowerArms[1].rotation.x =
        -0.15 -
        quirk *
          (flavor === 2 ? 0.85 : flavor === 1 ? 0.6 + bounce * 0.35 : 0.25);
      hands[1].rotation.z = quirk * Math.sin(outingClock * 4.5) * 0.28;
    }
    // Doorway clearance wins over a flourish; the message still flies to the
    // character's actual hand. Once in the aisle the free hand can throw.
    if (animated && fromDesk >= 2.3) poseMailGesture(time);
    const mailBusy = time >= reactionAt && time - reactionAt < messageDuration;
    contestPose = !!contest && animated && !mailBusy;
    cube.group.visible = contestPose;
    if (contestPose) poseContest(contest, strength);
    breakMug.visible = hasMug && !contest;
    if (hasMug) {
      // Forward kinematics keep the cup in the left hand while its contents
      // stay upright; no scene traversal or allocation is needed per frame.
      cupPosition
        .copy(hands[0].position)
        .applyEuler(lowerArms[0].rotation)
        .add(lowerArms[0].position)
        .applyEuler(upperArms[0].rotation)
        .add(upperArms[0].position)
        .applyEuler(torso.rotation)
        .add(torso.position);
      breakMug.position.copy(cupPosition).addScaledVector(upAxis, 0.045);
      breakMug.position.x += 0.1;
      breakMug.position.z += 0.025;
      breakMug.rotation.x = -sip * 0.15;
    }
  }

  function setBars(time, animated) {
    const drift = animated ? (time * 0.34 + phase / TAU) % 1 : 0;
    for (let i = 0; i < 6; i++) {
      const width = 0.2 + ((i * 0.127 + phase * 0.1) % 0.43);
      barPosition.set(
        -0.34 + width / 2,
        0.16 - ((i / 6 + drift) % 1) * 0.32,
        0.009,
      );
      barScale.set(width, 1, 1);
      matrix.compose(barPosition, barRotation, barScale);
      bars.setMatrixAt(i, matrix);
    }
    bars.instanceMatrix.needsUpdate = true;
  }

  function resetPose() {
    torso.position.set(0, 0.55, -0.18);
    torso.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    poseLegs();
    for (let i = 0; i < 2; i++) {
      upperArms[i].rotation.set(-0.08, 0, i ? -0.08 : 0.08, "XYZ");
      lowerArms[i].rotation.set(-0.12, 0, 0);
      hands[i].rotation.set(0, 0, 0);
    }
  }

  const cubeHand = new THREE.Vector3(),
    armTarget = new THREE.Vector3(),
    torsoInverse = new THREE.Quaternion();
  function aimHand(index, target) {
    torsoInverse.copy(torso.quaternion).invert();
    armTarget
      .copy(target)
      .sub(torso.position)
      .applyQuaternion(torsoInverse)
      .sub(upperArms[index].position);
    const y = armTarget.y,
      z = Math.hypot(armTarget.x, armTarget.z);
    const elbow = -Math.acos(
      THREE.MathUtils.clamp(
        (armTarget.lengthSq() - 0.26 ** 2 - 0.29 ** 2) / (2 * 0.26 * 0.29),
        -1,
        1,
      ),
    );
    upperArms[index].rotation.set(
      -Math.atan2(z, -y) -
        Math.atan2(0.29 * Math.sin(elbow), 0.26 + 0.29 * Math.cos(elbow)),
      Math.atan2(armTarget.x, armTarget.z),
      0,
      "YXZ",
    );
    lowerArms[index].rotation.set(elbow, 0, 0);
    hands[index].rotation.set(0, 0, 0);
  }

  function poseContest(contest, strength) {
    const clock = Math.max(0, contest.time);
    const racing = contest.phase === "race";
    const flourish = racing ? 0 : Math.sin(Math.min(1, clock / 2) * Math.PI);
    const winning = contest.phase === "win";
    const flick = racing ? Math.sin(clock * 30) * 0.012 * strength : 0;
    torso.rotation.set(
      0,
      Math.sin(clock * 2) * 0.015,
      winning ? -flourish * 0.04 : flourish * 0.035,
    );
    head.rotation.set(
      racing
        ? 0.2 + Math.sin(clock * 5) * 0.035
        : winning
          ? -flourish * 0.15
          : flourish * 0.23,
      racing
        ? Math.sin(clock * 1.5) * 0.05
        : flourish * (winning ? -0.24 : 0.16),
      winning ? -flourish * 0.14 : flourish * 0.2,
    );
    cube.group.position.set(
      winning ? -flourish * 0.08 : 0,
      1.28 + (winning ? flourish * 0.15 : -flourish * 0.05),
      0.23,
    );
    cube.group.rotation.set(
      -0.12 + flick,
      0.15 + Math.sin(clock * 3) * (racing ? 0.045 : 0),
      flick * 0.5,
    );
    cube.update(contest);
    for (let i = 0; i < 2; i++) {
      // Hands cradle opposite sides of the cube, with a tiny regrip during
      // finger turns. Solve in three dimensions so the elbows stay attached.
      cubeHand
        .set(i ? 0.22 : -0.22, i ? flick : -0.015, 0)
        .applyEuler(cube.group.rotation)
        .add(cube.group.position);
      if (!racing && i === 1) {
        // Winner: a tiny smug fist pump. Loser: an exaggerated "seriously?"
        // palm-up shrug, while the left hand keeps hold of the solved cube.
        cubeHand.x += flourish * 0.19;
        cubeHand.y += flourish * (winning ? 0.22 : 0.08);
        cubeHand.z -= flourish * 0.13;
      }
      aimHand(i, cubeHand);
      if (!racing && i === 1)
        hands[i].rotation.z = flourish * (winning ? -0.6 : 1.3);
    }
  }

  function react(kind, time) {
    if ((kind !== "send" && kind !== "receive") || !Number.isFinite(time))
      return;
    reactionKind = kind;
    reactionAt = time;
  }

  function clearReaction() {
    reactionAt = -Infinity;
  }

  const mailBase = new THREE.Vector3();
  const mailTracks = {
    send: [
      [0, 0, 0],
      [0.18, 0, 0],
      [0.46, 0.4, -0.07],
      [0.62, 0.12, 0.48],
      [0.76, 0.02, 0.38],
      [0.88, 0, 0],
      [1, 0, 0],
    ],
    receive: [
      [0, 0, 0],
      [0.18, 0, 0],
      [0.46, 0.19, 0.43],
      [0.62, 0.11, 0.35],
      [0.76, 0.02, 0.38],
      [0.88, 0, 0],
      [1, 0, 0],
    ],
  };
  function aimWrist(index, y, z) {
    const elbow = -Math.acos(
      THREE.MathUtils.clamp(
        (y * y + z * z - 0.26 ** 2 - 0.29 ** 2) / (2 * 0.26 * 0.29),
        -1,
        1,
      ),
    );
    upperArms[index].rotation.set(
      -Math.atan2(z, -y) -
        Math.atan2(0.29 * Math.sin(elbow), 0.26 + 0.29 * Math.cos(elbow)),
      0,
      index === 1 ? -0.08 : 0.08,
      "XYZ",
    );
    lowerArms[index].rotation.set(elbow, 0, 0);
  }

  function poseMailGesture(time) {
    const progress = (time - reactionAt) / messageDuration;
    if (progress < 0 || progress >= 1) return;
    const upper = upperArms[1],
      lower = lowerArms[1],
      hand = hands[1];
    mailBase
      .copy(hand.position)
      .applyEuler(lower.rotation)
      .add(lower.position)
      .applyEuler(upper.rotation);
    const baseY = mailBase.y,
      baseZ = mailBase.z;
    const send = reactionKind === "send";
    // Lift clear of the desktop before winding up. On the return, pull back
    // above the desk before lowering to rest; direct angular blends clip it.
    const keys = mailTracks[reactionKind];
    keys[0][1] = keys[6][1] = baseY;
    keys[0][2] = keys[5][2] = keys[6][2] = baseZ;
    keys[1][1] = Math.max(baseY, 0.08);
    keys[1][2] = Math.min(baseZ, 0.16);
    keys[5][1] = Math.max(baseY, 0.03);
    let index = 1;
    while (progress > keys[index][0]) index++;
    const a = keys[index - 1],
      b = keys[index];
    const fraction = (progress - a[0]) / (b[0] - a[0]);
    const ease = fraction * fraction * (3 - 2 * fraction);
    const y = THREE.MathUtils.lerp(a[1], b[1], ease);
    const z = THREE.MathUtils.lerp(a[2], b[2], ease);
    aimWrist(1, y, z);
    hand.rotation.set(
      Math.sin(progress * Math.PI) * (send ? -0.3 : 0.25),
      0,
      0,
    );
  }

  // Pure accessor, in station-local coordinates, including an outing's yaw
  // and offset. Callers can launch real mail without updating world matrices.
  function getMailPoint(target = new THREE.Vector3()) {
    return target
      .copy(hands[1].position)
      .applyEuler(lowerArms[1].rotation)
      .add(lowerArms[1].position)
      .applyEuler(upperArms[1].rotation)
      .add(upperArms[1].position)
      .applyEuler(torso.rotation)
      .add(torso.position)
      .applyEuler(actor.rotation)
      .add(actor.position);
  }

  function getLabelPoint(target = new THREE.Vector3()) {
    let top = -Infinity;
    for (const corner of headCorners) {
      labelCorner
        .copy(corner)
        .applyEuler(head.rotation)
        .add(head.position)
        .applyEuler(torso.rotation)
        .add(torso.position)
        .applyEuler(actor.rotation)
        .add(actor.position);
      top = Math.max(top, labelCorner.y);
    }
    target
      .copy(head.position)
      .applyEuler(torso.rotation)
      .add(torso.position)
      .applyEuler(actor.rotation)
      .add(actor.position);
    target.y = top + 0.1;
    return target;
  }

  function update({
    time = 0,
    delta = 0,
    status = "unknown",
    fresh = false,
    motion = true,
    intensity = 1.2,
    selected = false,
    outing = null,
  } = {}) {
    const t = Number.isFinite(time) ? time : 0;
    const dt = Number.isFinite(delta) ? Math.max(0, Math.min(0.1, delta)) : 0;
    const strength = Number.isFinite(intensity)
      ? Math.max(0.5, Math.min(1.6, intensity))
      : 1.2;
    const working = fresh === true && status === "working";
    const attention = fresh === true && attentionStates.has(status);
    const known =
      working || attention || (fresh === true && restingStates.has(status));
    const animated = known && motion === true;
    const offset = outing?.offset;
    actor.position.set(
      Number.isFinite(offset?.[0]) ? offset[0] : 0,
      Number.isFinite(offset?.[1]) ? offset[1] : 0,
      Number.isFinite(offset?.[2]) ? offset[2] : 0,
    );
    actor.rotation.y = Number.isFinite(outing?.heading) ? outing.heading : 0;
    const standing = Number.isFinite(outing?.standing)
      ? THREE.MathUtils.clamp(outing.standing, 0, 1)
      : 0;
    const atDesk = !outing || outing.atDesk === true;
    const away = !!outing && (!atDesk || standing > 0.001);
    const requestedContest = outing?.contest;
    const contest =
      fresh === true &&
      restingStates.has(status) &&
      outing?.activity === "lounge" &&
      outing.walking !== true &&
      standing > 0.99 &&
      !atDesk &&
      (requestedContest?.brand === "MoYu" ||
        requestedContest?.brand === "GAN16") &&
      ["race", "win", "lose"].includes(requestedContest?.phase) &&
      Number.isFinite(requestedContest?.time)
        ? requestedContest
        : null;
    if (!contest) {
      cube.group.visible = false;
      contestPose = false;
    }
    const typingAtDesk = working && !away;
    chair.position.z = standing ? -0.2 * standing : 0;
    if (away && !wasAway) {
      outingClock = Number.isFinite(outing.phase) ? outing.phase : 0;
      outingGait = Number.isFinite(outing.gait) ? outing.gait : 0;
    }
    wasAway = away;
    if (!away) {
      hasMug = false;
      breakMug.visible = false;
      breakMug.rotation.set(0, 0, 0);
      poseLegs();
    }
    lamp.update({ working });
    bars.visible = working;
    indicator.visible = keyLight.visible = known;
    glassMaterial.opacity = known ? 0.96 : 0.35;
    indicatorMaterial.color.copy(attention ? attentionColor : accent);
    indicatorMaterial.opacity =
      attention && animated
        ? 0.65 + Math.sin(t * 2.2 + phase) * 0.18
        : working
          ? 0.9
          : 0.35;
    keyLightMaterial.opacity =
      working && animated
        ? 0.55 + Math.sin(t * 4.4 + phase) * 0.2
        : working
          ? 0.55
          : 0.18;
    setBars(t, working && animated);

    if (away) {
      workMix = attentionMix = 0;
      if (!animated) clearReaction();
      // The shared contest clock freezes on pause. Keep the matching hand
      // and layer pose too; work, stale data, or departure still abort above.
      if (contest && !motion && contestPose) return;
      poseOuting(outing, standing, animated, strength, t, contest);
      return;
    }

    if (!animated) {
      workMix = attentionMix = 0;
      clearReaction();
      resetPose();
      return;
    }

    const blend = -Math.expm1(-dt * 8);
    workMix += ((typingAtDesk ? 1 : 0) - workMix) * blend;
    attentionMix += ((attention ? 1 : 0) - attentionMix) * blend;
    // Stop typing on the very first non-working observation. Other posture
    // changes can ease, but a stale or finished agent must not keep typing.
    const activeWork = typingAtDesk ? workMix : 0;
    const activeAttention = attention ? attentionMix : 0;
    const cycle = t * pace + phase;
    const breath = Math.sin(cycle * 1.8) * 0.014;
    const look = Math.sin(cycle * 0.61) * Math.sin(cycle * 0.19);
    const age = t - reactionAt;
    const reaction =
      age >= 0 && age < messageDuration
        ? Math.sin((age / messageDuration) * Math.PI)
        : 0;
    const restWeight = 1 - activeWork;
    const restPhase = (t + phase * 1.7) % restPeriod;
    // A brief left-hand headphone/beanie adjustment and a sleepy lean give
    // each developer a quirk, distinct from work and the right attention hand.
    const restFidget =
      restingStates.has(status) && restPhase > restPeriod - 2.4
        ? Math.sin(((restPhase - restPeriod + 2.4) / 2.4) * Math.PI) ** 2 *
          (0.48 + strength * 0.34) *
          (1 - reaction)
        : 0;
    const gesturePeriod =
      role === "architect" ? 6.6 : role === "main" ? 8.1 : 10.7;
    const gesturePhase = (cycle % gesturePeriod) / gesturePeriod;
    const gesture =
      activeWork *
      Math.pow(
        Math.max(0, Math.sin(((gesturePhase - 0.72) / 0.28) * Math.PI)),
        2,
      ) *
      (gesturePhase > 0.72 ? 1 : 0);
    const shift = Math.sin(cycle * 1.17) * 0.018 * strength;
    const groove = restingStates.has(status)
      ? Math.max(0, Math.sin(cycle * 0.43)) ** 4 *
        (1 - restFidget) *
        (1 - reaction)
      : 0;
    const beat = Math.sin(cycle * (style === 1 || style === 2 ? 6.2 : 4.8));

    torso.position.y = 0.55 + breath * (0.8 + activeWork * 0.4);
    torso.rotation.x =
      (0.1 + Math.sin(cycle * 2.7) * 0.035 * strength) * activeWork -
      0.025 * activeAttention -
      restFidget * (style === 1 ? 0.13 : 0.07);
    torso.rotation.y =
      look * 0.055 * restWeight + Math.sin(cycle * 0.9) * 0.035 * activeWork;
    torso.rotation.z = shift * (0.45 + activeWork * 0.55);
    head.rotation.x =
      0.16 * activeWork +
      Math.sin(cycle * 2.8) * 0.055 * activeWork * strength -
      reaction * 0.12 +
      groove * beat * 0.07 * strength;
    head.rotation.y =
      look * (0.24 * restWeight + 0.1 * activeWork) * strength +
      gesture * 0.24 +
      (selected ? Math.sin(cycle * 0.35) * 0.045 : 0) -
      restFidget * 0.16;
    head.rotation.z =
      Math.sin(cycle * 0.91) * 0.035 * restWeight +
      reaction * (reactionKind === "send" ? -0.05 : 0.07) +
      restFidget * 0.1 +
      groove * Math.sin(cycle * 2.4) * 0.055 * strength;
    // A seated toe shuffle hints at music without moving planted feet or
    // triggering keyboard activity. poseLegs resets it when work resumes.
    legs[style % 2].foot.rotation.y = groove * beat * 0.16 * strength;

    for (let i = 0; i < 2; i++) {
      upperArms[i].rotation.order = "XYZ";
      const side = i ? 1 : -1;
      const fidget = i === 0 ? restFidget : 0;
      const typing =
        Math.sin(cycle * 10.8 + i * Math.PI) * 0.24 * strength * activeWork;
      const idleArm = Math.sin(cycle * 1.8 + i * 0.8) * 0.025 * restWeight;
      const raised =
        i === 1
          ? Math.max(
              activeAttention * (0.78 + Math.sin(cycle * 2) * 0.08),
              gesture * 0.66,
            )
          : 0;
      // Solve the two arm links toward the keyboard. Independent elbow
      // oscillation would push fingertips through the wooden desktop.
      const lift = THREE.MathUtils.clamp(activeWork / 0.45, 0, 1);
      const reach = THREE.MathUtils.clamp((activeWork - 0.45) / 0.55, 0, 1);
      const wristY =
        THREE.MathUtils.lerp(-0.55, -0.055, lift) +
        Math.sin(cycle * 10.8 + i * Math.PI) * 0.012 * strength * reach;
      const wristZ =
        (0.48 + Math.sin(cycle * 5.4 + i * Math.PI) * 0.004) * reach;
      const elbowCos = THREE.MathUtils.clamp(
        (wristY * wristY + wristZ * wristZ - 0.26 ** 2 - 0.29 ** 2) /
          (2 * 0.26 * 0.29),
        -1,
        1,
      );
      const workElbow = -Math.acos(elbowCos);
      const workShoulder =
        -Math.atan2(wristZ, -wristY) -
        Math.atan2(
          0.29 * Math.sin(workElbow),
          0.26 + 0.29 * Math.cos(workElbow),
        );
      upperArms[i].rotation.x =
        (typingAtDesk ? workShoulder : -0.08 + idleArm) -
        raised * 1.25 -
        fidget * 2.35;
      upperArms[i].rotation.z =
        -side * (0.08 + 0.1 * activeWork) +
        side * raised * 0.34 +
        fidget * 0.08;
      upperArms[i].rotation.y = side * activeWork * 0.05;
      lowerArms[i].rotation.x =
        (typingAtDesk ? workElbow : -0.12) - raised * 0.34 - fidget * 0.56;
      lowerArms[i].rotation.y = side * raised * 0.17;
      lowerArms[i].rotation.z = side * 0.035 * activeWork + fidget * 0.08;
      hands[i].rotation.x = typing * -0.5 + raised * 0.3;
      hands[i].rotation.z =
        raised * Math.sin(cycle * 4 + i) * 0.13 +
        fidget * Math.sin(cycle * 3.2) * 0.12;
      if (fidget > 0) {
        // Lift vertically behind the desktop before reaching for headphones.
        // A simple shoulder sweep crosses the desk at the start of the fidget.
        const fidgetLift = THREE.MathUtils.clamp(fidget / 0.3, 0, 1);
        const fidgetReach = THREE.MathUtils.clamp((fidget - 0.3) / 0.7, 0, 1);
        const y =
          THREE.MathUtils.lerp(-0.55, -0.055, fidgetLift) + 0.455 * fidgetReach;
        const z = 0.16 * fidgetReach;
        const elbow = -Math.acos(
          THREE.MathUtils.clamp(
            (y * y + z * z - 0.26 ** 2 - 0.29 ** 2) / (2 * 0.26 * 0.29),
            -1,
            1,
          ),
        );
        upperArms[i].rotation.x =
          -Math.atan2(z, -y) -
          Math.atan2(0.29 * Math.sin(elbow), 0.26 + 0.29 * Math.cos(elbow));
        lowerArms[i].rotation.x = elbow;
      }
    }
    if (activeAttention > 0) {
      const lift = THREE.MathUtils.clamp(activeAttention / 0.35, 0, 1);
      const reach = THREE.MathUtils.clamp(
        (activeAttention - 0.35) / 0.65,
        0,
        1,
      );
      aimWrist(
        1,
        THREE.MathUtils.lerp(-0.55, 0.06, lift) +
          reach * (0.12 + Math.sin(cycle * 2) * 0.045),
        reach * 0.38,
      );
    }
    poseMailGesture(t);
  }

  const attentionColor = new THREE.Color(0xffc27d);
  resetPose();
  update();
  return {
    group,
    actor,
    update,
    react,
    clearReaction,
    getMailPoint,
    getLabelPoint,
    throwDelay: 0.84,
    catchDelay: 0.62,
  };
}
