import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const TAU = Math.PI * 2;
const paint = (color, roughness = 0.85) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
const rounded = (width, height, depth, radius = 0.04) =>
  new RoundedBoxGeometry(
    width,
    height,
    depth,
    2,
    Math.min(radius, width / 4, height / 4, depth / 4),
  );

function mesh(parent, name, geometry, material, position = [0, 0, 0]) {
  const object = new THREE.Mesh(geometry, material);
  object.name = name;
  object.position.fromArray(position);
  object.castShadow = true;
  object.receiveShadow = true;
  parent.add(object);
  return object;
}

function box(parent, name, size, material, position) {
  return mesh(parent, name, rounded(...size), material, position);
}

function limb(parent, name, from, to, radius, material) {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const direction = end.clone().sub(start);
  const object = mesh(
    parent,
    name,
    new THREE.CylinderGeometry(radius, radius, direction.length(), 8),
    material,
  );
  object.position.copy(start.add(end).multiplyScalar(0.5));
  object.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.normalize(),
  );
  return object;
}

// Furniture details share material batches, including releasing the originals.
// The caller disposes the final group using the same rules as other characters.
function batch(parent) {
  const groups = new Map();
  const original = new Set();
  parent.updateMatrixWorld(true);
  const inverse = parent.matrixWorld.clone().invert();
  parent.traverse((object) => {
    if (!object.isMesh) return;
    const transformed = object.geometry
      .clone()
      .applyMatrix4(inverse.clone().multiply(object.matrixWorld));
    const geometry = transformed.index
      ? transformed.toNonIndexed()
      : transformed;
    if (geometry !== transformed) transformed.dispose();
    const parts = groups.get(object.material) || [];
    parts.push(geometry);
    groups.set(object.material, parts);
    original.add(object.geometry);
  });
  parent.clear();
  for (const geometry of original) geometry.dispose();
  let index = 0;
  for (const [material, parts] of groups) {
    const geometry = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    mesh(parent, `${parent.name}-${index++}`, geometry, material);
  }
}

function seedFor(value) {
  let hash = 2166136261;
  for (const letter of String(value))
    hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** A local-model resident. Sleeping is the resting pose; `working` must come
 * from observed inference activity, never simply from a loaded model. This
 * module does not infer runtime state, use network, create timers or lights.
 * The caller owns time and disposal. Delta advances a private animation clock;
 * time differences are the fallback. motion:false holds the last exact pose,
 * including its material opacity, and resuming never catches up missed time.
 */
export function createResidentCharacter({
  seed = "local-resident",
  accent,
  floorSide = 1,
} = {}) {
  const side = floorSide < 0 ? -1 : 1;
  const hash = seedFor(seed);
  const phase = (hash / 4294967296) * TAU;
  const group = new THREE.Group();
  group.name = "local-resident";
  const skin = paint(hash % 2 ? 0xc58d63 : 0xe8b78f);
  const hair = paint(hash % 2 ? 0x4c3427 : 0x7b4630);
  const steel = paint(0x626e62, 0.55);
  const cream = paint(0xf2e5c5);
  const mattress = paint(0xc7c3a4);
  const blanketColor = accent ?? (hash % 2 ? 0x8c9c72 : 0xa29abb);
  const blanketMaterial = paint(blanketColor);
  const patch = paint(hash % 2 ? 0xc4c89d : 0xd3bbbc);
  const stitch = paint(0xeee1bd);
  const dark = paint(0x343c34);
  const shoeColor = paint(hash % 2 ? 0xc08351 : 0x798e85);
  const hardware = new THREE.Group();
  hardware.name = "resident-cot";
  group.add(hardware);

  box(hardware, "cot-mattress", [1.1, 0.15, 2.28], mattress, [0, 0.43, 0]);
  for (const side of [-1, 1]) {
    box(hardware, "cot-side", [0.075, 0.09, 2.43], steel, [
      side * 0.59,
      0.36,
      0,
    ]);
    box(hardware, "cot-end", [1.25, 0.09, 0.075], steel, [
      0,
      0.36,
      side * 1.18,
    ]);
    for (const end of [-1, 1])
      box(hardware, "cot-leg", [0.075, 0.36, 0.075], steel, [
        side * 0.56,
        0.18,
        end * 0.95,
      ]);
  }
  box(hardware, "resident-pillow", [0.9, 0.19, 0.46], cream, [0, 0.58, -0.83]);
  for (const side of [-1, 1]) {
    box(hardware, "forgotten-sneaker", [0.22, 0.16, 0.41], shoeColor, [
      side * 0.24,
      0.08,
      0.88,
    ]);
    box(hardware, "sneaker-sole", [0.23, 0.04, 0.42], cream, [
      side * 0.24,
      0.025,
      0.88,
    ]);
    for (let lace = 0; lace < 3; lace++)
      box(hardware, "loose-lace", [0.15, 0.018, 0.018], cream, [
        side * 0.24,
        0.163,
        0.78 + lace * 0.055,
      ]);
  }
  // The paperback lives under the bed; no extra obstacle outside the cot.
  box(
    hardware,
    "bedside-paperback",
    [0.32, 0.065, 0.41],
    shoeColor,
    [-0.24, 0.06, -0.1],
  );
  box(
    hardware,
    "paperback-pages",
    [0.29, 0.04, 0.38],
    cream,
    [-0.24, 0.06, -0.1],
  );
  batch(hardware);

  const blanket = new THREE.Group();
  blanket.name = "resident-blanket";
  blanket.position.set(0, 0.55, 0.24);
  group.add(blanket);
  box(blanket, "sleeping-bag", [1.02, 0.3, 1.66], blanketMaterial, [0, 0, 0]);
  box(blanket, "blanket-fold", [1.04, 0.09, 0.21], patch, [0, 0.13, -0.65]);
  for (const [x, z, width] of [
    [-0.26, -0.2, 0.32],
    [0.25, 0.19, 0.35],
    [-0.22, 0.5, 0.4],
  ])
    box(blanket, "blanket-patch", [width, 0.012, 0.3], patch, [x, 0.157, z]);
  for (const z of [-0.38, 0.04, 0.42])
    box(blanket, "blanket-stitch", [0.87, 0.014, 0.016], stitch, [0, 0.166, z]);
  batch(blanket);

  const head = new THREE.Group();
  head.name = "resident-head";
  head.position.set(0, 0.73, -0.8);
  // Same +Z face convention as the developers, laid face-up on the pillow.
  head.rotation.x = -Math.PI / 2;
  group.add(head);
  mesh(
    head,
    "sleeping-face",
    new THREE.SphereGeometry(0.24, 14, 10),
    skin,
  ).scale.set(0.95, 1, 0.95);
  const details = new THREE.Group();
  details.name = "resident-face-details";
  head.add(details);
  for (const side of [-1, 1]) {
    mesh(details, "sleeping-ear", new THREE.SphereGeometry(0.065, 8, 6), skin, [
      side * 0.22,
      -0.015,
      0,
    ]);
    const eyelid = mesh(
      details,
      "closed-eye",
      new THREE.TorusGeometry(0.04, 0.009, 4, 10, Math.PI),
      dark,
      [side * 0.084, 0.035, 0.216],
    );
    eyelid.rotation.z = Math.PI;
  }
  for (const [x, y, z, size] of [
    [-0.15, 0.17, -0.04, 0.13],
    [0, 0.22, -0.06, 0.14],
    [0.15, 0.17, -0.04, 0.13],
    [0, 0.1, -0.17, 0.17],
  ])
    mesh(details, "bed-hair", new THREE.IcosahedronGeometry(size, 1), hair, [
      x,
      y,
      z,
    ]);
  batch(details);
  const nose = mesh(
    head,
    "sleeping-nose",
    new THREE.SphereGeometry(0.046, 8, 6),
    skin,
    [0, -0.012, 0.238],
  );
  const mouth = mesh(
    head,
    "sleepy-mouth",
    new THREE.TorusGeometry(0.025, 0.009, 4, 10),
    dark,
    [0, -0.087, 0.211],
  );
  mouth.scale.set(0.75, 1, 1);

  const foot = mesh(
    group,
    "sleepy-sock",
    rounded(0.22, 0.15, 0.34),
    cream,
    [0.28, 0.55, 1.02],
  );
  const sockStripe = box(
    foot,
    "sock-stripe",
    [0.225, 0.025, 0.07],
    patch,
    [0, 0.06, -0.065],
  );
  sockStripe.castShadow = false;

  const snores = [];
  for (let index = 0; index < 2; index++) {
    const zed = new THREE.Group();
    zed.name = `resident-snooze-${index}`;
    const ink = new THREE.MeshStandardMaterial({
      color: 0xe9e0c4,
      transparent: true,
      opacity: 0,
      roughness: 1,
      depthWrite: false,
    });
    box(zed, "z-top", [0.15, 0.025, 0.025], ink, [0, 0.07, 0]);
    box(zed, "z-bottom", [0.15, 0.025, 0.025], ink, [0, -0.07, 0]);
    const slash = box(zed, "z-slash", [0.025, 0.18, 0.025], ink, [0, 0, 0]);
    slash.rotation.z = -0.68;
    batch(zed);
    group.add(zed);
    snores.push({ group: zed, material: ink });
  }

  const workPose = new THREE.Group();
  workPose.name = "resident-floor-work";
  workPose.position.set(side * 1.15, 0, 0.25);
  workPose.visible = false;
  group.add(workPose);
  const floorBody = new THREE.Group();
  floorBody.name = "resident-crosslegged-body";
  workPose.add(floorBody);
  box(
    floorBody,
    "resident-sweatshirt",
    [0.46, 0.4, 0.28],
    blanketMaterial,
    [0, 0.43, 0],
  );
  box(floorBody, "resident-hips", [0.44, 0.18, 0.34], dark, [0, 0.16, 0.035]);
  for (const armSide of [-1, 1]) {
    limb(
      floorBody,
      "crossed-pajama-leg",
      [armSide * 0.11, 0.16, 0.01],
      [-armSide * 0.3, 0.1, 0.3],
      0.09,
      dark,
    );
    box(floorBody, "floor-sock", [0.17, 0.13, 0.24], cream, [
      armSide * 0.29,
      0.08,
      0.28,
    ]);
    limb(
      floorBody,
      "sweatshirt-arm",
      [armSide * 0.21, 0.5, 0.03],
      [armSide * 0.27, 0.28, 0.19],
      0.07,
      blanketMaterial,
    );
  }
  batch(floorBody);

  const floorHead = new THREE.Group();
  floorHead.name = "resident-working-head";
  floorHead.position.set(0, 0.83, 0);
  floorHead.rotation.x = 0.28;
  workPose.add(floorHead);
  const sleepingFace = head.getObjectByName("sleeping-face");
  const awakeFace = mesh(
    floorHead,
    "resident-awake-face",
    sleepingFace.geometry,
    skin,
  );
  awakeFace.scale.copy(sleepingFace.scale);
  // Hair and ears share geometry across the two mutually exclusive poses.
  for (const detail of details.children) {
    if (detail.material === hair || detail.material === skin)
      mesh(
        floorHead,
        "resident-awake-detail",
        detail.geometry,
        detail.material,
      );
  }
  mesh(
    floorHead,
    "resident-awake-nose",
    nose.geometry,
    skin,
    [0, -0.012, 0.238],
  );
  const expression = new THREE.Group();
  expression.name = "resident-awake-expression";
  floorHead.add(expression);
  for (const eyeSide of [-1, 1])
    mesh(expression, "awake-eye", new THREE.SphereGeometry(0.019, 6, 4), dark, [
      eyeSide * 0.084,
      0.035,
      0.216,
    ]);
  box(
    expression,
    "concentrating-mouth",
    [0.048, 0.012, 0.013],
    dark,
    [0, -0.087, 0.211],
  );
  batch(expression);

  const laptop = new THREE.Group();
  laptop.name = "resident-floor-laptop";
  workPose.add(laptop);
  box(
    laptop,
    "laptop-keyboard-deck",
    [0.65, 0.035, 0.38],
    steel,
    [0, 0.19, 0.52],
  );
  const display = new THREE.Group();
  display.position.set(0, 0.205, 0.7);
  display.rotation.x = 0.12;
  laptop.add(display);
  box(display, "laptop-lid", [0.65, 0.39, 0.032], steel, [0, 0.195, 0]);
  box(display, "laptop-screen", [0.57, 0.31, 0.015], dark, [0, 0.205, -0.02]);
  const screenInk = new THREE.MeshStandardMaterial({
    color: 0xd8f1b0,
    emissive: 0x8da86d,
    emissiveIntensity: 0.45,
    roughness: 0.8,
  });
  for (const [line, width] of [
    [0, 0.3],
    [1, 0.4],
    [2, 0.24],
    [3, 0.35],
  ])
    box(display, "laptop-code", [width, 0.012, 0.008], screenInk, [
      -0.22 + width / 2,
      0.3 - line * 0.047,
      -0.031,
    ]);
  for (let row = 0; row < 3; row++)
    box(laptop, "keyboard-row", [0.48, 0.009, 0.023], dark, [
      0,
      0.213,
      0.44 + row * 0.06,
    ]);
  batch(laptop);

  const typingArms = [];
  for (const armSide of [-1, 1]) {
    const arm = new THREE.Group();
    arm.name = `resident-typing-arm-${armSide}`;
    arm.position.set(armSide * 0.27, 0.28, 0.19);
    workPose.add(arm);
    limb(
      arm,
      "typing-forearm",
      [0, 0, 0],
      [-armSide * 0.12, -0.06, 0.28],
      0.052,
      skin,
    );
    box(arm, "typing-hand", [0.13, 0.06, 0.13], skin, [
      -armSide * 0.12,
      -0.06,
      0.28,
    ]);
    batch(arm);
    typingArms.push(arm);
  }

  let clock = 0;
  let previousTime;
  let isWorking = false;
  function update({
    time,
    delta,
    motion = true,
    intensity = 1,
    working = false,
  } = {}) {
    const elapsed = Number.isFinite(delta)
      ? delta
      : Number.isFinite(time) && Number.isFinite(previousTime)
        ? time - previousTime
        : 0;
    if (Number.isFinite(time)) previousTime = time;
    const nextWorking = working === true;
    if (nextWorking !== isWorking) {
      isWorking = nextWorking;
      workPose.visible = isWorking;
      head.visible = !isWorking;
      foot.visible = !isWorking;
      for (const snore of snores) snore.group.visible = !isWorking;
      // Activity changes remain visible when movement is disabled. The empty
      // sleeping bag stays folded on the cot while its owner uses the floor.
      blanket.scale.y = isWorking ? 0.32 : 1;
      blanket.position.y = isWorking ? 0.51 : 0.55;
    }
    if (!motion) return;
    clock += THREE.MathUtils.clamp(elapsed, 0, 0.1);
    const energy = Number.isFinite(intensity)
      ? THREE.MathUtils.clamp(intensity, 0.5, 1.6)
      : 1;
    if (isWorking) {
      floorHead.rotation.x = 0.28 + Math.sin(clock * 1.7 + phase) * 0.025;
      floorHead.rotation.y = Math.sin(clock * 0.7 + phase) * 0.035;
      typingArms.forEach((arm, index) => {
        arm.rotation.x =
          Math.sin(clock * 8.5 + phase + index * Math.PI) * 0.045 * energy;
      });
      return;
    }
    const breath = Math.sin(clock * 1.25 + phase);
    blanket.scale.y = 1 + breath * 0.028 * energy;
    blanket.position.y = 0.55 + breath * 0.009 * energy;
    head.rotation.z = Math.sin(clock * 0.38 + phase) * 0.028;
    mouth.scale.y = 0.9 + breath * 0.16;
    const itch = (((clock + phase * 3) % 17) + 17) % 17;
    const twitch = itch > 15 ? Math.sin((itch - 15) * Math.PI) ** 2 : 0;
    nose.position.x = Math.sin(clock * 13) * twitch * 0.012;
    foot.rotation.x = Math.sin(clock * 4 + phase) * twitch * 0.1;
    for (const [index, snore] of snores.entries()) {
      const progress = (((clock / 5 + index / 2 + phase / TAU) % 1) + 1) % 1;
      snore.group.position.set(
        0.24 + progress * 0.12,
        1.01 + progress * 0.45,
        -0.83,
      );
      snore.group.rotation.y = 0.4;
      snore.group.scale.setScalar(0.68 + progress * 0.42);
      snore.material.opacity = Math.sin(progress * Math.PI) * 0.55;
    }
  }
  update();
  return {
    group,
    update,
    footprint: {
      halfWidth: 1.65,
      halfDepth: 1.28,
      minX: side > 0 ? -0.7 : -1.65,
      maxX: side > 0 ? 1.65 : 0.7,
      minZ: -1.28,
      maxZ: 1.28,
    },
    labelHeight: 1.65,
    labelOffsets: {
      sleeping: [0, 1.65, 0],
      working: [side * 1.15, 1.65, 0.25],
    },
  };
}
