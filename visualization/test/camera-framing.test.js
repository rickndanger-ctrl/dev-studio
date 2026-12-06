import test from "node:test";
import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import {
  fitSceneBounds,
  sceneViewDirections,
  visibleSceneLabels,
} from "../src/camera-framing.js";

function box(min, max) {
  return [min[0], max[0]].flatMap((x) =>
    [min[1], max[1]].flatMap((y) =>
      [min[2], max[2]].map((z) => new Vector3(x, y, z)),
    ),
  );
}
function studioPoints(extraDecks = 2) {
  const points = box([-16.6, -1.2, -7.6], [16.6, 4.3, 11]);
  for (let i = 0; i < extraDecks; i++) {
    const x = i % 2 ? 9 : -9,
      z = -12 - Math.floor(i / 2) * 10;
    points.push(...box([x - 5.5, -0.3, z - 3.7], [x + 5.5, 3.4, z + 3.7]));
  }
  points.push(new Vector3(0, 3.04, 9.1));
  return points;
}
for (const view of ["overview", "top"]) {
  for (const extraDecks of [0, 2, 4]) {
    test(`${view} fits ${2 + extraDecks} teams and controller inside the 1280×720 panel-safe viewport`, () => {
      const points = studioPoints(extraDecks);
      const screen = { width: 1280, height: 720 };
      const frame = { width: 550, height: 370, centerX: 617, centerY: 387 };
      const camera = new PerspectiveCamera(
        38,
        screen.width / screen.height,
        0.1,
        500,
      );
      camera.setViewOffset(
        screen.width,
        screen.height,
        screen.width / 2 - frame.centerX,
        screen.height / 2 - frame.centerY,
        screen.width,
        screen.height,
      );
      const fit = fitSceneBounds(points, {
        direction: sceneViewDirections[view],
        fov: camera.fov,
        screenHeight: screen.height,
        width: frame.width,
        height: frame.height,
        near: camera.near,
      });
      camera.position.copy(fit.position);
      camera.lookAt(fit.target);
      camera.updateMatrixWorld();
      for (const point of points) {
        const projected = point.clone().project(camera);
        const x = (projected.x * 0.5 + 0.5) * screen.width;
        const y = (-projected.y * 0.5 + 0.5) * screen.height;
        assert.ok(
          Math.abs(x - frame.centerX) <= frame.width / 2,
          `${point.toArray()} overlaps a side panel`,
        );
        assert.ok(
          Math.abs(y - frame.centerY) <= frame.height / 2,
          `${point.toArray()} overlaps the caption or toolbar`,
        );
        assert.ok(
          projected.z > -1 && projected.z < 1,
          "Scene remains inside camera clipping planes",
        );
      }
      if (extraDecks)
        assert.ok(
          fit.target.z < 0,
          "The fit center moves toward actual rear team decks",
        );
    });
  }
}
test("the same full room refits a narrower resized viewport", () => {
  const points = studioPoints(2),
    common = {
      direction: sceneViewDirections.top,
      fov: 38,
      screenHeight: 720,
      height: 370,
    };
  const wide = fitSceneBounds(points, { ...common, width: 550 });
  const narrow = fitSceneBounds(points, { ...common, width: 260 });
  assert.ok(narrow.distance > wide.distance);
  assert.deepEqual(narrow.target.toArray(), wide.target.toArray());
});

const labelRect = (left = 0) => ({
  left,
  right: left + 80,
  top: 0,
  bottom: 35,
});
test("overview labels preserve selected and hovered targets even when they overlap", () => {
  const visible = visibleSceneLabels([
    { key: "worker", rect: labelRect(), priority: 3, pinned: false },
    { key: "selected", rect: labelRect(), priority: 3, pinned: true },
    { key: "hovered", rect: labelRect(), priority: 3, pinned: true },
  ]);
  assert.deepEqual([...visible], ["selected", "hovered"]);
});
test("overlapping station labels do not cover controller in a fitted room view", () => {
  const visible = visibleSceneLabels([
    { key: "worker", rect: labelRect(), priority: 3, pinned: false },
    { key: "controller", rect: labelRect(), priority: -1, pinned: false },
    { key: "architect", rect: labelRect(100), priority: 0, pinned: false },
  ]);
  assert.deepEqual([...visible], ["controller", "architect"]);
});
