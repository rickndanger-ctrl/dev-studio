import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export const CUBE_RACE_SECONDS = 8;
export const CUBE_RESULT_SECONDS = 2;
const QUARTER_TURN = Math.PI / 2;
const axes = [
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, 0, 1),
];
const scramble = [
  [1, 1, 1],
  [0, 1, -1],
  [2, -1, 1],
  [1, -1, -1],
  [0, -1, 1],
  [2, 1, -1],
  [1, 1, -1],
  [0, 1, 1],
  [2, 1, 1],
  [1, -1, 1],
  [0, -1, -1],
  [2, -1, -1],
];
const solve = scramble
  .toReversed()
  .map(([axis, layer, direction]) => [axis, layer, -direction]);
const glyphs = {
  M: ["101", "111", "111", "101", "101"],
  O: ["111", "101", "101", "101", "111"],
  Y: ["101", "101", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  G: ["111", "100", "101", "101", "111"],
  A: ["010", "101", "111", "101", "101"],
  N: ["101", "111", "111", "111", "101"],
  1: ["010", "110", "010", "010", "111"],
  6: ["111", "100", "111", "101", "111"],
};
const palette = [0xf4f5ed, 0xf6dc24, 0x30b773, 0x2872dc, 0xe34941, 0xff8c31];
const faces = [
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [-1, 0, 0],
];
const normal = new THREE.Vector3(0, 0, 1);

function createFrames() {
  const pieces = [];
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++)
        pieces.push({
          position: new THREE.Vector3(x, y, z),
          rotation: new THREE.Quaternion(),
        });
  const turn = new THREE.Quaternion();
  function apply([axis, layer, direction]) {
    turn.setFromAxisAngle(axes[axis], direction * QUARTER_TURN);
    for (const piece of pieces) {
      if (piece.position.getComponent(axis) !== layer) continue;
      piece.position.applyQuaternion(turn).round();
      piece.rotation.premultiply(turn).normalize();
    }
  }
  scramble.forEach(apply);
  const snapshot = () =>
    pieces.map(({ position, rotation }) => ({
      position: position.clone(),
      rotation: rotation.clone(),
    }));
  const frames = [snapshot()];
  for (const move of solve) {
    apply(move);
    frames.push(snapshot());
  }
  return frames;
}
const frames = createFrames();

/** Three draw calls: cubies, broad colored face panels, and a tiny block-letter brand. */
export function createSpeedCube({ size = 0.34 } = {}) {
  const group = new THREE.Group();
  group.name = "speed-cube";
  group.scale.setScalar(size);
  const plastic = new THREE.MeshStandardMaterial({
    color: 0x263c38,
    roughness: 0.35,
    metalness: 0.02,
  });
  const color = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.01,
  });
  const ink = new THREE.MeshStandardMaterial({
    color: 0x172a36,
    roughness: 0.75,
  });
  const cores = new THREE.InstancedMesh(
    new RoundedBoxGeometry(0.326, 0.326, 0.326, 1, 0.023),
    plastic,
    27,
  );
  const tiles = new THREE.InstancedMesh(
    new RoundedBoxGeometry(0.314, 0.314, 0.012, 1, 0.005),
    color,
    54,
  );
  const logo = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.009, 0.004, 0.011),
    ink,
    90,
  );
  cores.name = "cube-cubies";
  tiles.name = "cube-colors";
  logo.name = "cube-brand";
  for (const object of [cores, tiles, logo]) {
    object.castShadow = object.receiveShadow = true;
    object.frustumCulled = false;
    object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(object);
  }
  const panels = [];
  let piece = 0,
    whiteCenter = 0;
  for (let x = -1; x <= 1; x++)
    for (let y = -1; y <= 1; y++)
      for (let z = -1; z <= 1; z++, piece++) {
        if (x === 0 && y === 1 && z === 0) whiteCenter = piece;
        faces.forEach((face, faceIndex) => {
          if (x * face[0] + y * face[1] + z * face[2] !== 1) return;
          const vector = new THREE.Vector3(...face);
          panels.push({
            piece,
            offset: vector.clone().multiplyScalar(0.168),
            rotation: new THREE.Quaternion().setFromUnitVectors(normal, vector),
          });
          tiles.setColorAt(
            panels.length - 1,
            new THREE.Color(palette[faceIndex]),
          );
        });
      }
  tiles.instanceColor.needsUpdate = true;
  const positions = frames[0].map(() => new THREE.Vector3());
  const rotations = frames[0].map(() => new THREE.Quaternion());
  const position = new THREE.Vector3(),
    rotation = new THREE.Quaternion(),
    turn = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1),
    matrix = new THREE.Matrix4();
  let brand = "",
    marks = [];

  function update({
    time = 0,
    phase = "race",
    brand: requestedBrand = "MoYu",
    motion = true,
    active = true,
  } = {}) {
    group.visible = active === true;
    if (!group.visible || motion !== true) return;
    const nextBrand = requestedBrand === "GAN16" ? "GAN16" : "MoYu";
    if (brand !== nextBrand) {
      brand = nextBrand;
      group.userData.brand = brand;
      logo.userData.text = brand;
      plastic.color.set(brand === "GAN16" ? 0x28659a : 0x263c38);
      const word = brand.toUpperCase(),
        pitch = 0.0115;
      marks = [];
      for (let letter = 0; letter < word.length; letter++) {
        glyphs[word[letter]].forEach((row, y) =>
          [...row].forEach((pixel, x) => {
            if (pixel === "1")
              marks.push(
                new THREE.Vector3(
                  (letter * 4 + x - (word.length * 4 - 2) / 2) * pitch,
                  0.177,
                  (y - 2) * 0.013,
                ),
              );
          }),
        );
      }
      logo.count = marks.length;
    }
    const seconds = Number.isFinite(time) ? Math.max(0, time) : 0;
    const progress =
      phase === "race"
        ? Math.min(1, seconds / CUBE_RACE_SECONDS) * solve.length
        : solve.length;
    const step = Math.floor(progress),
      fraction = progress - step;
    const frame = frames[step],
      move = solve[step];
    // Each quarter turn uses a quick finger-flick followed by a short regrip.
    const ease = Math.min(1, fraction / 0.76);
    const amount = ease * ease * (3 - 2 * ease);
    if (move)
      turn.setFromAxisAngle(axes[move[0]], move[2] * QUARTER_TURN * amount);
    for (let i = 0; i < 27; i++) {
      positions[i].copy(frame[i].position).multiplyScalar(1 / 3);
      rotations[i].copy(frame[i].rotation);
      if (move && frame[i].position.getComponent(move[0]) === move[1]) {
        positions[i].applyQuaternion(turn);
        rotations[i].premultiply(turn);
      }
      matrix.compose(positions[i], rotations[i], scale);
      cores.setMatrixAt(i, matrix);
    }
    for (let i = 0; i < panels.length; i++) {
      const panel = panels[i];
      position
        .copy(panel.offset)
        .applyQuaternion(rotations[panel.piece])
        .add(positions[panel.piece]);
      rotation.copy(rotations[panel.piece]).multiply(panel.rotation);
      matrix.compose(position, rotation, scale);
      tiles.setMatrixAt(i, matrix);
    }
    for (let i = 0; i < marks.length; i++) {
      position
        .copy(marks[i])
        .applyQuaternion(rotations[whiteCenter])
        .add(positions[whiteCenter]);
      matrix.compose(position, rotations[whiteCenter], scale);
      logo.setMatrixAt(i, matrix);
    }
    for (const object of [cores, tiles, logo])
      object.instanceMatrix.needsUpdate = true;
    group.userData.phase = phase;
    group.userData.turn = progress;
  }
  function dispose() {
    for (const object of [cores, tiles, logo]) {
      object.geometry.dispose();
      object.material.dispose();
      object.dispose();
    }
  }
  update();
  return { group, update, dispose };
}
