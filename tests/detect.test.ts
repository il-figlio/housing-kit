import assert from "node:assert/strict";
import test from "node:test";
import { reconstruct } from "../src/detect.ts";
import {
  area,
  core,
  edges,
  home,
  outline,
  readProject,
  ringArea,
  validate,
  type Room,
} from "../src/model.ts";
import type { Point } from "../src/outline.ts";
import { plan } from "../src/plan.ts";
import { roomScan, type Hole } from "../src/samples.ts";

const project = (rooms: Room[]) => validate({ ...home("Test"), rooms });
const TAU = Math.PI * 2;

// Compare shapes in whichever quarter turn detection settled on.
function matches(room: Room, ring: Point[], slack: number) {
  const found = outline(room);
  assert.equal(found.length, ring.length, JSON.stringify(found));
  const lengths = (r: Point[]) =>
      r.map((p, i) => {
        const q = r[(i + 1) % r.length];
        return Math.hypot(q[0] - p[0], q[1] - p[1]);
      }),
    bends = (r: Point[]) =>
      r.map((p, i) => {
        const a = r.at(i - 1)!,
          b = r[(i + 1) % r.length],
          turn =
            Math.atan2(b[1] - p[1], b[0] - p[0]) -
            Math.atan2(p[1] - a[1], p[0] - a[0]);
        return ((((turn + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
      });
  const [fl, fb, el, eb] = [
    lengths(found),
    bends(found),
    lengths(ring),
    bends(ring),
  ];
  const errors = ring.map((_, k) =>
    Math.max(
      ...ring.map((_, i) => {
        const j = (i + k) % ring.length;
        return Math.max(
          Math.abs(fl[j] - el[i]) / slack,
          Math.abs(fb[j] - eb[i]) / 0.05,
        );
      }),
    ),
  );
  assert.ok(
    Math.min(...errors) < 1,
    `${JSON.stringify(found)} does not match ${JSON.stringify(ring)}`,
  );
}

const chamfer = (degrees: number, length: number): Point[] => {
  const dx = Math.sin((degrees * Math.PI) / 180) * length,
    dz = Math.cos((degrees * Math.PI) / 180) * length;
  return [
    [0, 0],
    [4, 0],
    [4, 3.4 - dz],
    [4 - dx, 3.4],
    [0, 3.4],
  ];
};
for (const [degrees, length] of [
  [15, 1.6],
  [22, 0.8],
  [30, 1.4],
  [45, 1],
  [60, 1.2],
  [72, 1.4],
])
  test(`keeps a wall ${degrees} degrees off square`, () => {
    const ring = chamfer(degrees, length),
      { rooms } = reconstruct(roomScan(ring));
    assert.equal(rooms.length, 1);
    matches(rooms[0], ring, 0.08);
    assert.ok(Math.abs(area(rooms[0]) - ringArea(ring)) < 0.15);
    project(rooms);
  });

test("keeps a corridor that widens along an angled wall", () => {
  const ring: Point[] = [
    [0, 0],
    [1.6, 0],
    [1.6, 1.7],
    [2.2, 2.7],
    [2.2, 5],
    [0, 5],
  ];
  for (const turn of [0, 17, 33]) {
    const { rooms } = reconstruct(roomScan(ring, {}, turn));
    matches(rooms[0], ring, 0.1);
  }
});

test("keeps a four-sided room with one angled wall", () => {
  const ring: Point[] = [
      [0, 0],
      [4, 0],
      [3, 3],
      [0, 3],
    ],
    { rooms } = reconstruct(roomScan(ring));
  matches(rooms[0], ring, 0.08);
});

test("adds no angled walls to square rooms at any scan heading", () => {
  const ring: Point[] = [
    [0, 0],
    [4.2, 0],
    [4.2, 2],
    [3, 2],
    [3, 3.6],
    [0, 3.6],
  ];
  for (const turn of [0, 8, 23, 44, 71]) {
    const { rooms } = reconstruct(roomScan(ring, {}, turn));
    for (const e of edges(rooms[0]))
      assert.ok(Math.min(Math.abs(e.dx), Math.abs(e.dz)) < 1e-6);
    matches(rooms[0], ring, 0.06);
  }
});

test("finds a window and a door in angled walls", () => {
  const ring = chamfer(30, 2.4);
  const cases: [Hole, string, number][] = [
    [[0.5, 1.7, 0.9, 2], "window", 1.2],
    [[1.2, 2.05, -1, 2.05], "door", 0.85],
  ];
  for (const [hole, kind, width] of cases) {
    const { rooms } = reconstruct(roomScan(ring, { 2: [hole] })),
      [found, ...rest] = rooms[0].openings;
    assert.deepEqual(rest, []);
    assert.equal(found.kind, kind);
    assert.ok(Math.abs(found.width - width) < 0.05, String(found.width));
    const e = edges(rooms[0])[found.edge];
    assert.ok(Math.min(Math.abs(e.dx), Math.abs(e.dz)) > 0.4);
    assert.ok(
      Math.abs(found.at * e.length - (hole[0] + hole[1]) / 2) < 0.08,
      String(found.at * e.length),
    );
  }
});

test("places labels and furniture inside an angled room", () => {
  const [r] = reconstruct(
      roomScan([
        [0, 0],
        [4, 0],
        [3, 3],
        [0, 3],
      ]),
    ).rooms,
    c = core(r);
  assert.ok(c.w * c.h > area(r) * 0.6);
  assert.match(
    plan(project([r])),
    /<polygon points="(?:[^" ]+ ){3}[^" ]+" fill="none"/,
  );
});

test("rejects a project whose shape is not an outline", () => {
  const d = project(reconstruct(roomScan(chamfer(45, 1))).rooms);
  const shapes: Point[][] = [
    [
      [0, 0],
      [1, 1],
    ],
    [
      [0, 0],
      [2, 0],
      [1, 1],
    ],
  ];
  for (const shape of shapes) {
    const copy = structuredClone(d);
    copy.rooms[0].shape = shape;
    assert.throws(() => readProject(copy), /Invalid room shape/);
  }
});
