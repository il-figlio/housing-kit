// Pure geometry for room outlines that are not square to the scan.
// Rings run clockwise on the plan (z points down), so the room is on the right.

// A corner on the plan, as [x, z].
export type Point = [number, number];
export type Box = { x: number; z: number; w: number; h: number };
// A directed line, or one step along a cell boundary.
export type Line = { x: number; z: number; dx: number; dz: number };
type Spot = { x: number; z: number };

// Walk the outer boundary of a filled cell mask as a closed list of corners.
export function trace(mask: Uint8Array, w: number, h: number): Line[] {
  const at = (x: number, z: number) =>
      x >= 0 && z >= 0 && x < w && z < h && mask[z * w + x],
    from = new Map<number, Line[]>(),
    add = (x: number, z: number, dx: number, dz: number) => {
      const key = z * (w + 1) + x;
      if (!from.has(key)) from.set(key, []);
      from.get(key)!.push({ x, z, dx, dz });
    };
  for (let z = 0; z < h; z++)
    for (let x = 0; x < w; x++) {
      if (!at(x, z)) continue;
      if (!at(x, z - 1)) add(x, z, 1, 0);
      if (!at(x + 1, z)) add(x + 1, z, 0, 1);
      if (!at(x, z + 1)) add(x + 1, z + 1, -1, 0);
      if (!at(x - 1, z)) add(x, z + 1, 0, -1);
    }
  let best: Line[] = [];
  for (const starts of from.values())
    while (starts.length) {
      const ring: Line[] = [];
      let e = starts.pop();
      while (e) {
        ring.push(e);
        const { dx, dz } = e,
          next: Line[] = from.get((e.z + dz) * (w + 1) + e.x + dx)!,
          // Where two cells only touch at a corner, stay with the current one.
          turn = next.findIndex((n) => n.dx === -dz && n.dz === dx);
        e = next.splice(Math.max(0, turn), 1)[0];
      }
      if (ring.length > best.length) best = ring;
    }
  return best;
}

// Douglas-Peucker on a closed ring. Returns the corner indexes that remain.
export function corners(ring: Spot[], tolerance: number) {
  const n = ring.length,
    keep = new Set<number>();
  const far = ring.reduce(
    (best, p, i) =>
      Math.hypot(p.x - ring[0].x, p.z - ring[0].z) >
      Math.hypot(ring[best].x - ring[0].x, ring[best].z - ring[0].z)
        ? i
        : best,
    0,
  );
  const stack = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!,
      p = ring[a],
      q = ring[b % n],
      length = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    keep.add(a);
    let worst = tolerance,
      split = -1;
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs(
        ((ring[i].x - p.x) * (q.z - p.z) - (ring[i].z - p.z) * (q.x - p.x)) /
          length,
      );
      if (off > worst) {
        worst = off;
        split = i;
      }
    }
    if (split > 0) stack.push([a, split], [split, b]);
  }
  return [...keep].sort((a, b) => a - b);
}

// Best straight line through points, directed from the first to the last.
export function fit(points: Spot[]): Line {
  const n = points.length,
    x = points.reduce((t, p) => t + p.x, 0) / n,
    z = points.reduce((t, p) => t + p.z, 0) / n;
  let xx = 0,
    zz = 0,
    xz = 0;
  for (const p of points) {
    xx += (p.x - x) ** 2;
    zz += (p.z - z) ** 2;
    xz += (p.x - x) * (p.z - z);
  }
  const angle = Math.atan2(2 * xz, xx - zz) / 2,
    first = points[0],
    last = points[n - 1];
  let dx = Math.cos(angle),
    dz = Math.sin(angle);
  if ((last.x - first.x) * dx + (last.z - first.z) * dz < 0) {
    dx = -dx;
    dz = -dz;
  }
  return { x, z, dx, dz };
}

// Signed distance from a directed line. Positive is outside the room.
export const outside = (l: Line, x: number, z: number) =>
  (x - l.x) * l.dz - (z - l.z) * l.dx;

// Cut a convex polygon along a line into its [inner, outer] parts.
export function cut(poly: Point[], line: Line) {
  const parts: [Point[], Point[]] = [[], []],
    tidy = (n: number) => Math.round(n * 1e6) / 1e6;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length],
      a = outside(line, ...p),
      b = outside(line, ...q);
    if (a <= 0) parts[0].push(p);
    if (a >= 0) parts[1].push(p);
    if (a * b < 0) {
      const t = a / (a - b),
        v: Point = [
          tidy(p[0] + t * (q[0] - p[0])),
          tidy(p[1] + t * (q[1] - p[1])),
        ];
      parts[0].push(v);
      parts[1].push(v);
    }
  });
  return parts;
}

// Does the segment from (ax, az) to (bx, bz) pass through the inside of a box?
export function crosses(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  box: Box,
) {
  let from = 0,
    to = 1;
  for (const [p, d, low, high] of [
    [ax, bx - ax, box.x, box.x + box.w],
    [az, bz - az, box.z, box.z + box.h],
  ]) {
    if (Math.abs(d) < 1e-9) {
      if (p <= low + 1e-6 || p >= high - 1e-6) return false;
      continue;
    }
    const a = (low + 1e-6 - p) / d,
      b = (high - 1e-6 - p) / d;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return to > from;
}

// Remove corners that do not bend the outline by more than 4 mm.
export function straighten(ring: Point[]) {
  const out = ring.slice(0, -1);
  for (let i = 0; i < out.length && out.length > 3; i++) {
    const p = out.at(i - 1)!,
      v = out[i],
      q = out[(i + 1) % out.length],
      length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (
      length &&
      Math.abs((v[0] - p[0]) * (q[1] - p[1]) - (v[1] - p[1]) * (q[0] - p[0])) /
        length <
        0.004
    ) {
      out.splice(i, 1);
      i = -1;
    }
  }
  return out;
}
