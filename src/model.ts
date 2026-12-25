import clip from "polygon-clipping";
import { crosses, type Box, type Point } from "./outline.ts";

export type OpeningKind = "door" | "window" | "opening";
export type Opening = {
  id: string;
  kind: OpeningKind;
  // Index of the wall, counted clockwise from the first corner.
  edge: number;
  // Middle of the opening, as a fraction of the wall length.
  at: number;
  width: number;
  base: number;
  height: number;
};
export type Room = Box & {
  id: string;
  name: string;
  height: number;
  notes: string;
  recorded: boolean;
  shape?: Point[];
  openings?: Opening[];
};
export type Item = {
  id: string;
  kind: string;
  name: string;
  x: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  angle: number;
  base: number;
  group: string;
  hidden: boolean;
  color: string;
};
export type Layout = { name: string; items: Item[]; muted: string[] };
export type Axis = "Y" | "Z";
export type Metrics = {
  w: number;
  h: number;
  height: number;
  vertices: number;
};
export type IndexedFile = {
  id: string;
  name: string;
  type: "scan" | "photo" | "video" | "reference";
  room: string;
  size: number;
  notes: string;
  // Scans only
  axis?: Axis;
  scale?: number;
} & Partial<Metrics>;
export type Project = {
  version: 2;
  name: string;
  rooms: Room[];
  files: IndexedFile[];
  layouts: Layout[];
  // Index of the open layout, or -1 for the clean base.
  active: number;
  notes?: string;
  recorded?: boolean;
};
export type Edge = {
  index: number;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  length: number;
};
type Rooms = Pick<Project, "rooms">;
// The filming guide's index, which is also project format 1.
export type GuideEntry = { files: string[]; done: boolean; notes: string };
export type GuideRoom = GuideEntry & {
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  shape?: Point[];
  core?: number[];
};
export type GuideIndex = {
  version: 1;
  walk: GuideEntry;
  rooms: GuideRoom[];
};

export const presets: Record<string, [number, number, number]> = {
  Sofa: [2.05, 0.86, 0.82],
  Desk: [1.2, 0.6, 0.75],
  Bed: [1.52, 2.03, 0.55],
  Shelving: [0.8, 0.34, 1.8],
  Table: [1.4, 0.8, 0.75],
  Partition: [1.4, 0.1, 2.1],
  Custom: [0.6, 0.6, 0.6],
};
export const openingKinds: OpeningKind[] = ["door", "window", "opening"];
export const opening = (
  kind: OpeningKind,
  edge: number,
  at: number,
  width?: number,
): Opening => ({
  id: id(),
  kind,
  edge,
  at,
  width: width ?? (kind === "window" ? 1.2 : 0.85),
  base: kind === "window" ? 0.9 : 0,
  height: kind === "window" ? 1.2 : 2.05,
});
export const id = (): string => crypto.randomUUID();
export const newLayout = (name: string): Layout => ({
  name,
  items: [],
  muted: [],
});
export const home = (name: string): Project => ({
  version: 2,
  name,
  rooms: [],
  files: [],
  layouts: [newLayout("Layout 1")],
  active: 0,
});
export const room = (
  name: string,
  x: number,
  z: number,
  w: number,
  h: number,
): Room => ({
  id: id(),
  name,
  x,
  z,
  w,
  h,
  height: 2.6,
  notes: "",
  recorded: false,
});
const finishes: Record<string, string> = {
  Sofa: "#69978d",
  Bed: "#909fc2",
  Desk: "#d19967",
  Table: "#d19967",
  Partition: "#556c78",
};
export function piece(kind: string, x: number, z: number): Item {
  const [width, depth, height] = presets[kind];
  return {
    id: id(),
    kind,
    name: kind,
    x,
    z,
    width,
    height,
    depth,
    angle: 0,
    base: 0,
    group: kind === "Partition" ? "Dividers" : "Furniture",
    hidden: false,
    color: finishes[kind] || "#ba8565",
  };
}
export function example() {
  const d = home("Garden flat · Example");
  d.rooms = [
    room("Living room", 0, 0, 5, 4.4),
    room("Bedroom", 5, 0, 3.6, 4.4),
    room("Kitchen", 0, 4.4, 3.8, 2.8),
    room("Hall", 3.8, 4.4, 2.5, 2.8),
    room("Bath", 6.3, 4.4, 2.3, 2.8),
  ];
  d.rooms[0].openings = [opening("window", 0, 0.65, 1.8)];
  d.rooms[1].openings = [opening("window", 1, 0.62, 1.4)];
  d.rooms[2].openings = [opening("window", 3, 0.5)];
  d.rooms[3].openings = [
    opening("door", 0, 0.24),
    opening("door", 0, 0.74),
    opening("door", 1, 0.5, 0.75),
    opening("door", 2, 0.5, 0.95),
    opening("opening", 3, 0.5, 1.4),
  ];
  d.rooms[4].openings = [opening("window", 1, 0.5, 0.7)];
  d.layouts[0].name = "Everyday";
  d.layouts[0].items = [
    piece("Sofa", 1.72, 0.72),
    piece("Table", 1.72, 2.1),
    piece("Bed", 7.1, 1.36),
    piece("Desk", 7.7, 4.02),
    piece("Shelving", 1, 6.8),
    { ...piece("Shelving", 4.55, 1.55), angle: 90 },
  ];
  return d;
}
export const visible = (d: Project) => {
  const l = d.layouts[d.active];
  return l
    ? l.items.filter((i) => !i.hidden && !l.muted.includes(i.group))
    : [];
};
// Outlines run clockwise on the plan. A shape is stored as fractions of the room's
// width and depth, so resizing or moving a room keeps its corners and openings.
const square: Point[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
export const outline = (r: Room) =>
  (r.shape || square).map(([u, v]): Point => [r.x + u * r.w, r.z + v * r.h]);
const signedArea = (ring: Point[]) =>
  ring.reduce((sum, [x, z], i) => {
    const [a, b] = ring[(i + 1) % ring.length];
    return sum + x * b - a * z;
  }, 0) / 2;
export const ringArea = (ring: Point[]) => Math.abs(signedArea(ring));
export const area = (r: Room) => ringArea(outline(r));
export function shaped(r: Room, ring: Point[]) {
  if (String(ring[0]) === String(ring.at(-1))) ring = ring.slice(0, -1);
  if (signedArea(ring) < 0) ring = ring.toReversed();
  const xs = ring.map((v) => v[0]),
    zs = ring.map((v) => v[1]);
  r.x = round(Math.min(...xs));
  r.z = round(Math.min(...zs));
  r.w = round(Math.max(...xs) - r.x);
  r.h = round(Math.max(...zs) - r.z);
  const shape = ring.map(
    ([x, z]): Point => [
      Math.min(1, Math.max(0, (x - r.x) / r.w)),
      Math.min(1, Math.max(0, (z - r.z) / r.h)),
    ],
  );
  const plain =
    ring.length === 4 &&
    shape.every((v) => v.every((n) => Math.min(n, 1 - n) < 0.002));
  if (!plain) r.shape = shape;
  return r;
}
export function edges(r: Room): Edge[] {
  const ring = outline(r);
  return ring.map(([ax, az], index) => {
    const [bx, bz] = ring[(index + 1) % ring.length],
      length = Math.hypot(bx - ax, bz - az),
      dx = (bx - ax) / length,
      dz = (bz - az) / length;
    return { index, ax, az, dx, dz, nx: dz, nz: -dx, length };
  });
}
// Walls of other rooms that back onto this one, with the wall thickness between them.
export function facing(d: Rooms, r: Room, e: Edge) {
  const list: { room: Room; edge: Edge; gap: number; from: number }[] = [];
  for (const other of d.rooms)
    if (other !== r)
      for (const f of edges(other)) {
        const x = f.ax - e.ax,
          z = f.az - e.az,
          gap = x * e.nx + z * e.nz,
          to = x * e.dx + z * e.dz,
          from = to - f.length;
        if (
          f.dx * e.dx + f.dz * e.dz < -0.99 &&
          gap > -0.01 &&
          gap < 0.45 &&
          Math.min(to, e.length) - Math.max(from, 0) > 0.05
        )
          list.push({ room: other, edge: f, gap: Math.max(0, gap), from });
      }
  return list;
}
// Openings along a wall, including doors that belong to the room behind it.
export function holes(d: Rooms, r: Room, e: Edge) {
  const own = (r.openings || [])
    .filter((o) => o.edge === e.index)
    .map((o) => ({ o, mid: o.at * e.length }));
  const shared = facing(d, r, e).flatMap((f) =>
    (f.room.openings || [])
      .filter((o) => o.edge === f.edge.index)
      .map((o) => ({ o, mid: f.from + (1 - o.at) * f.edge.length })),
  );
  return [...own, ...shared]
    .map(({ o, mid }) => ({
      a: Math.max(0, mid - o.width / 2),
      b: Math.min(e.length, mid + o.width / 2),
      base: o.base,
      top: o.base + o.height,
    }))
    .filter((v) => v.b > v.a);
}
// Largest rectangle inside a room, for labels, camera stops and new furniture.
export function core(r: Room): Box {
  if (!r.shape) return { x: r.x, z: r.z, w: r.w, h: r.h };
  const ring = outline(r),
    walls = edges(r),
    slanted = walls.some(
      (e) => Math.min(Math.abs(e.dx), Math.abs(e.dz)) > 0.01,
    ),
    // Corners are enough for square rooms. Angled walls need stops in between.
    stops = (i: 0 | 1, from: number, size: number) =>
      [
        ...new Set([
          ...ring.map((v) => round(v[i])),
          ...(slanted
            ? Array.from({ length: 13 }, (_, k) =>
                round(from + (k * size) / 12),
              )
            : []),
        ]),
      ].sort((a, b) => a - b),
    xs = stops(0, r.x, r.w),
    zs = stops(1, r.z, r.h),
    contains = (x: number, z: number) =>
      ring.reduce((inside, [ax, az], i) => {
        const [bx, bz] = ring[(i + 1) % ring.length];
        return az > z !== bz > z && x < ax + ((z - az) * (bx - ax)) / (bz - az)
          ? !inside
          : inside;
      }, false);
  let best = { x: r.x, z: r.z, w: 0, h: 0 };
  xs.forEach((x, i) =>
    xs.slice(i + 1).forEach((right) =>
      zs.forEach((z, j) =>
        zs.slice(j + 1).forEach((bottom) => {
          const box = { x, z, w: right - x, h: bottom - z };
          if (
            box.w * box.h > best.w * best.h &&
            contains(x + box.w / 2, z + box.h / 2) &&
            !walls.some((e) =>
              crosses(
                e.ax,
                e.az,
                e.ax + e.dx * e.length,
                e.az + e.dz * e.length,
                // Rounded stops may sit half a millimetre over a wall.
                {
                  x: x + 0.001,
                  z: z + 0.001,
                  w: box.w - 0.002,
                  h: box.h - 0.002,
                },
              ),
            )
          )
            best = box;
        }),
      ),
    ),
  );
  return best;
}
function footprint(i: Item): Point[][] {
  const a = (i.angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return [
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(
      ([x, z]): Point => [
        i.x + (x * i.width * c + z * i.depth * s) / 2,
        i.z + (z * i.depth * c - x * i.width * s) / 2,
      ],
    ),
  ];
}
export function issues(d: Project, i: Item) {
  const p = footprint(i),
    list: string[] = [];
  const host = d.rooms.find((r) => !clip.difference(p, [outline(r)]).length);
  if (!host) list.push("Across a wall or outside a room");
  else if (i.base + i.height > host.height) list.push("Above ceiling");
  for (const f of visible(d))
    if (
      f !== i &&
      i.base < f.base + f.height &&
      f.base < i.base + i.height &&
      clip.intersection(p, footprint(f)).length
    )
      list.push("Overlaps " + f.name);
  return list;
}
export function bounds(rooms: Room[]): Box {
  const x = Math.min(...rooms.map((r) => r.x)),
    z = Math.min(...rooms.map((r) => r.z));
  return {
    x,
    z,
    w: Math.max(...rooms.map((r) => r.x + r.w)) - x,
    h: Math.max(...rooms.map((r) => r.z + r.h)) - z,
  };
}
export const round = (n: number) => Math.round(n * 1000) / 1000;
// Projects come from files, so every field is checked whatever its type says.
export function validate(d: Project): Project {
  const check = (v: unknown, msg = "Invalid Housing Kit project.") => {
    if (!v) throw Error(msg);
  };
  const name = (v: unknown) =>
    typeof v === "string" && v.trim() && v.length <= 120;
  const ids = new Set<string>();
  function unique(o: { id: string; name: string }, limit = 120) {
    check(
      typeof o.id === "string" &&
        /^[a-zA-Z0-9-]{1,64}$/.test(o.id) &&
        !ids.has(o.id) &&
        typeof o.name === "string" &&
        o.name.trim() &&
        o.name.length <= limit,
    );
    ids.add(o.id);
  }
  const pos = (o: { x: number; z: number }) =>
    [o.x, o.z].every((v) => Number.isFinite(v) && Math.abs(v) <= 10000);
  const dim = (...values: number[]) =>
    values.every((v) => Number.isFinite(v) && v >= 0.001 && v <= 1000);
  check(
    d.version === 2 &&
      name(d.name) &&
      Array.isArray(d.rooms) &&
      d.rooms.length <= 100 &&
      Array.isArray(d.layouts) &&
      Array.isArray(d.files) &&
      Number.isInteger(d.active) &&
      d.active >= -1 &&
      d.active < d.layouts.length,
  );
  for (const [j, r] of d.rooms.entries()) {
    unique(r);
    check(
      r.name.length <= 48 &&
        !d.rooms.slice(0, j).some((a) => a.name === r.name),
      "Use a unique room name of up to 48 characters.",
    );
    check(
      r.w >= 0.1 &&
        r.h >= 0.1 &&
        typeof r.recorded === "boolean" &&
        r.notes?.length <= 800,
      "Use walls of at least 10 cm and notes of up to 800 characters.",
    );
    check(
      pos(r) && dim(r.w, r.h, r.height) && typeof r.notes === "string",
      "Check room measurements.",
    );
    check(
      r.shape === undefined ||
        (Array.isArray(r.shape) &&
          r.shape.length > 2 &&
          r.shape.length <= 200 &&
          r.shape.every(
            (v) =>
              Array.isArray(v) &&
              v.length === 2 &&
              v.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
          ) &&
          signedArea(r.shape) > 0.01 &&
          edges(r).every((e) => e.length > 0)),
      "Invalid room shape.",
    );
    for (const a of d.rooms.slice(0, j))
      check(
        Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x) < 0.0001 ||
          Math.min(a.z + a.h, r.z + r.h) - Math.max(a.z, r.z) < 0.0001 ||
          ((a.shape || r.shape) &&
            clip
              .intersection([outline(a)], [outline(r)])
              .reduce((sum, v) => sum + ringArea(v[0]), 0) < 0.02),
        "Rooms overlap. Adjust the left or top offset.",
      );
    check(r.openings === undefined || Array.isArray(r.openings));
    const walls = edges(r);
    for (const o of r.openings || []) {
      check(
        typeof o.id === "string" &&
          /^[a-zA-Z0-9-]{1,64}$/.test(o.id) &&
          !ids.has(o.id) &&
          openingKinds.includes(o.kind) &&
          Number.isInteger(o.edge) &&
          walls[o.edge] &&
          Number.isFinite(o.at) &&
          Number.isFinite(o.base) &&
          o.base >= 0 &&
          dim(o.width, o.height),
        "Check door and window dimensions.",
      );
      ids.add(o.id);
      const mid = o.at * walls[o.edge].length;
      check(
        mid - o.width / 2 > -0.005 &&
          mid + o.width / 2 < walls[o.edge].length + 0.005 &&
          o.base + o.height < r.height + 0.005,
        `A ${o.kind} does not fit its wall in ${r.name}.`,
      );
    }
  }
  for (const f of d.files) {
    unique(f, 1024);
    check(
      (!f.room || d.rooms.some((r) => r.id === f.room)) &&
        typeof f.notes === "string" &&
        ["scan", "photo", "video", "reference"].includes(f.type) &&
        Number.isSafeInteger(f.size) &&
        f.size >= 0,
    );
    if (f.type === "scan")
      check(
        ["Y", "Z"].includes(f.axis!) &&
          [1, 0.001, 0.01, 0.3048, 0.0254].includes(f.scale!) &&
          [f.w, f.h, f.height].every((n) => Number.isFinite(n) && n! >= 0),
      );
  }
  for (const l of d.layouts) {
    check(
      name(l.name) &&
        Array.isArray(l.items) &&
        Array.isArray(l.muted) &&
        l.muted.every(name),
    );
    for (const i of l.items) {
      unique(i);
      check(
        pos(i) &&
          dim(i.width, i.height, i.depth) &&
          name(i.group) &&
          typeof i.kind === "string" &&
          Object.hasOwn(presets, i.kind) &&
          Number.isFinite(i.angle) &&
          Number.isFinite(i.base) &&
          i.base >= 0 &&
          typeof i.color === "string" &&
          /^#[a-f\d]{6}$/i.test(i.color),
        "Check item dimensions and name.",
      );
    }
  }
  return d;
}
export function readProject(d: Project | GuideIndex): Project {
  if (d.version === 1) {
    const p = home("Imported guide");
    function refs(v: GuideEntry, key: string) {
      for (const name of v.files)
        p.files.push({
          id: id(),
          name,
          type: "reference",
          room: key,
          size: 0,
          notes: "",
        });
    }
    refs(d.walk, "");
    p.notes = d.walk.notes;
    p.recorded = d.walk.done;
    p.rooms = d.rooms.map((r) => {
      const a = room(r.title, r.x, r.y, r.w, r.h);
      if (r.shape) a.shape = r.shape;
      a.notes = r.notes;
      a.recorded = r.done;
      refs(r, a.id);
      return a;
    });
    return validate(p);
  }
  return validate(d);
}
