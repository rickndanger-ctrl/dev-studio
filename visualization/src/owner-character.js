import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const paint = (color, roughness = 0.86) =>
  new THREE.MeshStandardMaterial({ color, roughness });
const V = (point) => new THREE.Vector3(...point);
function mesh(parent, name, geometry, material, position = [0, 0, 0]) {
  const object = new THREE.Mesh(geometry, material);
  object.name = name;
  object.position.fromArray(position);
  object.castShadow = object.receiveShadow = true;
  parent.add(object);
  return object;
}
function box(parent, name, size, material, position) {
  return mesh(
    parent,
    name,
    new RoundedBoxGeometry(...size, 2, Math.min(...size) * 0.15),
    material,
    position,
  );
}
function batch(parent) {
  parent.updateMatrixWorld(true);
  const inverse = parent.matrixWorld.clone().invert(),
    groups = new Map(),
    originals = new Set();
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
    originals.add(object.geometry);
  });
  parent.clear();
  for (const geometry of originals) geometry.dispose();
  for (const [material, parts] of groups) {
    const geometry = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    mesh(parent, `${parent.name}-detail`, geometry, material);
  }
}
function clothTexture(size, pixel, name) {
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const color = pixel(x, y, size),
        offset = (y * size + x) * 4;
      for (let c = 0; c < 3; c++)
        bytes[offset + c] = Math.round(THREE.MathUtils.clamp(color[c], 0, 255));
      bytes[offset + 3] = 255;
    }
  const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  texture.name = name;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
function ownTextures(material, textures) {
  const release = () => {
    for (const texture of new Set(textures)) texture.dispose();
    material.removeEventListener("dispose", release);
  };
  material.addEventListener("dispose", release);
}
function outfitTextures() {
  const photo = clothTexture(
    128,
    (x, y) => {
      const major = x % 32 < 2 || y % 32 < 2,
        minor = x % 16 === 7 || y % 16 === 7;
      const color = major
        ? [172, 181, 182]
        : minor
          ? [83, 96, 103]
          : [112, 128, 135];
      const weave = (x + y) % 2 ? 0.95 : 1;
      return color.map((c) => c * weave);
    },
    "owner-blue-gray-plaid",
  );
  const dude = clothTexture(
    128,
    (x, y) => {
      const row = y % 64,
        diamond = Math.abs((x % 32) - 16) + Math.abs((row % 32) - 16);
      const patterned = (row > 5 && row < 28) || (row > 37 && row < 60);
      const dark =
        (patterned && diamond < 10) ||
        row === 2 ||
        row === 31 ||
        row === 34 ||
        row === 63;
      const mid = patterned && diamond >= 10 && diamond < 14;
      const color = dark
        ? [90, 67, 48]
        : mid
          ? [155, 120, 78]
          : [224, 211, 176];
      return color.map((c) => c * ((x + y) % 2 ? 0.96 : 1));
    },
    "owner-dude-cardigan",
  );
  return { photo, dude };
}
function arnoldTexture() {
  const glyphs = {
    A: [14, 17, 17, 31, 17, 17, 17],
    R: [30, 17, 17, 30, 20, 18, 17],
    N: [17, 25, 25, 21, 19, 19, 17],
    O: [14, 17, 17, 17, 17, 17, 14],
    L: [16, 16, 16, 16, 16, 16, 31],
    D: [30, 17, 17, 17, 17, 17, 30],
  };
  return clothTexture(
    64,
    (x, y) => {
      const xx = x - 14,
        yy = Math.floor((y - 22) / 2),
        index = Math.floor(xx / 6),
        column = xx % 6;
      const glyph = glyphs["ARNOLD"[index]];
      return yy >= 0 &&
        yy < 7 &&
        column >= 0 &&
        column < 5 &&
        glyph &&
        glyph[6 - yy] & (1 << (4 - column))
        ? [232, 224, 200]
        : [25, 27, 26];
    },
    "owner-arnold-cap",
  );
}
function flatPolygon(parent, name, points, material, z) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  shape.closePath();
  return mesh(parent, name, new THREE.ShapeGeometry(shape), material, [
    0,
    0,
    z,
  ]);
}
function glassesFrame() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.0935, -0.061);
  shape.lineTo(0.0935, -0.061);
  shape.lineTo(0.0935, 0.061);
  shape.lineTo(-0.0935, 0.061);
  shape.closePath();
  const opening = new THREE.Path();
  opening.moveTo(-0.077, -0.045);
  opening.lineTo(-0.077, 0.045);
  opening.lineTo(0.077, 0.045);
  opening.lineTo(0.077, -0.045);
  opening.closePath();
  shape.holes.push(opening);
  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    steps: 1,
    bevelEnabled: false,
  });
}
function cylinder(parent, name, radius, material) {
  return mesh(
    parent,
    name,
    new THREE.CylinderGeometry(radius * 0.92, radius, 1, 10),
    material,
  );
}
function placeRod(object, a, b) {
  const direction = b.clone().sub(a);
  object.position.copy(a).add(b).multiplyScalar(0.5);
  object.scale.y = direction.length();
  object.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.normalize(),
  );
}
function elbowBetween(shoulder, wrist, side) {
  const direction = wrist.clone().sub(shoulder),
    length = direction.length();
  direction.normalize();
  const across = new THREE.Vector3(side, 0, 0)
    .addScaledVector(direction, -side * direction.x)
    .normalize();
  const along = (0.3 * 0.3 - 0.29 * 0.29 + length * length) / (2 * length);
  return shoulder
    .clone()
    .addScaledVector(direction, along)
    .addScaledVector(across, Math.sqrt(Math.max(0, 0.3 * 0.3 - along * along)));
}

/** Decorative owner, separate from the controller's observed controller session.
 * Place at [0,0,8.25], with no rotation, in the authored chair. The desk's top
 * is Y1.06. Both heel pivots stay on that top at Z9.015; no chair is added.
 */
export function createOwnerCharacter({ appearance = {} } = {}) {
  const group = new THREE.Group();
  group.name = "office-owner";
  const skin = paint(appearance.skinColor ?? 0xc89e7c),
    hair = paint(appearance.hairColor ?? 0x322a25);
  const dark = paint(0x202a29),
    cream = paint(0xf3edda),
    coffee = paint(0x493323),
    shoeMaterial = paint(0x875737);
  const textures = outfitTextures(),
    jacket = paint(0xffffff);
  jacket.map = textures.photo;
  ownTextures(jacket, Object.values(textures));
  const shirt = paint(0xf1eee3),
    trousers = paint(0x2d3744),
    soleMaterial = paint(0x493b2e),
    laceMaterial = paint(0xc4ae88);
  const pelvis = box(
    group,
    "owner-pelvis",
    [0.48, 0.18, 0.38],
    trousers,
    [0, 0.88, 0.02],
  );
  const upper = new THREE.Group();
  upper.name = "owner-reclined-torso";
  upper.position.set(0, 0.91, 0);
  group.add(upper);
  box(upper, "owner-jacket", [0.6, 0.55, 0.34], jacket, [0, 0.26, 0]);
  box(upper, "owner-open-shirt", [0.255, 0.49, 0.02], shirt, [0, 0.29, 0.183]);
  for (const side of [-1, 1])
    flatPolygon(
      upper,
      `owner-lapel-${side}`,
      [
        [side * 0.12, 0.55],
        [side * 0.28, 0.47],
        [side * 0.19, 0.33],
        [side * 0.21, 0.24],
        [side * 0.04, 0.05],
      ],
      jacket,
      0.197,
    );
  const collar = new THREE.Group();
  collar.name = "owner-open-collar";
  upper.add(collar);
  for (const side of [-1, 1])
    flatPolygon(
      collar,
      "collar-point",
      [
        [side * 0.02, 0.55],
        [side * 0.11, 0.56],
        [side * 0.14, 0.43],
        [side * 0.04, 0.49],
      ],
      shirt,
      0.206,
    );
  batch(collar);
  const pocket = new THREE.Group();
  pocket.name = "owner-pocket-square";
  upper.add(pocket);
  box(
    pocket,
    "pocket-edge",
    [0.13, 0.035, 0.025],
    jacket,
    [-0.185, 0.34, 0.186],
  );
  flatPolygon(
    pocket,
    "folded-pocket-square",
    [
      [-0.24, 0.36],
      [-0.22, 0.405],
      [-0.18, 0.382],
      [-0.14, 0.404],
      [-0.13, 0.36],
    ],
    cream,
    0.202,
  );
  mesh(
    upper,
    "owner-neck",
    new THREE.CylinderGeometry(0.105, 0.115, 0.14, 10),
    skin,
    [0, 0.585, 0],
  );

  const head = new THREE.Group();
  head.name = "owner-head";
  head.position.set(0, 0.79, 0.005);
  upper.add(head);
  mesh(head, "owner-face", new THREE.SphereGeometry(1, 16, 12), skin).scale.set(
    0.24,
    0.275,
    0.23,
  );
  const faceDetails = new THREE.Group();
  faceDetails.name = "owner-face-details";
  head.add(faceDetails);
  for (const side of [-1, 1]) {
    mesh(
      faceDetails,
      "owner-ear",
      new THREE.SphereGeometry(0.055, 8, 6),
      skin,
      [side * 0.23, -0.015, 0],
    );
    mesh(
      faceDetails,
      "owner-eye",
      new THREE.SphereGeometry(0.021, 8, 6),
      dark,
      [side * 0.09, 0.045, 0.217],
    );
    mesh(faceDetails, "sunglasses-frame", glassesFrame(), dark, [
      side * 0.102,
      0.06,
      0.226,
    ]);
    box(faceDetails, "glasses-temple", [0.02, 0.026, 0.15], dark, [
      side * 0.193,
      0.07,
      0.155,
    ]);
  }
  box(
    faceDetails,
    "glasses-bridge",
    [0.035, 0.023, 0.025],
    dark,
    [0, 0.064, 0.247],
  );
  mesh(
    faceDetails,
    "owner-nose",
    new THREE.SphereGeometry(0.052, 8, 6),
    skin,
    [0, -0.025, 0.247],
  );
  const beard = mesh(
    faceDetails,
    "owner-trimmed-beard",
    new THREE.SphereGeometry(
      0.247,
      14,
      10,
      0,
      Math.PI * 2,
      Math.PI * 0.43,
      Math.PI * 0.57,
    ),
    hair,
    [0, -0.01, 0.012],
  );
  beard.scale.y = 0.88;
  box(
    faceDetails,
    "owner-mustache",
    [0.135, 0.033, 0.025],
    hair,
    [0, -0.072, 0.245],
  );
  box(
    faceDetails,
    "owner-smile",
    [0.106, 0.022, 0.018],
    cream,
    [0, -0.108, 0.244],
  );
  batch(faceDetails);
  const lensMaterial = new THREE.MeshStandardMaterial({
    color: 0x111d23,
    roughness: 0.2,
    transparent: true,
    opacity: 0.97,
  });
  for (const side of [-1, 1])
    box(
      head,
      `owner-glasses-lens-${side}`,
      [0.15, 0.085, 0.014],
      lensMaterial,
      [side * 0.102, 0.06, 0.247],
    );
  const shortHair = new THREE.Group();
  shortHair.name = "owner-short-hair";
  head.add(shortHair);
  const scalp = mesh(
    shortHair,
    "short-hair",
    new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
    hair,
    [0, 0.105, -0.04],
  );
  scalp.scale.set(0.242, 0.18, 0.21);
  const quiff = mesh(
    shortHair,
    "short-quiff",
    new THREE.IcosahedronGeometry(0.14, 1),
    hair,
    [-0.045, 0.24, 0.065],
  );
  quiff.scale.set(1.35, 0.45, 0.7);
  batch(shortHair);
  const cap = new THREE.Group();
  cap.name = "owner-arnold-cap";
  head.add(cap);
  const crown = mesh(
    cap,
    "black-cap",
    new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    dark,
    [0, 0.21, -0.03],
  );
  crown.scale.set(0.265, 0.16, 0.245);
  box(
    cap,
    "cap-bill",
    [0.37, 0.034, 0.24],
    dark,
    [0, 0.212, 0.205],
  ).rotation.x = -0.04;
  const capInk = paint(0xffffff);
  capInk.map = arnoldTexture();
  ownTextures(capInk, [capInk.map]);
  mesh(
    cap,
    "arnold-lettering",
    new THREE.PlaneGeometry(0.275, 0.15),
    capInk,
    [0, 0.278, 0.216],
  );

  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = V([side * 0.31, 0.49, 0]);
    arms.push({
      side,
      shoulder,
      upper: cylinder(upper, `owner-upper-arm-${side}`, 0.099, jacket),
      forearm: cylinder(upper, `owner-forearm-${side}`, 0.079, jacket),
      cuff: cylinder(upper, `owner-cuff-${side}`, 0.073, shirt),
      hand: mesh(
        upper,
        `owner-hand-${side}`,
        new THREE.SphereGeometry(0.061, 10, 8),
        skin,
      ),
    });
  }
  const mug = new THREE.Group();
  mug.name = "owner-coffee";
  upper.add(mug);
  mesh(
    mug,
    "coffee-cup",
    new THREE.CylinderGeometry(0.084, 0.073, 0.18, 14, 1, true),
    cream,
  );
  const rim = mesh(
    mug,
    "coffee-rim",
    new THREE.TorusGeometry(0.082, 0.009, 5, 16),
    cream,
    [0, 0.09, 0],
  );
  rim.rotation.x = Math.PI / 2;
  const drink = mesh(
    mug,
    "coffee-surface",
    new THREE.CircleGeometry(0.074, 16),
    coffee,
    [0, 0.076, 0],
  );
  drink.rotation.x = -Math.PI / 2;
  mesh(
    mug,
    "coffee-handle",
    new THREE.TorusGeometry(0.055, 0.014, 5, 14),
    cream,
    [0.095, 0.012, 0],
  );

  const feet = [];
  for (const [side, x, kneeX] of [
    [-1, -1, -0.6],
    [1, 0.58, 0.4],
  ]) {
    const hip = V([side * 0.18, 0.91, 0.1]),
      knee = V([kneeX, 1.27, 0.45]);
    const thigh = cylinder(group, `owner-thigh-${side}`, 0.112, trousers);
    placeRod(thigh, hip, knee);
    const shin = cylinder(group, `owner-shin-${side}`, 0.092, trousers);
    const foot = new THREE.Group();
    foot.name = `owner-foot-${side}`;
    foot.position.set(x, 1.061, 0.765);
    group.add(foot);
    const sole = box(
      foot,
      "shoe-sole",
      [0.26, 0.03, 0.31],
      soleMaterial,
      [0, 0.015, 0.155],
    );
    const shoe = box(
      foot,
      "leather-shoe",
      [0.25, 0.16, 0.31],
      shoeMaterial,
      [0, 0.11, 0.155],
    );
    mesh(
      foot,
      "owner-sock",
      new THREE.CylinderGeometry(0.067, 0.063, 0.09, 10),
      trousers,
      [0, 0.145, 0.065],
    );
    const laces = new THREE.Group();
    laces.name = "owner-shoelaces";
    foot.add(laces);
    for (let row = 0; row < 3; row++)
      box(laces, "lace", [0.14, 0.009, 0.013], laceMaterial, [
        0,
        0,
        0.085 + row * 0.035,
      ]);
    batch(laces);
    feet.push({ side, foot, shoe, sole, laces, shin, knee });
  }

  let outfit = "photo";
  function setOutfit(next) {
    if (!["photo", "dude"].includes(next)) return false;
    outfit = next;
    const casual = next === "dude";
    jacket.map = textures[next];
    jacket.needsUpdate = true;
    shirt.color.set(casual ? 0x242825 : 0xf1eee3);
    trousers.color.set(casual ? 0x506a80 : 0x2d3744);
    shoeMaterial.color.set(casual ? 0xba9567 : 0x875737);
    soleMaterial.color.set(casual ? 0x66533d : 0x493b2e);
    laceMaterial.color.set(casual ? 0xc9b28b : 0xb39873);
    lensMaterial.opacity = casual ? 0.28 : 0.97;
    lensMaterial.color.set(casual ? 0x9fb7b2 : 0x111d23);
    pocket.visible = !casual;
    cap.visible = casual;
    shortHair.visible = !casual;
    for (const { shoe, sole, laces } of feet) {
      shoe.scale.set(casual ? 1.12 : 1, casual ? 0.65 : 1, 1);
      shoe.position.y = casual ? 0.068 : 0.11;
      sole.scale.set(casual ? 1.12 : 1, casual ? 0.5 : 1, 1);
      sole.position.y = casual ? 0.0075 : 0.015;
      laces.position.y = casual ? 0.122 : 0.194;
      laces.scale.x = casual ? 1.12 : 1;
    }
    return true;
  }
  setOutfit(appearance.outfit === "dude" ? "dude" : "photo");

  let clock = 0,
    previousTime;
  function pose(intensity) {
    const energy = Number.isFinite(intensity)
      ? THREE.MathUtils.clamp(intensity, 0.5, 1.6)
      : 1;
    const cycle = clock % 22,
      sip =
        cycle > 14 && cycle < 19
          ? Math.sin(((cycle - 14) / 5) * Math.PI) ** 2
          : 0;
    upper.rotation.x = -0.16 + Math.sin(clock * 0.8) * 0.008 * energy;
    head.rotation.set(
      0.015 + Math.sin(clock * 0.7) * 0.018 + sip * 0.055,
      Math.sin(clock * 0.4) * 0.45 * (1 - sip) + sip * 0.08,
      Math.sin(clock * 0.55) * 0.015,
    );
    head.position.y = 0.79 + Math.sin(clock * 0.8) * 0.002;
    for (const arm of arms) {
      const wrist =
        arm.side > 0
          ? V([0.45, 0.32, 0.32]).lerp(V([0.17, 0.64, 0.3]), sip)
          : V([-0.32, 0.2, 0.27]);
      const elbow = elbowBetween(arm.shoulder, wrist, arm.side);
      placeRod(arm.upper, arm.shoulder, elbow);
      const direction = wrist.clone().sub(elbow).normalize();
      placeRod(
        arm.forearm,
        elbow,
        wrist.clone().addScaledVector(direction, -0.05),
      );
      placeRod(
        arm.cuff,
        wrist.clone().addScaledVector(direction, -0.075),
        wrist.clone().addScaledVector(direction, -0.025),
      );
      arm.hand.position.copy(wrist);
      if (arm.side > 0) {
        mug.position.copy(wrist).add(V([-0.14, -0.025, 0]));
        mug.rotation.x = -sip * 0.45;
      }
    }
    for (const { side, foot, shin, knee } of feet) {
      foot.rotation.x =
        -(0.5 + 0.5 * Math.sin(clock * 1.7 + side)) * 0.035 * energy;
      const ankle = V([0, 0.15, 0.065])
        .applyEuler(foot.rotation)
        .add(foot.position);
      placeRod(shin, knee, ankle);
    }
  }
  function update({
    time,
    delta,
    motion = true,
    intensity = 1,
    outfit: nextOutfit,
  } = {}) {
    if (nextOutfit !== undefined && nextOutfit !== outfit)
      setOutfit(nextOutfit);
    const elapsed = Number.isFinite(delta)
      ? delta
      : Number.isFinite(time) && Number.isFinite(previousTime)
        ? time - previousTime
        : 0;
    if (Number.isFinite(time)) previousTime = time;
    if (!motion) return;
    clock += THREE.MathUtils.clamp(elapsed, 0, 0.1);
    pose(intensity);
  }
  pose(1);
  function getLabelPoint(target = new THREE.Vector3()) {
    return target
      .set(0, outfit === "dude" ? 0.48 : 0.41, 0)
      .applyEuler(head.rotation)
      .add(head.position)
      .applyEuler(upper.rotation)
      .add(upper.position);
  }
  return {
    group,
    update,
    setOutfit,
    getOutfit: () => outfit,
    getLabelPoint,
    placement: [0, 0, 8.25],
    footprint: { minX: -1.17, maxX: 0.76, minZ: -0.58, maxZ: 1.1 },
    contacts: {
      seatY: 0.79,
      deskTopY: 1.06,
      heelZ: 9.015,
      shoeCentersX: [-1, 0.58],
    },
  };
}
