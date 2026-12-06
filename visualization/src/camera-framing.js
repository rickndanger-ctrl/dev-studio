import { Box3, MathUtils, Vector3 } from "three";

export const sceneViewDirections = {
  overview: [24, 27, 36],
  top: [0, 1, 0.001],
};

// Fit every point to the usable screen rectangle, including perspective depth.
// The renderer still fills the window; its view offset centers this rectangle.
export function fitSceneBounds(
  points,
  { direction, fov, screenHeight, width, height, near = 0.1 },
) {
  const target = new Box3().setFromPoints(points).getCenter(new Vector3());
  const backward = new Vector3(...direction).normalize();
  const right = new Vector3(0, 1, 0).cross(backward).normalize();
  const up = backward.clone().cross(right).normalize();
  const focal = screenHeight / (2 * Math.tan(MathUtils.degToRad(fov / 2)));
  let distance = near * 2;
  for (const point of points) {
    const relative = point.clone().sub(target);
    const depth = relative.dot(backward);
    distance = Math.max(
      distance,
      depth + (Math.abs(relative.dot(right)) * focal) / (width / 2),
      depth + (Math.abs(relative.dot(up)) * focal) / (height / 2),
      depth + near * 2,
    );
  }
  distance *= 1.025;
  return {
    target,
    position: target.clone().addScaledVector(backward, distance),
    distance,
  };
}

// Keep inspection targets available while suppressing colliding overview labels.
export function visibleSceneLabels(candidates) {
  const accepted = [];
  const visible = new Set();
  const ordered = [...candidates].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.priority - b.priority,
  );
  for (const item of ordered) {
    const r = item.rect;
    const overlaps = accepted.some(
      (other) =>
        r.left < other.right + 4 &&
        r.right + 4 > other.left &&
        r.top < other.bottom + 4 &&
        r.bottom + 4 > other.top,
    );
    if (item.pinned || !overlaps) {
      visible.add(item.key);
      accepted.push(r);
    }
  }
  return visible;
}
