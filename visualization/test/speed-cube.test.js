import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createSpeedCube, CUBE_RACE_SECONDS } from "../src/speed-cube.js";

function matrices(cube, name) {
  return Array.from(cube.group.getObjectByName(name).instanceMatrix.array);
}
function colorFaces(cube) {
  const tiles = cube.group.getObjectByName("cube-colors"),
    result = new Map();
  const matrix = new THREE.Matrix4(),
    color = new THREE.Color();
  for (let i = 0; i < tiles.count; i++) {
    tiles.getMatrixAt(i, matrix);
    tiles.getColorAt(i, color);
    const normal = new THREE.Vector3(0, 0, 1)
      .transformDirection(matrix)
      .round()
      .toArray()
      .join(",");
    const colors = result.get(normal) || [];
    colors.push(color.getHexString());
    result.set(normal, colors);
  }
  return result;
}

test("a real 3×3 scrambled cube resolves to six uniform faces after twelve layer turns", () => {
  const cube = createSpeedCube();
  const scrambled = colorFaces(cube);
  assert.equal(scrambled.size, 6);
  assert.ok([...scrambled.values()].some((colors) => new Set(colors).size > 1));
  cube.update({ time: CUBE_RACE_SECONDS });
  const solved = colorFaces(cube);
  assert.equal(solved.size, 6);
  for (const colors of solved.values()) {
    assert.equal(colors.length, 9);
    assert.equal(new Set(colors).size, 1);
  }
});

test("a finger turn rotates one nine-cubie layer, leaving the other eighteen fixed", () => {
  const cube = createSpeedCube();
  const before = matrices(cube, "cube-cubies");
  cube.update({ time: (CUBE_RACE_SECONDS / 12) * 0.38 });
  const during = matrices(cube, "cube-cubies");
  let changed = 0;
  for (let i = 0; i < 27; i++) {
    if (
      before
        .slice(i * 16, i * 16 + 16)
        .some((value, axis) => Math.abs(value - during[i * 16 + axis]) > 1e-6)
    )
      changed++;
  }
  assert.equal(changed, 9);
  assert.notDeepEqual(
    matrices(cube, "cube-colors"),
    matrices(createSpeedCube(), "cube-colors"),
  );
});

test("both visible brand marks follow the white center through turns without textures", () => {
  const cube = createSpeedCube();
  const matrix = new THREE.Matrix4(),
    mark = new THREE.Matrix4(),
    center = new THREE.Matrix4(),
    position = new THREE.Vector3();
  for (const brand of ["MoYu", "GAN16"])
    for (let frame = 0; frame <= 120; frame++) {
      cube.update({ time: frame / 15, brand });
      const logo = cube.group.getObjectByName("cube-brand");
      const cores = cube.group.getObjectByName("cube-cubies");
      assert.equal(logo.userData.text, brand);
      assert.ok(logo.count >= 40);
      cores.getMatrixAt(16, center);
      center.invert();
      for (let i = 0; i < logo.count; i++) {
        logo.getMatrixAt(i, mark);
        matrix.multiplyMatrices(center, mark);
        position.setFromMatrixPosition(matrix);
        assert.ok(Math.abs(position.y - 0.177) < 1e-6);
        assert.ok(Math.abs(position.x) < 0.15 && Math.abs(position.z) < 0.04);
      }
    }
  cube.group.traverse((object) => {
    if (object.material) assert.equal(object.material.map, null);
  });
});

test("pause freezes layer and brand state; arbitrary time seeks agree with incremental updates", () => {
  const cube = createSpeedCube(),
    direct = createSpeedCube();
  for (let i = 0; i <= 52; i++) cube.update({ time: i / 10, brand: "GAN16" });
  direct.update({ time: 5.2, brand: "GAN16" });
  assert.deepEqual(
    matrices(cube, "cube-colors"),
    matrices(direct, "cube-colors"),
  );
  const before = matrices(cube, "cube-colors");
  cube.update({ time: 7.9, brand: "MoYu", motion: false });
  assert.deepEqual(matrices(cube, "cube-colors"), before);
  assert.equal(cube.group.userData.brand, "GAN16");
  cube.update({ active: false });
  assert.equal(cube.group.visible, false);
  for (const time of [-99, NaN, Infinity, 10000]) {
    cube.update({ time });
    assert.ok(matrices(cube, "cube-colors").every(Number.isFinite));
  }
});

test("cube uses three instanced meshes, no lights, and disposes its GPU resources", () => {
  const cube = createSpeedCube();
  let meshes = 0,
    disposed = 0;
  cube.group.traverse((object) => {
    assert.ok(!object.isLight);
    if (!object.isMesh) return;
    meshes++;
    assert.ok(object.isInstancedMesh);
    object.addEventListener("dispose", () => disposed++);
    object.geometry.addEventListener("dispose", () => disposed++);
    object.material.addEventListener("dispose", () => disposed++);
  });
  assert.equal(meshes, 3);
  cube.dispose();
  assert.equal(disposed, 9);
});
