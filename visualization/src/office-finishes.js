import * as THREE from "three";

const TAU = Math.PI * 2;
const SIZE = 128;
const presets = [
  [/^Oak\b/, "wood", 0.94, 0.002, 2],
  [/^Brick(?:\s| ·)/, "masonry", 0.99, 0.003, 3],
  [/^Plaster\b/, "plaster", 0.99, 0.002, 3],
  [/^Upholstery\b/, "weave", 0.99, 0.0015, 3],
  [/^Powdercoat\b/, "metal", 0.88, 0.001, 2],
  [/^Cork\b/, "masonry", 0.99, 0.003, 3],
];

function noise(x, y) {
  let n = Math.imul(x + 1, 374761393) ^ Math.imul(y + 7, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function surface(family, repeat, anisotropy) {
  const color = new Uint8Array(SIZE * SIZE * 4);
  const height = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE,
        v = y / SIZE;
      const fine = noise(x, y) - 0.5;
      let shade, relief;
      if (family === "wood") {
        const grain = Math.sin(
          u * TAU * 18 +
            Math.sin(u * TAU * 5) * 0.55 +
            Math.sin(v * TAU) * 1.2 +
            Math.sin(v * TAU * 3) * 0.3,
        );
        const fiber = Math.sin(u * TAU * 43 + Math.sin(v * TAU * 2));
        const pores = Math.pow(0.5 + grain * 0.5, 12);
        shade = 0.97 - pores * 0.065 + fiber * 0.006 + fine * 0.025;
        relief = 0.76 - pores * 0.07 + fine * 0.04;
      } else if (family === "weave") {
        const warp = Math.sin(u * TAU * 32),
          weft = Math.sin(v * TAU * 32);
        shade = 0.94 + warp * weft * 0.03 + fine * 0.035;
        relief = 0.72 + warp * weft * 0.18;
      } else {
        const coarse = noise(Math.floor(x / 4), Math.floor(y / 4)) - 0.5;
        const strength =
          family === "masonry" ? 0.14 : family === "plaster" ? 0.055 : 0.035;
        shade = 0.95 + (fine * 0.6 + coarse * 0.4) * strength;
        relief = 0.78 + fine * (family === "metal" ? 0.1 : 0.32);
      }
      const i = (y * SIZE + x) * 4;
      color[i] =
        color[i + 1] =
        color[i + 2] =
          Math.round(THREE.MathUtils.clamp(shade, 0, 1) * 255);
      height[i] = height[i + 2] = Math.round(
        THREE.MathUtils.clamp(relief, 0, 1) * 255,
      );
      // Bump reads red; roughness reads green. Keep surfaces matte independently.
      height[i + 1] = Math.round((0.96 + fine * 0.04) * 255);
      color[i + 3] = height[i + 3] = 255;
    }
  }
  const maps = [color, height].map((data) => {
    const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.anisotropy = Math.max(1, Math.min(4, anisotropy || 1));
    map.needsUpdate = true;
    return map;
  });
  maps[0].colorSpace = THREE.SRGBColorSpace;
  return { color: maps[0], height: maps[1], owners: 0 };
}

/** Finish authored surfaces without changing geometry, lamps or activity.
 * Maps are shared per surface family and released by the last owning material.
 * Authored texture maps and non-UV geometry are left as they were. */
export function applyOfficeFinishes(root, { anisotropy = 1 } = {}) {
  const families = new Map(),
    seen = new Set(),
    withoutUVs = new Set();
  root.traverse((mesh) => {
    if (!mesh.isMesh || mesh.geometry?.attributes.uv) return;
    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material])
      withoutUVs.add(material);
  });
  let changed = 0;
  root.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry?.attributes.uv) return;
    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      if (
        !material?.isMeshStandardMaterial ||
        seen.has(material) ||
        withoutUVs.has(material)
      )
        continue;
      seen.add(material);
      if (
        material.map ||
        material.bumpMap ||
        material.normalMap ||
        material.roughnessMap
      )
        continue;
      const preset = presets.find(([pattern]) => pattern.test(material.name));
      if (!preset) continue;
      const [, family, roughness, bump, repeat] = preset;
      const shared =
        families.get(family) || surface(family, repeat, anisotropy);
      families.set(family, shared);
      shared.owners++;
      material.map = shared.color;
      material.bumpMap = material.roughnessMap = shared.height;
      material.roughness = roughness;
      material.bumpScale = bump;
      material.needsUpdate = true;
      const release = () => {
        material.removeEventListener("dispose", release);
        if (--shared.owners === 0) {
          shared.color.dispose();
          shared.height.dispose();
        }
      };
      material.addEventListener("dispose", release);
      changed++;
    }
  });
  return { materials: changed, textures: families.size * 2 };
}
