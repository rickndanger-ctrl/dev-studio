import * as THREE from "three";

// A released plane keeps its launch point, but follows the recipient's hand.
// Walking to coffee during delivery must not send the letter to an empty desk.
export function createMailFlight(from, to) {
  const curve = new THREE.QuadraticBezierCurve3(
    from.clone(),
    new THREE.Vector3(),
    to.clone(),
  );
  function target(point) {
    curve.v2.copy(point);
    curve.v1.lerpVectors(curve.v0, curve.v2, 0.5);
    curve.v1.y =
      Math.max(curve.v0.y, curve.v2.y) +
      THREE.MathUtils.clamp(curve.v0.distanceTo(curve.v2) * 0.2, 1.4, 3.4);
  }
  target(to);
  return { curve, target };
}
