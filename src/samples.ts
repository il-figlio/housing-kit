import type { Point } from "./outline.ts";

// A hole in a wall: from and to along it, then sill and top.
export type Hole = [number, number, number, number];
type Pen = {
  flat: (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y: number,
    skip?: (x: number, z: number) => boolean,
  ) => void;
  wall: (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    height: number,
    holes?: Hole[],
  ) => void;
};
// Invented point clouds with known dimensions, turned 17 degrees off the axes
// with about 1 cm of noise.
export function cloud(draw: (pen: Pen) => void, turn = 17) {
  const points: number[] = [];
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const noise = () => (random() + random() + random() - 1.5) * 0.013;
  const c = Math.cos((turn * Math.PI) / 180),
    s = Math.sin((turn * Math.PI) / 180);
  function add(x: number, y: number, z: number) {
    x += noise();
    y += noise();
    z += noise();
    points.push(x * c - z * s + 3, y - 1.4, x * s + z * c - 2);
  }
  const STEP = 0.025;
  const flat: Pen["flat"] = (x0, z0, x1, z1, y, skip = () => false) => {
    for (let x = x0; x <= x1; x += STEP)
      for (let z = z0; z <= z1; z += STEP) if (!skip(x, z)) add(x, y, z);
  };
  // Vertical wall from a to b.
  const wall: Pen["wall"] = (ax, az, bx, bz, height, holes = []) => {
    const length = Math.hypot(bx - ax, bz - az);
    for (let u = 0; u <= length; u += STEP)
      for (let y = 0; y <= height; y += STEP)
        if (
          !holes.some(
            ([a, b, low, high]) => u > a && u < b && y > low && y < high,
          )
        )
          add(ax + ((bx - ax) * u) / length, y, az + ((bz - az) * u) / length);
  };
  draw({ flat, wall });
  return Float32Array.from(points);
}

// One empty room from clockwise corners. holes[i] belongs to the wall that
// starts at corner i.
export const roomScan = (
  ring: Point[],
  holes: Record<number, Hole[]> = {},
  turn?: number,
) =>
  cloud(({ flat, wall }) => {
    const xs = ring.map((v) => v[0]),
      zs = ring.map((v) => v[1]),
      beyond = (x: number, z: number) =>
        !ring.reduce((inside, [ax, az], i) => {
          const [bx, bz] = ring[(i + 1) % ring.length];
          return az > z !== bz > z &&
            x < ax + ((z - az) * (bx - ax)) / (bz - az)
            ? !inside
            : inside;
        }, false);
    for (const y of [0, 2.6])
      flat(
        Math.min(...xs),
        Math.min(...zs),
        Math.max(...xs),
        Math.max(...zs),
        y,
        beyond,
      );
    ring.forEach((a, i) =>
      wall(...a, ...ring[(i + 1) % ring.length], 2.6, holes[i]),
    );
  }, turn);

// Two furnished rooms: an L-shaped living room and a bedroom with an angled wall.
export const furnished = () =>
  cloud(({ flat, wall }) => {
    function block(
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      height: number,
    ) {
      wall(x0, z0, x1, z0, height);
      wall(x1, z0, x1, z1, height);
      wall(x0, z1, x1, z1, height);
      flat(x0, z0, x1, z1, height);
    }
    const wardrobe = (x: number, z: number) => x < 0.6 && z > 1 && z < 2.1,
      notch = (x: number, z: number) => x > 3 && z > 2.5,
      angle = (x: number, z: number) => x - 8.32 > (1.3 - z) * 0.75;
    // Living room: 5 x 4 m with a 2 x 1.5 m corner missing
    flat(0, 0, 5, 4, 0, (x, z) => notch(x, z) || wardrobe(x, z));
    flat(0, 0, 5, 4, 2.6, notch);
    wall(0, 0, 5, 0, 2.6);
    wall(5, 0, 5, 2.5, 2.6, [[0.6, 1.42, -1, 2.04]]); // open door
    wall(3, 2.5, 5, 2.5, 2.6);
    wall(3, 2.5, 3, 4, 2.6);
    wall(0, 4, 3, 4, 2.6, [[0.8, 2.3, 0.9, 2.1]]); // window
    wall(0, 0, 0, 4, 2.6, [[1, 2.1, -1, 2.1]]); // hidden by the wardrobe
    block(0.02, 1, 0.6, 2.1, 2.1);
    block(1.6, 0.05, 3.6, 0.9, 0.8); // sofa
    // Bedroom behind a 12 cm wall, with a lower ceiling
    flat(5.12, 0, 8.32, 2.5, 0, angle);
    flat(5.12, 0, 8.32, 2.5, 2.4, angle);
    wall(5.12, 0, 5.12, 2.5, 2.4, [[0.6, 1.42, -1, 2.04]]);
    wall(5.12, 0, 8.32, 0, 2.4, [[1.5, 2.4, -1, 2]]);
    wall(6.62, -0.06, 7.52, -0.06, 2); // closed door, set back 6 cm
    wall(8.32, 0, 8.32, 1.3, 2.4);
    wall(8.32, 1.3, 7.42, 2.5, 2.4, [[0.4, 1.1, 0.9, 1.9]]); // angled, window
    wall(5.12, 2.5, 7.42, 2.5, 2.4);
  });

export function ply(points: Float32Array<ArrayBuffer>) {
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${points.length / 3}\nproperty float x\nproperty float y\nproperty float z\nend_header\n`;
  return Buffer.concat([Buffer.from(header), Buffer.from(points.buffer)]);
}

// Known answers for `housing-kit check`.
type Case = {
  id: string;
  scan: () => Float32Array<ArrayBuffer>;
  rings: Point[][];
  angled: number;
  doors: number;
  windows: number;
};
type OneRoom = Omit<Case, "scan" | "rings"> & {
  ring: Point[];
  holes: Record<number, Hole[]>;
};
const single: OneRoom[] = [
  {
    id: "square-room",
    ring: [
      [0, 0],
      [4.2, 0],
      [4.2, 3.6],
      [0, 3.6],
    ],
    holes: { 1: [[1, 1.85, -1, 2.05]], 2: [[1.2, 2.6, 0.9, 2.1]] },
    doors: 1,
    windows: 1,
    angled: 0,
  },
  {
    id: "angled-hall",
    ring: [
      [0, 0],
      [1.6, 0],
      [1.6, 1.7],
      [2.2, 2.7],
      [2.2, 5],
      [0, 5],
    ],
    holes: { 4: [[0.3, 1.15, -1, 2.05]] },
    doors: 1,
    windows: 0,
    angled: 1,
  },
  {
    id: "sharp-corner",
    ring: [
      [0, 0],
      [4, 0],
      [3, 3],
      [0, 3],
    ],
    holes: { 1: [[1, 2.2, 0.9, 2]] },
    doors: 0,
    windows: 1,
    angled: 1,
  },
];
export const cases: Case[] = [
  {
    id: "furnished-home",
    scan: furnished,
    rings: [
      [
        [0, 0],
        [5, 0],
        [5, 2.5],
        [3, 2.5],
        [3, 4],
        [0, 4],
      ],
      [
        [5.12, 0],
        [8.32, 0],
        [8.32, 1.3],
        [7.42, 2.5],
        [5.12, 2.5],
      ],
    ],
    angled: 1,
    doors: 2,
    windows: 2,
  },
  ...single.map(({ ring, holes, ...c }) => ({
    ...c,
    rings: [ring],
    scan: () => roomScan(ring, holes),
  })),
];
