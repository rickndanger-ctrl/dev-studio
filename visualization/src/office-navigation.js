// Walking geometry for the authored build_office.py room, in Three's X/Z plane.
// These are conservative fixture bounds, NOT pedestrian-inflated obstacles.
// Rugs, floor finishes, pendant cords and high window signs are walkable below.
// The break controller adds the current cubicles/JEV chairs and body clearance.
const rectangle = (id, minX, maxX, minZ, maxZ) => ({
  id,
  minX,
  maxX,
  minZ,
  maxZ,
});

const plants = [
  ["rear-left-monstera", -15.6, -16, 1.25],
  ["rear-right-monstera", 15.6, -16, 1.2],
  ["side-left-fern", -15.5, -6.9, 1.1],
  ["side-right-fern", 15.5, -6.9, 1.0],
  ["entry-left-fern", -14.6, 10.7, 1.3],
  ["entry-right-fern", 14.6, 10.7, 1.3],
  ["coffee-plant", 2.3, -15.6, 0.75],
  ["lounge-plant", -2.0, -5.4, 0.9],
  ["controller-fern", 2.7, 9.9, 0.85],
].map(([id, x, z, scale]) => {
  // Leaf tips extend .38m from the stalk and leaves another .25m.
  const extent = 0.64 * scale;
  return rectangle(id, x - extent, x + extent, z - extent, z + extent);
});

export const residentNooks = [
  { id: "alpha", position: [-14.75, 0.04, 7], accent: 0xb8785e, floorSide: 1 },
  { id: "beta", position: [14.75, 0.04, 7], accent: 0x738b79, floorSide: -1 },
];

export const officeNavigation = {
  // Inside the low side walls, rear brick sill and supported front floor edge.
  bounds: { minX: -16.2, maxX: 16.2, minZ: -17.1, maxZ: 12.45 },
  obstacles: [
    rectangle("coffee-bar", -2.2, 2.2, -16.39, -15.21),
    rectangle("cafe-table", -0.85, 0.85, -11.35, -9.65),
    rectangle("cafe-stool-left", -1.59, -0.91, -10.84, -10.16),
    rectangle("cafe-stool-right", 0.91, 1.59, -10.84, -10.16),
    rectangle("lounge-sofa", -1.7, 1.7, -4.89, -3.41),
    rectangle("lounge-table", -1.2, 1.2, -2.89, -1.71),
    rectangle("beanbag", 0.32, 1.84, -0.53, 1.23),
    rectangle("sleeping-cat", -1.9, -0.91, -0.55, 0.13),
    rectangle("controller-desk", -1.5, 1.5, 8.95, 10.35),
    rectangle("controller-chair", -0.45, 0.45, 7.8, 8.7),
    rectangle("storage-bench-left", -11.55, -6.45, 9.11, 9.98),
    rectangle("storage-bench-right", 6.45, 11.55, 9.11, 9.98),
    rectangle("noticeboard", -14.88, -13.12, -8.05, -7.9),
    ...plants,
    ...residentNooks.map(({ id, position: [x, , z], floorSide }) =>
      rectangle(
        `${id}-resident-cot`,
        x - (floorSide < 0 ? 1.65 : 0.7),
        x + (floorSide > 0 ? 1.65 : 0.7),
        z - 1.28,
        z + 1.28,
      ),
    ),
  ],
  // Standing places, not seats: all clear the fixtures by more than a .43m body
  // radius. Heading 0 faces +Z; turn toward the real bar/table, not the camera.
  spots: [
    {
      id: "espresso-left",
      kind: "coffee",
      position: [-0.85, 0.04, -14.45],
      heading: Math.PI,
    },
    {
      id: "espresso-right",
      kind: "coffee",
      position: [0.75, 0.04, -14.45],
      heading: Math.PI,
    },
    {
      id: "cafe-chat",
      kind: "coffee",
      position: [0, 0.04, -12.1],
      heading: 0,
    },
    {
      id: "lounge-left",
      kind: "lounge",
      position: [-1.95, 0.04, -2.3],
      heading: Math.PI / 2,
    },
    {
      id: "lounge-right",
      kind: "lounge",
      position: [2.0, 0.04, -2.1],
      heading: -Math.PI / 2,
    },
  ],
};
