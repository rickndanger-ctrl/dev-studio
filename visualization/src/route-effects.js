import * as THREE from "three";
import { createPaperPlane } from "./paper-plane.js";

const FORWARD = new THREE.Vector3(0, 0, 1);
const isFinitePoint = (point) =>
  Number.isFinite(point.x) &&
  Number.isFinite(point.y) &&
  Number.isFinite(point.z);

/** One observed route leg, carried by folded paper. Timing and delivery truth
 * remain with the caller; an idle office never launches a pretend message. */
export function createRoutePulse({ curve, color, replay = false }) {
  if (!curve || typeof curve.getPoint !== "function")
    throw new TypeError("A route pulse requires its observed curve");

  const group = new THREE.Group();
  group.name = replay ? "recorded-route-pulse" : "live-route-pulse";
  group.visible = false;
  const ink = new THREE.Color(color ?? (replay ? 0xc48343 : 0x527b61));
  if (color != null) ink.multiplyScalar(0.42);
  const plane = createPaperPlane({ inkColor: ink });
  group.add(plane);
  const head = new THREE.Vector3(),
    ahead = new THREE.Vector3(),
    behind = new THREE.Vector3(),
    tangent = new THREE.Vector3();
  let disposed = false;

  function update(progress, intensity = 1.2) {
    if (
      disposed ||
      !Number.isFinite(progress) ||
      progress < 0 ||
      progress > 1
    ) {
      group.visible = false;
      return;
    }
    curve.getPoint(progress, head);
    curve.getPoint(Math.max(0, progress - 0.002), behind);
    curve.getPoint(Math.min(1, progress + 0.002), ahead);
    if (
      !isFinitePoint(head) ||
      !isFinitePoint(ahead) ||
      !isFinitePoint(behind)
    ) {
      group.visible = false;
      return;
    }
    tangent.subVectors(ahead, behind);
    if (tangent.lengthSq() < 1e-12) tangent.copy(FORWARD);
    else tangent.normalize();
    const energy = THREE.MathUtils.clamp(
      Number.isFinite(intensity) ? intensity : 1.2,
      0.5,
      1.6,
    );
    group.position.copy(head);
    group.quaternion.setFromUnitVectors(FORWARD, tangent);
    // Roll around its nose gives paper a buoyant glide without moving the
    // message off its actual route or leaving a misleading trailing signal.
    group.rotateZ(Math.sin(progress * Math.PI * 4) * 0.13 * energy);
    plane.scale.setScalar(0.84 + energy * 0.16);
    group.visible = true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.visible = false;
    group.removeFromParent();
    const geometries = new Set(),
      materials = new Set();
    group.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      if (object.material)
        for (const material of Array.isArray(object.material)
          ? object.material
          : [object.material])
          materials.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    group.clear();
  }

  return { group, update, dispose };
}
