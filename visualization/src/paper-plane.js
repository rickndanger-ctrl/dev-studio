import * as THREE from "three";

// A +Z nose lets the hand prop and routed flight share a folded silhouette.
// Every instance owns its geometry and materials.
export function createPaperPlane({ inkColor = 0x466a55, scale = 1 } = {}) {
  const group = new THREE.Group();
  group.name = "paper-airplane";
  const nose = [0, 0, 0.72],
    left = [-0.46, 0.04, -0.4],
    right = [0.46, 0.04, -0.4],
    ridgeLeft = [-0.035, 0.1, -0.25],
    ridgeRight = [0.035, 0.1, -0.25],
    keel = [0, -0.17, -0.39];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        nose,
        left,
        ridgeLeft,
        nose,
        ridgeRight,
        right,
        nose,
        ridgeLeft,
        keel,
        nose,
        keel,
        ridgeRight,
      ].flat(),
      3,
    ),
  );
  geometry.computeVertexNormals();
  const paper = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color: 0xfff5dc,
      roughness: 0.88,
      side: THREE.DoubleSide,
      flatShading: true,
    }),
  );
  paper.name = "folded-paper";
  paper.castShadow = paper.receiveShadow = true;
  group.add(paper);

  // A small office stamp distinguishes a recorded replay without a neon halo.
  const stampVertices = [
    [0.24, 0.26, 0.5],
    [0.3, 0.26, 0.44],
    [0.3, 0.43, 0.27],
    [0.24, 0.43, 0.33],
  ].map(([a, b, c]) =>
    new THREE.Vector3(...nose)
      .multiplyScalar(a)
      .addScaledVector(new THREE.Vector3(...ridgeRight), b)
      .addScaledVector(new THREE.Vector3(...right), c)
      .add(new THREE.Vector3(0, 0.004, 0)),
  );
  const stampGeometry = new THREE.BufferGeometry();
  stampGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [0, 1, 2, 0, 2, 3].flatMap((i) => stampVertices[i].toArray()),
      3,
    ),
  );
  stampGeometry.computeVertexNormals();
  const stamp = new THREE.Mesh(
    stampGeometry,
    new THREE.MeshStandardMaterial({
      color: inkColor,
      roughness: 1,
      side: THREE.DoubleSide,
    }),
  );
  stamp.name = "paper-ink";
  group.add(stamp);
  group.scale.setScalar(Number.isFinite(scale) ? Math.max(0.01, scale) : 1);
  return group;
}
