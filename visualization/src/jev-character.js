import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createPaperPlane } from "./paper-plane.js";

const TAU = Math.PI * 2;
const paint = (color) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.84 });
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
    new RoundedBoxGeometry(...size, 1, Math.min(...size) * 0.18),
    material,
    position,
  );
}
function rod(parent, name, from, to, radius, material) {
  const a = new THREE.Vector3(...from),
    b = new THREE.Vector3(...to),
    d = b.clone().sub(a);
  const object = mesh(
    parent,
    name,
    new THREE.CylinderGeometry(radius, radius, d.length(), 8),
    material,
  );
  object.position.copy(a).add(b).multiplyScalar(0.5);
  object.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    d.normalize(),
  );
  return object;
}
function seedOf(seed) {
  let hash = 2166136261;
  for (const ch of String(seed))
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function clothTexture(size, pixel, name) {
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const color = pixel(x, y, size);
      const offset = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++)
        pixels[offset + channel] = Math.round(
          THREE.MathUtils.clamp(color[channel], 0, 255),
        );
      pixels[offset + 3] = 255;
    }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.name = name;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function texturedCloth(texture) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture,
    roughness: 0.92,
  });
  // main.disposeObject deduplicates material disposal; each cloth owns its map.
  // Material.dispose alone does not release textures, so make ownership explicit.
  const disposeTexture = () => {
    texture.dispose();
    material.removeEventListener("dispose", disposeTexture);
  };
  material.addEventListener("dispose", disposeTexture);
  return material;
}

function cloudSmoke() {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  const lobes = [
    [-0.19, -0.04, 0.28],
    [-0.04, 0.17, 0.29],
    [0.2, 0.04, 0.26],
    [0.05, -0.16, 0.3],
  ];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size - 0.5;
      const v = (y + 0.5) / size - 0.5;
      let clear = 1;
      for (const [cx, cy, radius] of lobes) {
        const edge = THREE.MathUtils.smoothstep(
          Math.hypot(u - cx, v - cy) / radius,
          0.15,
          1,
        );
        clear *= 1 - (1 - edge) * 0.82;
      }
      const offset = (y * size + x) * 4;
      pixels.set([222, 226, 218, Math.round((1 - clear) * 255)], offset);
    }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.name = "jev-cloud-smoke";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const group = new THREE.Group();
  group.name = "jev-smoke";
  const tip = new THREE.Group(),
    breath = new THREE.Group();
  tip.name = "jev-tip-smoke";
  breath.name = "jev-exhale-smoke";
  group.add(tip, breath);
  const puffs = [];
  let owners = 7;
  let geometry;
  for (let i = 0; i < 7; i++) {
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    // Each puff owns its material; release their shared map after the last one.
    const releaseTexture = () => {
      if (--owners === 0) texture.dispose();
      material.removeEventListener("dispose", releaseTexture);
    };
    material.addEventListener("dispose", releaseTexture);
    const puff = new THREE.Sprite(material);
    puff.name = `jev-smoke-puff-${i}`;
    // Sprite's default geometry is global. Keep this character's disposal local.
    geometry ||= puff.geometry.clone();
    puff.geometry = geometry;
    (i < 2 ? tip : breath).add(puff);
    puffs.push(puff);
  }
  function update(time, exhaleAge = -1) {
    for (let i = 0; i < puffs.length; i++) {
      const puff = puffs[i];
      const isBreath = i >= 2;
      const age = exhaleAge - (i - 2) * 0.27;
      const life = isBreath
        ? THREE.MathUtils.clamp(age / 2.4, 0, 1)
        : (time / 2.8 + i / 2) % 1;
      puff.visible = !isBreath || (exhaleAge >= 0 && age >= 0 && age < 2.4);
      puff.position.set(
        Math.sin(time * 0.65 + i * 1.7) * (isBreath ? 0.16 : 0.045) * life,
        0.015 + life * (isBreath ? 0.48 : 0.3),
        isBreath ? 0.03 + life * 1.25 : -life * 0.04,
      );
      const spread = isBreath ? 0.16 + life * 0.88 : 0.09 + life * 0.14;
      puff.scale.set(spread, spread * 0.82, 1);
      puff.material.opacity =
        Math.pow(Math.sin(life * Math.PI), 0.8) * (isBreath ? 0.46 : 0.2);
      puff.material.rotation = Math.sin(time * 0.25 + i) * 0.28;
    }
  }
  update(0);
  return { group, tip, breath, update };
}

function foldingPaper() {
  const group = new THREE.Group();
  group.name = "jev-folding-sheet";
  const material = new THREE.MeshStandardMaterial({
    color: 0xfff3dc,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  function panel(parent, name, points, triangles) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        triangles.flatMap((i) => points[i]),
        3,
      ),
    );
    geometry.computeVertexNormals();
    return mesh(parent, name, geometry, material);
  }
  panel(
    group,
    "jev-paper-spine",
    [
      [-0.018, 0, -0.22],
      [0.018, 0, -0.22],
      [0.018, 0, 0.22],
      [-0.018, 0, 0.22],
    ],
    [0, 1, 2, 0, 2, 3],
  );
  const wings = [],
    corners = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Group();
    wing.name = `jev-paper-wing-${side}`;
    wing.position.x = side * 0.018;
    group.add(wing);
    panel(
      wing,
      `jev-paper-panel-${side}`,
      [
        [0, 0, 0.22],
        [side * 0.16, 0, 0.06],
        [side * 0.16, 0, -0.22],
        [0, 0, -0.22],
      ],
      [0, 1, 2, 0, 2, 3],
    );
    const corner = new THREE.Group();
    corner.name = `jev-paper-corner-${side}`;
    corner.position.z = 0.22;
    wing.add(corner);
    panel(
      corner,
      `jev-paper-flap-${side}`,
      [
        [0, 0, 0],
        [side * 0.16, 0, 0],
        [side * 0.16, 0, -0.16],
      ],
      [0, 1, 2],
    );
    corners.push({
      corner,
      side,
      axis: new THREE.Vector3(side, 0, -1).normalize(),
    });
    wings.push({ wing, side });
  }
  function update(age) {
    for (const { corner, side, axis } of corners) {
      const start = side < 0 ? 0.4 : 1.3;
      const amount = THREE.MathUtils.smoothstep(age, start, start + 0.85);
      corner.quaternion.setFromAxisAngle(axis, -side * Math.PI * amount);
      corner.position.y = amount * 0.002; // Separate the folded paper layers.
    }
    for (const { wing, side } of wings) {
      const crease = THREE.MathUtils.smoothstep(age, 2.3, 3.2);
      const reopen = THREE.MathUtils.smoothstep(age, 3.5, 4.2);
      wing.rotation.z = side * (crease * 1.25 - reopen * 1.03);
    }
  }
  return { group, update, wings };
}

function aimHand({ side, shoulder, elbow, hand }, target) {
  const direction = target.clone().sub(shoulder.position);
  const reach = THREE.MathUtils.clamp(direction.length(), 0.02, 0.5299);
  direction.normalize();
  const along = (0.26 ** 2 - 0.27 ** 2 + reach ** 2) / (2 * reach);
  const bend = new THREE.Vector3(side, -0.1, -0.3);
  bend.addScaledVector(direction, -bend.dot(direction)).normalize();
  const elbowDirection = direction
    .clone()
    .multiplyScalar(along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, 0.26 ** 2 - along ** 2)));
  const forearm = direction
    .multiplyScalar(reach)
    .sub(elbowDirection)
    .normalize();
  shoulder.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, -1, 0),
    elbowDirection.normalize(),
  );
  elbow.quaternion
    .setFromUnitVectors(new THREE.Vector3(0, -1, 0), forearm)
    .premultiply(shoulder.quaternion.clone().invert());
  hand.rotation.set(0, 0, 0);
}

function tieDye(hash) {
  const palette = [
    [239, 85, 72],
    [255, 209, 87],
    [81, 174, 100],
    [71, 179, 198],
    [131, 90, 184],
    [237, 128, 164],
  ];
  const phase = (hash / 4294967296) * TAU;
  return clothTexture(
    128,
    (x, y, size) => {
      const dx = (x + 0.5) / size - 0.5,
        dy = (y + 0.5) / size - 0.5;
      const radius = Math.hypot(dx, dy),
        angle = Math.atan2(dy, dx);
      const wave =
        ((((angle / TAU +
          radius * 1.6 +
          Math.sin(radius * 31 + phase) * 0.025 +
          phase / TAU) *
          palette.length) %
          palette.length) +
          palette.length) %
        palette.length;
      const a = palette[Math.floor(wave)],
        b = palette[(Math.floor(wave) + 1) % palette.length];
      const mix = THREE.MathUtils.smoothstep(wave % 1, 0.24, 0.78);
      const bleach =
        0.12 +
        0.52 *
          Math.pow(0.5 + 0.5 * Math.sin(angle * 19 + radius * 75 + phase), 12);
      const grain =
        0.94 +
        (0.06 *
          ((Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ hash) >>>
            0)) /
          4294967296;
      return a.map(
        (channel, i) =>
          THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(channel, b[i], mix),
            250,
            bleach,
          ) * grain,
      );
    },
    "jev-tie-dye",
  );
}

function knittedTam() {
  const colors = [
    [49, 134, 76],
    [243, 190, 62],
    [193, 61, 51],
  ];
  return clothTexture(
    64,
    (x, y, size) => {
      const color = colors[Math.min(2, Math.floor((y / size) * 3))];
      const stitch =
        (x + (Math.floor(y / 4) % 2) * 2) % 4 < 2 === y % 4 < 2 ? 1 : 0.79;
      return color.map((channel) => channel * stitch);
    },
    "jev-knitted-tam",
  );
}

function longLocs(head, hash, material) {
  const strands = [];
  for (let index = 0; index < 11; index++) {
    const angle = 0.9 + ((TAU - 1.8) * index) / 10;
    const front = index === 0 || index === 10;
    const length = 0.52 + ((hash + index * 17) % 11) * 0.008;
    const endX = front
      ? Math.sign(Math.sin(angle)) * 0.235
      : Math.sin(angle) * 0.26;
    const endZ = front ? 0.245 : Math.cos(angle) * 0.18 - 0.005;
    const points = [
      new THREE.Vector3(
        Math.sin(angle) * 0.205,
        0.19,
        Math.cos(angle) * 0.16 - 0.015,
      ),
      new THREE.Vector3(
        Math.sin(angle) * 0.25,
        -0.025,
        Math.cos(angle) * 0.18 - 0.01,
      ),
      new THREE.Vector3(endX + Math.sin(index * 2) * 0.016, -0.27, endZ * 0.82),
      new THREE.Vector3(endX, -length, endZ),
    ];
    const strand = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points),
      12,
      0.027 + (index % 3) * 0.002,
      6,
      false,
    );
    const shade = new THREE.Color(
      index % 3 === 0 ? 0x604332 : index % 3 === 1 ? 0x342b24 : 0x49362a,
    );
    const colors = new Float32Array(strand.attributes.position.count * 3);
    for (let vertex = 0; vertex < strand.attributes.position.count; vertex++)
      shade.toArray(colors, vertex * 3);
    strand.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    strands.push(strand);
  }
  const geometry = mergeGeometries(strands, false);
  for (const strand of strands) strand.dispose();
  return mesh(head, "jev-long-locs", geometry, material);
}

/** A resident mailroom colleague. Motion is decorative; only react() can cue a
 * catch/throw, and it never creates or delivers an actual routed message. */
export function createJevCharacter({ seed = "jev" } = {}) {
  const hash = seedOf(seed),
    phase = (hash / 4294967296) * TAU;
  const group = new THREE.Group();
  group.name = "jev-office-colleague";
  const skin = paint([0xe5b289, 0xad7555, 0xf0c9a8][hash % 3]);
  const shirt = texturedCloth(tieDye(hash));
  const trousers = paint(0x575b54),
    dark = paint(0x303c37);
  const hair = paint(0x49362a),
    sockA = paint(0xb48f5e),
    sockB = paint(0x788fa1);
  const chairFabric = paint(0x718771),
    metal = paint(0x777c73);
  const base = new THREE.Group();
  base.name = "jev-chair-base";
  group.add(base);
  rod(base, "chair-column", [0, 0.1, -0.08], [0, 0.47, -0.08], 0.045, metal);
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * TAU;
    const x = Math.cos(angle) * 0.35,
      z = -0.08 + Math.sin(angle) * 0.35;
    rod(base, `chair-spoke-${i}`, [0, 0.12, -0.08], [x, 0.075, z], 0.025, dark);
    const wheel = mesh(
      base,
      `chair-wheel-${i}`,
      new THREE.CylinderGeometry(0.055, 0.055, 0.05, 8),
      dark,
      [x, 0.055, z],
    );
    wheel.rotation.z = Math.PI / 2;
  }
  const seatRig = new THREE.Group();
  seatRig.name = "jev-seat-rig";
  seatRig.position.set(0, 0.47, -0.08);
  group.add(seatRig);
  box(seatRig, "chair-seat", [0.66, 0.12, 0.54], chairFabric, [0, 0, 0]);
  box(seatRig, "chair-back", [0.66, 0.68, 0.1], chairFabric, [0, 0.35, -0.27]);
  const actor = new THREE.Group();
  actor.name = "jev-avatar";
  actor.position.set(0, -0.47, 0.08);
  seatRig.add(actor);
  box(actor, "jev-trousers", [0.46, 0.23, 0.3], trousers, [0, 0.58, -0.04]);
  box(actor, "jev-shirt", [0.55, 0.61, 0.32], shirt, [0, 0.92, -0.04]);
  mesh(
    actor,
    "neck",
    new THREE.CylinderGeometry(0.095, 0.105, 0.16, 10),
    skin,
    [0, 1.26, -0.03],
  );
  const head = new THREE.Group();
  head.name = "jev-head";
  head.position.set(0, 1.48, -0.035);
  actor.add(head);
  mesh(head, "face", new THREE.SphereGeometry(1, 14, 10), skin).scale.set(
    0.235,
    0.27,
    0.22,
  );
  for (const side of [-1, 1]) {
    mesh(head, `ear-${side}`, new THREE.SphereGeometry(0.055, 8, 6), skin, [
      side * 0.23,
      -0.025,
      0,
    ]);
    mesh(head, `eye-${side}`, new THREE.SphereGeometry(0.025, 8, 6), dark, [
      side * 0.09,
      0.035,
      0.207,
    ]);
    box(head, `eyebrow-${side}`, [0.085, 0.025, 0.022], hair, [
      side * 0.09,
      0.105,
      0.207,
    ]).rotation.z = side * 0.13;
    mesh(
      head,
      `glasses-${side}`,
      new THREE.TorusGeometry(0.065, 0.012, 5, 12),
      dark,
      [side * 0.09, 0.04, 0.228],
    );
  }
  rod(
    head,
    "glasses-bridge",
    [-0.025, 0.04, 0.23],
    [0.025, 0.04, 0.23],
    0.01,
    dark,
  );
  mesh(
    head,
    "nose",
    new THREE.SphereGeometry(0.048, 8, 6),
    skin,
    [0, -0.035, 0.24],
  );
  box(head, "mustache", [0.13, 0.035, 0.03], hair, [0, -0.098, 0.21]);
  const smile = mesh(
    head,
    "smile",
    new THREE.TorusGeometry(0.052, 0.009, 4, 10, Math.PI),
    dark,
    [0, -0.114, 0.205],
  );
  smile.rotation.z = Math.PI;
  longLocs(
    head,
    hash,
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.98,
    }),
  );
  const tam = mesh(
    head,
    "jev-knitted-tam",
    new THREE.SphereGeometry(1, 18, 10, 0, TAU, 0, Math.PI * 0.7),
    texturedCloth(knittedTam()),
    [-0.015, 0.275, -0.05],
  );
  tam.scale.set(0.29, 0.18, 0.265);
  tam.rotation.z = -0.12;
  tam.updateMatrix();
  const labelAnchor = new THREE.Vector3(
    tam.position.x,
    -Infinity,
    tam.position.z,
  );
  const capVertex = new THREE.Vector3();
  const capVertices = tam.geometry.attributes.position;
  for (let index = 0; index < capVertices.count; index++) {
    capVertex.fromBufferAttribute(capVertices, index).applyMatrix4(tam.matrix);
    labelAnchor.y = Math.max(labelAnchor.y, capVertex.y);
  }
  labelAnchor.y += 0.1;
  const brim = mesh(
    head,
    "jev-tam-band",
    new THREE.TorusGeometry(0.235, 0.03, 6, 18),
    dark,
    [0, 0.19, -0.025],
  );
  brim.rotation.x = Math.PI / 2;

  const mouth = mesh(
    head,
    "jev-mouth",
    new THREE.SphereGeometry(1, 8, 6),
    dark,
    [-0.055, -0.115, 0.218],
  );
  mouth.scale.set(0.035, 0.012, 0.012);
  const cigar = new THREE.Group();
  cigar.name = "jev-cigar";
  cigar.position.set(-0.07, -0.12, 0.21);
  cigar.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-0.11, -0.03, 0.43).normalize(),
  );
  head.add(cigar);
  const cigarMouthPosition = cigar.position.clone();
  const cigarMouthRotation = cigar.quaternion.clone();
  const cigarHeldPosition = new THREE.Vector3(-0.44, 1.08, 0.22);
  const cigarHeldRotation = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-0.08, 0.25, 0.96).normalize(),
  );
  const wrapper = paint(0x764632);
  mesh(
    cigar,
    "jev-cigar-wrapper",
    new THREE.LatheGeometry(
      [
        [0, 0],
        [0.025, 0],
        [0.037, 0.08],
        [0.036, 0.29],
        [0.023, 0.41],
        [0.014, 0.435],
        [0, 0.44],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      10,
    ),
    wrapper,
  );
  const emberMaterial = new THREE.MeshStandardMaterial({
    color: 0xa85831,
    emissive: 0xdb5723,
    emissiveIntensity: 0.12,
    roughness: 1,
  });
  mesh(
    cigar,
    "jev-cigar-ember",
    new THREE.SphereGeometry(0.016, 8, 6),
    emberMaterial,
    [0, 0.435, 0],
  );
  const smokeCloud = cloudSmoke();
  const smoke = smokeCloud.group;
  actor.add(smoke);
  let smokeTime = phase;

  const arms = [],
    legs = [];
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.name = `jev-shoulder-${side}`;
    shoulder.position.set(side * 0.325, 1.14, -0.035);
    actor.add(shoulder);
    mesh(
      shoulder,
      `rolled-sleeve-${side}`,
      new THREE.CylinderGeometry(0.112, 0.103, 0.17, 8),
      shirt,
      [0, -0.085, 0],
    );
    mesh(
      shoulder,
      `upper-arm-${side}`,
      new THREE.CylinderGeometry(0.087, 0.078, 0.11, 8),
      skin,
      [0, -0.21, 0],
    );
    const elbow = new THREE.Group();
    elbow.name = `jev-elbow-${side}`;
    elbow.position.y = -0.26;
    shoulder.add(elbow);
    mesh(
      elbow,
      `forearm-${side}`,
      new THREE.CylinderGeometry(0.078, 0.06, 0.23, 8),
      skin,
      [0, -0.115, 0],
    );
    const hand = mesh(
      elbow,
      `jev-hand-${side}`,
      new THREE.SphereGeometry(0.067, 8, 6),
      skin,
      [0, -0.27, 0],
    );
    arms.push({ side, shoulder, elbow, hand });
    rod(
      actor,
      `thigh-${side}`,
      [side * 0.18, 0.56, -0.06],
      [side * 0.19, 0.48, 0.23],
      0.112,
      trousers,
    );
    const ankle = new THREE.Group();
    ankle.name = `jev-ankle-${side}`;
    ankle.position.set(side * 0.19, 0.48, 0.23);
    actor.add(ankle);
    rod(ankle, `shin-${side}`, [0, 0, 0], [0, -0.3, 0.01], 0.085, trousers);
    mesh(
      ankle,
      `odd-sock-${side}`,
      new THREE.CylinderGeometry(0.069, 0.064, 0.1, 8),
      side < 0 ? sockA : sockB,
      [0, -0.34, 0.012],
    );
    const shoe = box(
      ankle,
      `loafer-${side}`,
      [0.2, 0.12, 0.26],
      dark,
      [0, -0.395, 0.095],
    );
    legs.push({ ankle, shoe });
  }
  const paper = createPaperPlane({ inkColor: 0xa5634c, scale: 0.38 });
  paper.name = "jev-folding-plane";
  actor.add(paper);
  const folding = foldingPaper();
  actor.add(folding.group);
  let vignetteTime = 0,
    initialized = false;
  const handPoints = [new THREE.Vector3(), new THREE.Vector3()];
  let reactionAt = -Infinity,
    reactionKind = "receive";
  function clearReaction() {
    reactionAt = -Infinity;
  }
  function react(kind, time) {
    if (!["send", "receive"].includes(kind) || !Number.isFinite(time)) return;
    reactionKind = kind;
    reactionAt = time;
  }
  function update({
    time = 0,
    delta = 0,
    fresh = false,
    motion = true,
    intensity = 1.2,
    selected = false,
  } = {}) {
    const t = Number.isFinite(time) ? time : 0;
    const active = fresh === true && motion === true;
    const paused = fresh === true && motion === false;
    if (initialized && (paused || !fresh)) {
      clearReaction();
      if (!fresh) {
        smoke.visible = false;
        emberMaterial.emissiveIntensity = 0.08;
      }
      return;
    }
    const strength = THREE.MathUtils.clamp(
      Number.isFinite(intensity) ? intensity : 1.2,
      0.5,
      1.6,
    );
    if (!active) clearReaction();
    const age = t - reactionAt;
    const mail = active && age >= 0 && age < 1.1;
    const step = Number.isFinite(delta)
      ? THREE.MathUtils.clamp(delta, 0, 0.1)
      : 0;
    if (active)
      vignetteTime = mail
        ? 0
        : (vignetteTime + step) % (14 + (hash % 3) * 0.75);
    const vignette = active && !mail;
    const event =
      active && age >= 0 && age < 1.1 ? Math.sin((age / 1.1) * Math.PI) : 0;
    const sending = reactionKind === "send" ? event : 0;
    const catching = reactionKind === "receive" ? event : 0;
    const fold = active ? Math.sin(t * 2.1 + phase) * 0.055 : 0;
    const idle = active ? Math.sin(t * 0.9 + phase) : 0;
    // Keep the smoke's parent pose still too, so pausing cannot move its puffs.
    if (!paused) {
      seatRig.rotation.x = idle * 0.025 * strength;
      head.rotation.set(
        active ? Math.sin(t * 1.4 + phase) * 0.045 + sending * 0.12 : 0,
        active ? Math.sin(t * 0.45 + phase) * 0.18 + (selected ? 0.07 : 0) : 0,
        active ? Math.sin(t * 0.7 + phase) * 0.035 : 0,
      );
    }
    for (let i = 0; i < arms.length; i++) {
      const { side, shoulder, elbow, hand } = arms[i];
      const throwArm = side === 1 ? sending : 0;
      shoulder.rotation.set(
        -0.52 - throwArm * 1.55 - catching * 0.38 + fold * side,
        throwArm * -0.25,
        -side * (0.27 + catching * 0.08) - throwArm * 0.2,
      );
      elbow.rotation.set(
        -1.03 + throwArm * 1.1 - catching * 0.24 - fold * side * 1.6,
        0,
        0,
      );
      hand.rotation.x = throwArm * -0.35;
      handPoints[i]
        .copy(hand.position)
        .applyEuler(elbow.rotation)
        .add(elbow.position)
        .applyEuler(shoulder.rotation)
        .add(shoulder.position);
      const bounce = active
        ? Math.max(0, Math.sin(t * 3.4 + phase + i * Math.PI)) * 0.07 * strength
        : 0;
      legs[i].ankle.rotation.x = -bounce;
    }
    paper.position.copy(handPoints[0]).add(handPoints[1]).multiplyScalar(0.5);
    paper.position.y += 0.025;
    paper.position.z += 0.015;
    if (sending) {
      paper.position.copy(handPoints[1]);
      paper.position.y += 0.025;
    }
    paper.rotation.set(0.12 + fold, 0.1 + fold * 0.6, -fold * 0.7);
    paper.visible = !(sending && age > 0.26 && age < 0.92);
    folding.group.visible = false;

    const exhaling = vignette
      ? THREE.MathUtils.smoothstep(vignetteTime, 1.8, 2.05) *
        (1 - THREE.MathUtils.smoothstep(vignetteTime, 3.2, 3.8))
      : 0;
    mouth.scale.y = 0.012 + exhaling * 0.03;
    head.rotation.x -= exhaling * 0.055;
    const cigarPosition = cigarMouthPosition
      .clone()
      .applyQuaternion(head.quaternion)
      .add(head.position);
    const cigarRotation = head.quaternion.clone().multiply(cigarMouthRotation);
    if (vignette && vignetteTime < 6.5) {
      const grip =
        THREE.MathUtils.smoothstep(vignetteTime, 0, 0.8) *
        (1 - THREE.MathUtils.smoothstep(vignetteTime, 5.3, 6.3));
      const pull =
        THREE.MathUtils.smoothstep(vignetteTime, 0.8, 1.7) *
        (1 - THREE.MathUtils.smoothstep(vignetteTime, 4.3, 5.3));
      cigarPosition.lerp(cigarHeldPosition, pull);
      cigarRotation.slerp(cigarHeldRotation, pull);
      const hold = new THREE.Vector3(0, 0.17, 0)
        .applyQuaternion(cigarRotation)
        .add(cigarPosition);
      aimHand(arms[0], handPoints[0].clone().lerp(hold, grip));
      paper.position.lerp(new THREE.Vector3(0.08, 0.925, 0.38), grip);
      const rightGrip = paper.position
        .clone()
        .add(new THREE.Vector3(0.13, -0.025, -0.025));
      aimHand(arms[1], handPoints[1].clone().lerp(rightGrip, grip));
    } else if (vignette && vignetteTime < 12.5) {
      const settle =
        THREE.MathUtils.smoothstep(vignetteTime, 6.5, 7) *
        (1 - THREE.MathUtils.smoothstep(vignetteTime, 11.4, 12.5));
      paper.position.lerp(new THREE.Vector3(0, 1.02, 0.4), settle);
      paper.rotation.x = THREE.MathUtils.lerp(paper.rotation.x, -0.06, settle);
      paper.rotation.y = THREE.MathUtils.lerp(paper.rotation.y, -0.07, settle);
      paper.rotation.z *= 1 - settle;
      folding.group.position.copy(paper.position);
      folding.group.rotation.copy(paper.rotation);
      folding.update(vignetteTime - 6.5);
      folding.group.visible = vignetteTime < 11.2;
      paper.visible = !folding.group.visible;
      for (let i = 0; i < arms.length; i++) {
        const { wing, side } = folding.wings[i];
        const contact = new THREE.Vector3(side * 0.14, 0, -0.04)
          .applyQuaternion(wing.quaternion)
          .add(wing.position)
          .applyQuaternion(folding.group.quaternion)
          .add(folding.group.position);
        aimHand(arms[i], handPoints[i].clone().lerp(contact, settle));
      }
    }
    // The cigar stays in the same scene hierarchy while its hand grip moves it.
    // This avoids reparenting jumps and keeps its tip emitter attached exactly.
    const inverseHead = head.quaternion.clone().invert();
    cigar.position
      .copy(cigarPosition)
      .sub(head.position)
      .applyQuaternion(inverseHead);
    cigar.quaternion.copy(inverseHead).multiply(cigarRotation);
    smokeCloud.tip.position
      .set(0, 0.435, 0)
      .applyQuaternion(cigarRotation)
      .add(cigarPosition);
    smokeCloud.breath.position
      .set(-0.055, -0.115, 0.24)
      .applyQuaternion(head.quaternion)
      .add(head.position);
    smokeCloud.breath.quaternion.copy(head.quaternion);
    if (active) {
      smokeTime += step;
      smokeCloud.update(smokeTime, vignette ? vignetteTime - 1.8 : -1);
      smoke.visible = true;
      emberMaterial.emissiveIntensity =
        0.16 + (Math.sin(smokeTime * 1.1 + phase) + 1) * 0.09;
    } else {
      smoke.visible = false;
      emberMaterial.emissiveIntensity = 0.08;
    }
    initialized = true;
  }
  update();
  function getMailPoint(target = new THREE.Vector3()) {
    // Return station-local coordinates, including the gentle chair lean. The
    // caller can translate this by its node anchor without updating the scene.
    return target
      .copy(paper.position)
      .add(actor.position)
      .applyEuler(seatRig.rotation)
      .add(seatRig.position);
  }
  function getLabelPoint(target = new THREE.Vector3()) {
    // Same station-local contract as mail points; no scene matrix update needed.
    return target
      .copy(labelAnchor)
      .applyEuler(head.rotation)
      .add(head.position)
      .applyEuler(actor.rotation)
      .add(actor.position)
      .applyEuler(seatRig.rotation)
      .add(seatRig.position);
  }
  return {
    group,
    actor,
    update,
    react,
    clearReaction,
    getMailPoint,
    getLabelPoint,
    throwDelay: 0.28,
    mailPoint: new THREE.Vector3(0, 1.18, 0.25),
  };
}
