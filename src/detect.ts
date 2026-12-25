import * as T from "three";
import clip, { type MultiPolygon } from "polygon-clipping";
import {
  id,
  room,
  round,
  edges,
  facing,
  shaped,
  ringArea,
  type Edge,
  type Opening,
  type OpeningKind,
  type Room,
} from "./model.ts";
import {
  trace,
  corners,
  fit,
  outside,
  cut,
  crosses,
  straighten,
  type Line,
  type Point,
} from "./outline.ts";
import type { Shape } from "./scene.ts";

export type DetectedRoom = Room & { openings: Opening[] };
// A straight wall square to the scan: its mask column, strength and measured place.
type Straight = { i: number; v: number; at: number };
// An angled wall in mask cells and in metres, with the outline steps it covers.
type Slant = { cell: Line; line: Line; spans: [Line, Line][] };
type Draft = {
  key: number;
  w: number;
  h: number;
  mask: Uint8Array;
  xs: Straight[];
  zs: Straight[];
  slants: Slant[];
  poly: MultiPolygon;
  size: number;
};

// Reads a gravity-aligned scan as points and finds rooms from the strip of wall
// just below the ceiling. Door and window headers close that strip and most
// furniture stays under it, so rooms separate even in a furnished scan.
const CELL = 0.05,
  LIMIT = 3e6;

// Spread points evenly over surfaces so large, flat triangles count like dense ones.
export function samples(group: T.Object3D) {
  group.updateMatrixWorld(true);
  const parts: (Shape & { geometry: T.BufferGeometry })[] = [];
  group.traverse((o: Shape) => {
    const { geometry } = o;
    if (geometry?.attributes.position && (o.isMesh || o.isPoints))
      parts.push(Object.assign(o, { geometry }));
  });
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    cross = new T.Vector3();
  function triangles(fn: (size: number) => void) {
    for (const o of parts) {
      if (!o.isMesh) continue;
      const { index, attributes } = o.geometry,
        count = (index || attributes.position).count;
      for (let i = 0; i + 2 < count; i += 3) {
        [a, b, c].forEach((v, j) =>
          v
            .fromBufferAttribute(
              attributes.position,
              index ? index.getX(i + j) : i + j,
            )
            .applyMatrix4(o.matrixWorld),
        );
        b.sub(a);
        c.sub(a);
        const size = cross.crossVectors(b, c).length() / 2;
        if (size > 0 && Number.isFinite(size)) fn(size);
      }
    }
  }
  let surface = 0,
    faces = 0,
    points = 0;
  triangles((size) => {
    surface += size;
    faces++;
  });
  for (const o of parts)
    if (o.isPoints) points += o.geometry.attributes.position.count;
  const each = Math.max(0.0004, surface / LIMIT),
    skip = Math.max(1, Math.ceil(faces / LIMIT)),
    stride = Math.max(1, Math.ceil(points / LIMIT)),
    out: number[] = [];
  let seed = 0,
    face = 0;
  triangles((size) => {
    if (face++ % skip) return;
    for (let k = Math.ceil(size / each); k > 0; k--) {
      seed++;
      let u = (seed * 0.7548776662466927) % 1,
        v = (seed * 0.5698402909980532) % 1;
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      out.push(
        a.x + u * b.x + v * c.x,
        a.y + u * b.y + v * c.y,
        a.z + u * b.z + v * c.z,
      );
    }
  });
  for (const o of parts)
    if (o.isPoints)
      for (let i = 0; i < o.geometry.attributes.position.count; i += stride) {
        a.fromBufferAttribute(o.geometry.attributes.position, i).applyMatrix4(
          o.matrixWorld,
        );
        if (Number.isFinite(a.x + a.y + a.z)) out.push(a.x, a.y, a.z);
      }
  return Float32Array.from(out);
}

const smooth = (h: number[]) =>
  h.map((v, i) => (h[i - 1] || 0) + v + (h[i + 1] || 0));
function peaks(h: number[], share: number) {
  const s = smooth(h),
    limit = s.reduce((a, b) => Math.max(a, b), 0) * share,
    list: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (!s[i] || s[i] < limit) continue;
    let best = i;
    for (; i < s.length && s[i] && s[i] >= limit; i++)
      if (s[i] > s[best]) best = i;
    list.push(best);
  }
  return list;
}
function percentile(values: number[], q: number) {
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * q))];
}

function levels(p: Float32Array) {
  const n = p.length / 3;
  let low = Infinity,
    high = -Infinity;
  for (let i = 1; i < p.length; i += 3) {
    low = Math.min(low, p[i]);
    high = Math.max(high, p[i]);
  }
  const fail = (height: number) => {
    throw Error(
      `Check the up axis and source units. Floor to ceiling reads as ${round(height)} m.`,
    );
  };
  if (!(high - low >= 1.5 && high - low < 200)) fail(high - low || 0);
  const h = Array(Math.floor((high - low) / 0.02) + 1).fill(0) as number[];
  for (let i = 1; i < p.length; i += 3) h[Math.floor((p[i] - low) / 0.02)]++;
  const y = (bin: number) => low + (bin + 0.5) * 0.02;
  const below = (bin: number) =>
    h.slice(0, Math.max(0, bin)).reduce((a, b) => a + b, 0);
  const at = (q: number) => {
    let sum = 0;
    return y(h.findIndex((v) => (sum += v) >= n * q));
  };
  const flat = peaks(h, 0.25);
  // A scan without a floor surface still has walls that reach below any table top.
  const hasFloor = below(flat[0] - 15) < n * 0.1,
    floor = hasFloor ? y(flat[0]) : at(0.005),
    top = flat.map(y).find((v) => v >= floor + 1.9),
    ceiling = top ?? at(0.995);
  if (ceiling - floor < 1.9 || ceiling - floor > 6) fail(ceiling - floor);
  return {
    floor,
    ceiling,
    hasFloor,
    upper: flat.some((bin) => y(bin) > ceiling + 1.9),
  };
}

// Square walls give the sharpest histograms when the axes line up with them.
function heading(p: Float32Array, from: number, to: number) {
  const xz: number[] = [];
  for (let i = 0; i < p.length; i += 3)
    if (p[i + 1] > from && p[i + 1] < to) xz.push(p[i], p[i + 2]);
  const stride = 2 * Math.max(1, Math.floor(xz.length / 120000));
  function score(angle: number, size: number) {
    const c = Math.cos(angle),
      s = Math.sin(angle),
      hx = new Float64Array(8192),
      hz = new Float64Array(8192);
    for (let i = 0; i < xz.length; i += stride) {
      hx[Math.floor((xz[i] * c + xz[i + 1] * s) / size) & 8191]++;
      hz[Math.floor((xz[i + 1] * c - xz[i] * s) / size) & 8191]++;
    }
    let sum = 0;
    for (let i = 0; i < 8192; i++) sum += hx[i] ** 2 + hz[i] ** 2;
    return sum;
  }
  function search(from: number, to: number, step: number, size: number) {
    let best = 0,
      top = -1;
    for (let k = 0; from + k * step < to; k++) {
      const v = score(((from + k * step) * Math.PI) / 180, size);
      if (v > top) {
        top = v;
        best = from + k * step;
      }
    }
    return best;
  }
  const coarse = search(-45, 45, 1, 0.05);
  return (search(coarse - 1, coarse + 1.05, 0.1, 0.02) * Math.PI) / 180;
}

function largestEmpty(used: Uint8Array, W: number, H: number) {
  const up = new Int32Array(W);
  let best = { size: 0, x: 0, y: 0, w: 0, h: 0 };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) up[x] = used[y * W + x] ? 0 : up[x] + 1;
    for (let x = 0; x < W; x++) {
      let h = up[x];
      for (let k = x; k >= 0 && h >= 8; k--) {
        h = Math.min(h, up[k]);
        const w = x - k + 1;
        if (w >= 7 && h >= 8 && w * h > best.size)
          best = { size: w * h, x: k, y: y - h + 1, w, h };
      }
    }
  }
  return best.size ? best : null;
}
function grow(m: Uint8Array, W: number, H: number) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (m[y * W + x])
        for (let j = Math.max(0, y - 1); j <= Math.min(H - 1, y + 1); j++)
          for (let i = Math.max(0, x - 1); i <= Math.min(W - 1, x + 1); i++)
            out[j * W + i] = 1;
  return out;
}
const invert = (m: Uint8Array) => m.map((v) => (v ? 0 : 1));
// Label 4-connected cells. Calls back with each region's cell list.
function regions(
  open: Uint8Array,
  W: number,
  H: number,
  fn: (list: Int32Array, key: number) => void,
) {
  const label = new Int32Array(W * H),
    queue = new Int32Array(W * H);
  let count = 0;
  for (let i = 0; i < label.length; i++) {
    if (!open[i] || label[i]) continue;
    let end = 1;
    queue[0] = i;
    label[i] = ++count;
    for (let k = 0; k < end; k++) {
      const c = queue[k],
        x = c % W,
        around: [boolean, number][] = [
          [x > 0, c - 1],
          [x < W - 1, c + 1],
          [c >= W, c - W],
          [c < W * (H - 1), c + W],
        ];
      for (const [ok, o] of around)
        if (ok && open[o] && !label[o]) {
          label[o] = count;
          queue[end++] = o;
        }
    }
    fn(queue.subarray(0, end), count);
  }
  return label;
}

// Sashes and mullions split one window into neighbouring holes.
function joined(r: DetectedRoom) {
  const walls = edges(r),
    list = r.openings.map((o) => {
      const mid = o.at * walls[o.edge].length;
      return {
        o,
        box: [mid - o.width / 2, mid + o.width / 2, o.base, o.base + o.height],
      };
    });
  const shared = (p: number[], q: number[], i: number) =>
    (Math.min(p[i + 1], q[i + 1]) - Math.max(p[i], q[i])) /
    Math.max(p[i + 1] - p[i], q[i + 1] - q[i]);
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const { o, box: p } = list[i],
        { o: other, box: q } = list[j];
      if (
        o.kind !== "window" ||
        other.kind !== "window" ||
        o.edge !== other.edge ||
        ![0, 2].some(
          (axis) =>
            shared(p, q, axis) > 0.8 &&
            Math.max(p[2 - axis], q[2 - axis]) -
              Math.min(p[3 - axis], q[3 - axis]) <
              0.16,
        )
      )
        continue;
      list[i].box = p.map((v, k) => (k % 2 ? Math.max : Math.min)(v, q[k]));
      list.splice(j, 1);
      i = -1;
      break;
    }
  return list.map(({ o, box: [a, b, base, top] }) => ({
    ...o,
    at: (a + b) / 2 / walls[o.edge].length,
    width: Math.floor((b - a) * 1000) / 1000,
    base: round(base),
    height: Math.floor((top - base) * 1000) / 1000,
  }));
}

export function reconstruct(p: Float32Array) {
  if (p.length < 1500) throw Error("Too few scan points to find walls.");
  const { floor, ceiling, hasFloor, upper } = levels(p),
    angle = heading(p, Math.min(floor + 1.2, ceiling - 0.6), ceiling - 0.08),
    n = p.length / 3,
    X = new Float32Array(n),
    Z = new Float32Array(n),
    c = Math.cos(angle),
    s = Math.sin(angle),
    header = (y: number) => y > ceiling - 0.35 && y < ceiling - 0.08;
  const bx: number[] = [],
    bz: number[] = [];
  for (let i = 0; i < n; i++) {
    X[i] = p[i * 3] * c + p[i * 3 + 2] * s;
    Z[i] = p[i * 3 + 2] * c - p[i * 3] * s;
    if (header(p[i * 3 + 1])) {
      bx.push(X[i]);
      bz.push(Z[i]);
    }
  }
  if (bx.length < 50) throw Error("No walls reach the ceiling in this scan.");
  const x0 = percentile(bx, 0.001) - 0.5,
    z0 = percentile(bz, 0.001) - 0.5,
    W = Math.ceil((percentile(bx, 0.999) + 0.5 - x0) / CELL),
    H = Math.ceil((percentile(bz, 0.999) + 0.5 - z0) / CELL);
  if (W > 3000 || H > 3000)
    throw Error("Scan is wider than 150 m. Check the source units.");
  const cellOf = (i: number) => {
    const x = Math.floor((X[i] - x0) / CELL),
      z = Math.floor((Z[i] - z0) / CELL);
    return x < 0 || z < 0 || x >= W || z >= H ? -1 : z * W + x;
  };

  // Bucket the samples between floor and ceiling by plan cell.
  const start = new Int32Array(W * H + 1),
    bits = new Uint8Array(W * H),
    ground = new Uint8Array(W * H),
    cells = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const y = p[i * 3 + 1],
      k = (cells[i] = cellOf(i));
    if (k < 0) continue;
    if (header(y)) bits[k] |= 1 << Math.floor((ceiling - 0.08 - y) / 0.045);
    if (Math.abs(y - floor) < 0.07) ground[k] = 1;
    if (y > floor + 0.05 && y < ceiling + 0.6) start[k + 1]++;
    else cells[i] = -1;
  }
  for (let k = 0; k < W * H; k++) start[k + 1] += start[k];
  const order = new Int32Array(start[W * H]),
    next = start.slice();
  for (let i = 0; i < n; i++) if (cells[i] >= 0) order[next[cells[i]]++] = i;
  function within(
    xa: number,
    xb: number,
    za: number,
    zb: number,
    fn: (sample: number, cell: number) => void,
  ) {
    const cx = (v: number) => Math.floor((v - x0) / CELL),
      cz = (v: number) => Math.floor((v - z0) / CELL);
    for (let z = Math.max(0, cz(za)); z <= Math.min(H - 1, cz(zb)); z++)
      for (let x = Math.max(0, cx(xa)); x <= Math.min(W - 1, cx(xb)); x++) {
        const k = z * W + x;
        for (let j = start[k]; j < start[k + 1]; j++) fn(order[j], k);
      }
  }

  // Bit 0 is nearest the ceiling. Tall furniture only reaches the lower bits.
  const wall = bits.map((v) => {
      let filled = 0;
      for (let b = v; b; b &= b - 1) filled++;
      return filled >= 3 && v & 7 ? 1 : 0;
    }),
    solid = wall.slice();
  // Close scan gaps, and full-height doorways that continue a wall on both sides.
  function bridge(
    length: number,
    count: number,
    at: (row: number, k: number) => number,
  ) {
    for (let r = 1; r < count - 1; r++) {
      const hit = (k: number) =>
        wall[at(r - 1, k)] || wall[at(r, k)] || wall[at(r + 1, k)];
      let last: { from: number; end: number } | null = null;
      for (let k = 0; k < length; k++) {
        if (!hit(k)) continue;
        const from = k;
        while (k < length && hit(k)) k++;
        const gap: number = last ? from - last.end : Infinity;
        if (
          last &&
          (gap <= 4 ||
            (gap <= 24 && last.end - last.from >= 6 && k - from >= 6))
        )
          for (let g: number = last.end; g < from; g++) solid[at(r, g)] = 1;
        last = { from, end: k };
      }
    }
  }
  bridge(W, H, (z, x) => z * W + x);
  bridge(H, W, (x, z) => z * W + x);

  const found: {
    key: number;
    box: { l: number; t: number; r: number; b: number };
  }[] = [];
  const label = regions(invert(solid), W, H, (list, key) => {
    if (list.length * CELL ** 2 < 0.8) return;
    const box = { l: W, t: H, r: 0, b: 0 };
    let covered = 0;
    for (const k of list) {
      const x = k % W,
        z = (k - x) / W;
      box.l = Math.min(box.l, x);
      box.r = Math.max(box.r, x);
      box.t = Math.min(box.t, z);
      box.b = Math.max(box.b, z);
      covered += ground[k];
    }
    if (!box.l || !box.t || box.r === W - 1 || box.b === H - 1) return;
    if (hasFloor && covered < list.length * 0.2) return;
    found.push({ key, box });
  });

  const rooms: Draft[] = [];
  for (const { key, box } of found) {
    // Work in a padded local mask with lamps and pillars filled in.
    const w = box.r - box.l + 3,
      h = box.b - box.t + 3,
      mask = new Uint8Array(w * h);
    for (let z = 1; z < h - 1; z++)
      for (let x = 1; x < w - 1; x++)
        mask[z * w + x] =
          label[(z + box.t - 1) * W + x + box.l - 1] === key ? 1 : 0;
    regions(invert(mask), w, h, (list) => {
      if (list[0] !== 0) for (const k of list) mask[k] = 1;
    });
    const square = new Int32Array(w * h);
    let clear = 0;
    for (let k = w + 1; k < w * h; k++)
      if (mask[k])
        clear = Math.max(
          clear,
          (square[k] =
            1 + Math.min(square[k - 1], square[k - w], square[k - w - 1])),
        );
    if (clear < 10) continue; // Wall cavities and slivers

    // Angled walls first, so their stair-stepped cells do not read as short
    // square walls. Lines are kept in mask cells and in measured metres.
    const slants: Slant[] = [],
      angled = new Set<string>(),
      ox = x0 + (box.l - 1) * CELL,
      oz = z0 + (box.t - 1) * CELL,
      ring = trace(mask, w, h),
      bends = corners(ring, 1.5);
    bends.forEach((from, k) => {
      const to = k + 1 < bends.length ? bends[k + 1] : bends[0] + ring.length,
        a = ring[from],
        b = ring[to % ring.length],
        length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 8 || Math.min(Math.abs(b.x - a.x), Math.abs(b.z - a.z)) < 3)
        return;
      const steps: Line[] = [];
      for (let i = from; i < to; i++) steps.push(ring[i % ring.length]);
      const trim = Math.floor(steps.length * 0.12),
        cell = fit(
          steps
            .slice(trim, steps.length - trim)
            .map((e) => ({ x: e.x + e.dx / 2, z: e.z + e.dz / 2 })),
        ),
        line = {
          x: ox + cell.x * CELL,
          z: oz + cell.z * CELL,
          dx: cell.dx,
          dz: cell.dz,
        },
        reach = (length * CELL) / 2 - 0.05;
      // Settle the line on the wall face nearest the room.
      let covered = 0;
      for (const band of [0.05, 0.03, 0.02]) {
        const hits: Point[] = [],
          h: number[] = Array(20).fill(0),
          rx = Math.abs(line.dx) * reach + 0.2,
          rz = Math.abs(line.dz) * reach + 0.2;
        within(line.x - rx, line.x + rx, line.z - rz, line.z + rz, (i) => {
          const y = p[i * 3 + 1],
            along = (X[i] - line.x) * line.dx + (Z[i] - line.z) * line.dz,
            out = outside(line, X[i], Z[i]);
          if (
            y > floor + 0.3 &&
            y < ceiling - 0.08 &&
            Math.abs(along) < reach &&
            out >= -0.08 &&
            out < 0.12
          ) {
            h[Math.min(19, Math.floor((out + 0.08) * 100))]++;
            hits.push([along, out]);
          }
        });
        const [bin] = peaks(h, 0.5);
        if (bin === undefined) return;
        const face = (bin + 0.5) / 100 - 0.08,
          near = hits.filter((v) => Math.abs(v[1] - face) < band);
        let [t, o, tt, to] = [0, 0, 0, 0];
        for (const v of near) {
          t += v[0] / near.length;
          o += v[1] / near.length;
        }
        for (const v of near) {
          tt += (v[0] - t) ** 2;
          to += (v[0] - t) * (v[1] - o);
        }
        if (near.length < 20 || !tt) return;
        const turn = Math.atan(to / tt),
          { dx, dz } = line;
        line.x += dx * t + dz * o;
        line.z += dz * t - dx * o;
        line.dx = dx * Math.cos(turn) + dz * Math.sin(turn);
        line.dz = dz * Math.cos(turn) - dx * Math.sin(turn);
        covered = new Set(near.map((v) => Math.floor(v[0] / CELL))).size;
      }
      // A real wall is measured along its length and is clearly off square.
      if (
        covered * CELL < reach * 1.2 ||
        Math.min(Math.abs(line.dx), Math.abs(line.dz)) < 0.1 ||
        // Pipes and small steps in a corner lean less than 12 cm.
        Math.min(Math.abs(line.dx), Math.abs(line.dz)) * length * CELL < 0.12 ||
        // The measured face must agree with the outline it came from.
        line.dx * cell.dx + line.dz * cell.dz < 0.992
      )
        return;
      // Cells blunt a sharp corner, so skip the stub at either end as well.
      const stub = (i: number) => {
        const from = bends.at(i % bends.length)!,
          to = bends[(i + 1 + bends.length) % bends.length],
          n = (to - from + ring.length) % ring.length;
        return n > 12 ||
          [from, to].some(
            (i) => Math.abs(outside(cell, ring[i].x, ring[i].z)) > 2.5,
          )
          ? []
          : Array.from({ length: n }, (_, j) => ring[(from + j) % ring.length]);
      };
      for (const e of [...stub(k - 1), ...steps, ...stub(k + 1)])
        angled.add(
          e.dx
            ? `z${e.z},${Math.min(e.x, e.x + e.dx)}`
            : `x${e.x},${Math.min(e.z, e.z + e.dz)}`,
        );
      const same = slants.find(
        (s) =>
          s.line.dx * line.dx + s.line.dz * line.dz > 0.995 &&
          Math.abs(outside(s.line, line.x, line.z)) < 0.06,
      );
      if (same) same.spans.push([a, b]);
      else slants.push({ cell, line, spans: [[a, b]] });
    });

    // Find long straight boundaries, then measure the wall face from the samples.
    function lines(vertical: boolean) {
      const count = vertical ? w : h,
        length = vertical ? h : w,
        cell = (i: number, j: number) =>
          vertical ? mask[j * w + i] : mask[i * w + j],
        weight: number[] = Array(count).fill(0),
        side: number[] = Array(count).fill(0),
        rows: number[][] = Array.from({ length: count }, () => []);
      for (let i = 1; i < count; i++)
        for (let j = 0; j < length; j++) {
          const change = cell(i, j) - cell(i - 1, j);
          if (!change || angled.has((vertical ? "x" : "z") + i + "," + j))
            continue;
          weight[i]++;
          side[i] += change;
          rows[i].push(j);
        }
      const strength = smooth(weight),
        list: Straight[] = [];
      const ranked = strength
        .map((v, i) => [v, weight[i], i])
        .filter(([v]) => v >= 6)
        .sort((a, b) => b[0] - a[0] || b[1] - a[1]);
      for (const [v, , i] of ranked)
        if (list.every((o) => Math.abs(o.i - i) > 2))
          list.push({ i, v, at: 0 });
      const origin = vertical
          ? x0 + (box.l - 1) * CELL
          : z0 + (box.t - 1) * CELL,
        cross = vertical ? z0 + (box.t - 1) * CELL : x0 + (box.l - 1) * CELL,
        value = vertical ? X : Z;
      for (const o of list) {
        const near = [o.i - 1, o.i, o.i + 1],
          inward = Math.sign(near.reduce((t, i) => t + (side[i] || 0), 0)) || 1,
          edge = origin + o.i * CELL,
          h: number[] = Array(20).fill(0);
        for (const j of new Set(near.flatMap((i) => rows[i] || []))) {
          const from = cross + j * CELL + 0.001,
            to = from + CELL - 0.002,
            a = edge - 0.13,
            b = edge + 0.13,
            strip: [number, number, number, number] = vertical
              ? [a, b, from, to]
              : [from, to, a, b];
          within(...strip, (k) => {
            const y = p[k * 3 + 1],
              out = (edge - value[k]) * inward + 0.08;
            if (y > floor + 0.3 && y < ceiling - 0.08 && out >= 0 && out < 0.2)
              h[Math.floor(out * 100)]++;
          });
        }
        const [bin] = peaks(h, 0.5);
        o.at = edge;
        if (bin !== undefined) {
          let sum = 0,
            total = 0;
          for (let k = Math.max(0, bin - 2); k <= Math.min(19, bin + 2); k++) {
            sum += h[k] * (k + 0.5);
            total += h[k];
          }
          o.at = edge - inward * (sum / total / 100 - 0.08);
        }
      }
      return list.sort((a, b) => a.i - b.i);
    }
    const xs = lines(true),
      zs = lines(false);
    // An angled wall can reach past the last square one.
    const sides: [Straight[], "x" | "z", number][] = [
      [xs, "x", ox],
      [zs, "z", oz],
    ];
    if (slants.length)
      for (const [list, k, origin] of sides) {
        const all = ring.map((e) => e[k]),
          low = all.reduce((a, b) => Math.min(a, b)),
          high = all.reduce((a, b) => Math.max(a, b)),
          line = (i: number) => ({ i, at: origin + i * CELL, v: 0.01 });
        if (!list.length || list[0].i - low > 2) list.unshift(line(low - 4));
        if (high - list.at(-1)!.i > 2) list.push(line(high + 4));
      }
    if (xs.length > 1 && zs.length > 1)
      rooms.push({ key, w, h, mask, xs, zs, slants, poly: [], size: 0 });
  }

  // Thin partitions seen from both rooms must land on one line, not cross.
  for (const axis of ["xs", "zs"] as const) {
    const all = rooms.flatMap((r) => r[axis]).sort((a, b) => a.at - b.at);
    for (let i = 0; i < all.length; ) {
      let j = i + 1;
      while (j < all.length && all[j].at - all[i].at < 0.03) j++;
      const set = all.slice(i, j),
        at =
          set.reduce((t, o) => t + o.at * o.v, 0) /
          set.reduce((t, o) => t + o.v, 0);
      for (const o of set) o.at = round(at);
      i = j;
    }
  }
  for (const r of rooms) {
    const parts: Point[][][] = [];
    for (let a = 1; a < r.xs.length; a++)
      for (let b = 1; b < r.zs.length; b++) {
        const [l, right, t, bottom] = [
          r.xs[a - 1],
          r.xs[a],
          r.zs[b - 1],
          r.zs[b],
        ];
        const tile = { x: l.i, z: t.i, w: right.i - l.i, h: bottom.i - t.i },
          through = r.slants.filter(({ spans, cell }) =>
            spans.some(([a, b]) =>
              crosses(
                a.x - cell.dx * 4,
                a.z - cell.dz * 4,
                b.x + cell.dx * 4,
                b.z + cell.dz * 4,
                tile,
              ),
            ),
          ),
          // Count room cells on each side of every angled wall in this tile.
          total: Record<string, number> = {},
          inside: Record<string, number> = {};
        for (let z = t.i; z < bottom.i; z++)
          for (let x = l.i; x < right.i; x++) {
            let side = "";
            for (const { cell } of through)
              side += outside(cell, x + 0.5, z + 0.5) > 0 ? 1 : 0;
            total[side] = (total[side] || 0) + 1;
            if (x >= 0 && z >= 0 && x < r.w && z < r.h && r.mask[z * r.w + x])
              inside[side] = (inside[side] || 0) + 1;
          }
        let pieces: [string, Point[]][] = [
          [
            "",
            [
              [l.at, t.at],
              [right.at, t.at],
              [right.at, bottom.at],
              [l.at, bottom.at],
            ],
          ],
        ];
        for (const { line } of through)
          pieces = pieces.flatMap(([side, poly]) =>
            cut(poly, line)
              .map((v, i): [string, Point[]] => [side + i, v])
              .filter(([, v]) => v.length > 2 && ringArea(v) > 1e-5),
          );
        for (const [side, poly] of pieces)
          if ((inside[side] || 0) * 2 > (total[side] || 0)) parts.push([poly]);
      }
    r.poly = parts.length ? clip.union(parts[0], ...parts.slice(1)) : [];
    r.size = Math.max(0, ...r.poly.map((v) => ringArea(v[0])));
  }
  rooms.sort((a, b) => b.size - a.size);
  const kept: Draft[] = [];
  let dropped = 0;
  for (const r of rooms) {
    for (const o of kept)
      if (clip.intersection(r.poly, o.poly).length)
        r.poly = clip.difference(r.poly, o.poly);
    const main = r.poly.sort((a, b) => ringArea(b[0]) - ringArea(a[0]))[0];
    if (!main || ringArea(main[0]) < Math.max(0.6, r.size * 0.7)) {
      dropped++;
      continue;
    }
    const outer = straighten(main[0]);
    r.poly = [[[...outer, outer[0]]]];
    kept.push(r);
  }
  if (!kept.length)
    throw Error(
      "No closed rooms found. Scan every wall up to the ceiling, export a denser scan, or draft one room from bounds.",
    );

  const left = Math.min(...kept.flatMap((r) => r.poly[0][0].map((v) => v[0]))),
    near = Math.min(...kept.flatMap((r) => r.poly[0][0].map((v) => v[1])));
  kept.sort((a, b) => {
    const [p, q] = [a, b].map((r) => [
      Math.min(...r.poly[0][0].map((v) => v[1])),
      Math.min(...r.poly[0][0].map((v) => v[0])),
    ]);
    return Math.abs(p[0] - q[0]) > 0.5 ? p[0] - q[0] : p[1] - q[1];
  });
  const result: DetectedRoom[] = kept.map((r, i) => ({
    ...shaped(
      room("Room " + (i + 1), 0, 0, 1, 1),
      r.poly[0][0].map(([x, z]) => [x - left, z - near]),
    ),
    openings: [],
  }));

  // Rooms can have lower ceilings than the tallest one.
  const byKey = new Map(kept.map((r, i) => [r.key, i])),
    tops: number[][] = kept.map(() =>
      Array(Math.ceil((ceiling - floor + 0.5) / 0.02)).fill(0),
    );
  for (let i = 0; i < n; i++) {
    const y = p[i * 3 + 1] - floor,
      r = cells[i] < 0 ? undefined : byKey.get(label[cells[i]]);
    if (r !== undefined && y >= 1.9 && y < ceiling - floor + 0.5)
      tops[r][Math.floor(y / 0.02)]++;
  }
  result.forEach((r, i) => {
    const [bin] = peaks(tops[i], 0.4),
      enough = tops[i].reduce((a, b) => a + b, 0) > kept[i].size * 40;
    r.height = round(enough ? (bin + 0.5) * 0.02 : ceiling - floor);
  });

  const at = (e: Edge, along: number, out: number) => [
    e.ax + left + e.dx * along + e.nx * out,
    e.az + near + e.dz * along + e.nz * out,
  ];
  let blocked = 0,
    matched = 0;
  result.forEach((r, index) => {
    const key = kept[index].key;
    for (const e of edges(r)) {
      const w = Math.floor(e.length / CELL),
        h = Math.floor((r.height - 0.1) / CELL);
      if (w < 7) continue;
      let face = new Uint8Array(w * h),
        front = new Uint8Array(w * h);
      const hits: Point[] = [],
        seen: number[][] = [],
        lintel: number[][] = Array.from({ length: w }, () => []),
        reach = [
          at(e, 0, 0.14),
          at(e, 0, -0.9),
          at(e, e.length, 0.14),
          at(e, e.length, -0.9),
        ],
        xs = reach.map((v) => v[0]),
        zs = reach.map((v) => v[1]);
      within(
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...zs),
        Math.max(...zs),
        (i, k) => {
          const dx = X[i] - left - e.ax,
            dz = Z[i] - near - e.az,
            along = dx * e.dx + dz * e.dz,
            out = dx * e.nx + dz * e.nz,
            y = p[i * 3 + 1] - floor,
            row = Math.floor((y - 0.05) / CELL),
            column = Math.floor(along / CELL);
          if (column < 0 || column >= w || row < 0 || row >= h) return;
          seen.push([along, y, out, k, row * w + column, column]);
          if (y > r.height - 0.35 && Math.abs(out) < 0.09)
            lintel[column].push(out);
        },
      );
      // Real walls bow. Measure depth from the wall just above each column, so
      // closed doors and sashes set a few centimetres back still stand out.
      const base = lintel.map((_, i) => {
        const near = lintel.slice(Math.max(0, i - 3), i + 4).flat();
        return near.length < 5 ? 0 : percentile(near, 0.5);
      });
      for (const [along, y, depth, k, cell, column] of seen) {
        const out = depth - base[column];
        if (out > -0.06 && out < 0.04) {
          face[cell] = 1;
          hits.push([along, y]);
        } else if (out <= -0.06 && label[k] === key) front[cell] = 1;
      }
      face = invert(grow(invert(grow(face, w, h)), w, h));
      regions(face, w, h, (list) => {
        if (list.length < 8) for (const k of list) face[k] = 0;
      });
      front = grow(front, w, h);
      for (let k = 0; k < 8; k++) {
        const hole = largestEmpty(face, w, h);
        if (!hole) break;
        let hidden = 0;
        for (let y = hole.y; y < hole.y + hole.h; y++)
          for (let x = hole.x; x < hole.x + hole.w; x++) {
            face[y * w + x] = 1;
            hidden += front[y * w + x];
          }
        // Furniture or a curtain hides this wall. Its hole is not an opening.
        if (hidden > hole.size * 0.4) {
          if (hole.h * CELL > 1) blocked++;
          continue;
        }
        let a = hole.x * CELL,
          b = (hole.x + hole.w) * CELL,
          base = 0.05 + hole.y * CELL,
          top = 0.05 + (hole.y + hole.h) * CELL;
        // Sharpen cell edges with the nearest wall samples.
        const refine = (
          value: number,
          axis: 0 | 1,
          q: number,
          from: number,
          to: number,
        ) => {
          const o = axis ? 0 : 1,
            [low, high] = axis
              ? [a + 0.05, b - 0.05]
              : [base + 0.05, top - 0.05],
            list = hits
              .filter(
                (v) =>
                  v[o] > low && v[o] < high && v[axis] > from && v[axis] < to,
              )
              .map((v) => v[axis]);
          return list.length < 8 ? value : percentile(list, q);
        };
        const atStart = hole.x === 0,
          atEnd = hole.x + hole.w === w,
          full = hole.y + hole.h >= h - 1;
        const sides = [
          atStart ? 0 : refine(a, 0, 0.97, a - 0.1, a + 0.06),
          atEnd ? e.length : refine(b, 0, 0.03, b - 0.06, b + 0.1),
          base < 0.25 ? 0 : refine(base, 1, 0.97, base - 0.1, base + 0.06),
          full ? r.height : refine(top, 1, 0.03, top - 0.06, top + 0.1),
        ];
        [a, b, base, top] = sides;
        const width = b - a,
          height = top - base;
        let kind: OpeningKind;
        if (!base && top >= 1.8 && width >= 0.55)
          kind = width <= 1.3 ? "door" : "opening";
        else if (
          base &&
          // A gap up to the ceiling has no lintel. It is a corner this outline cut off.
          !full &&
          base < 2 &&
          top >= 1.2 &&
          width >= 0.35 &&
          height >= 0.35
        )
          kind = "window";
        else continue;
        r.openings.push({
          id: id(),
          kind,
          edge: e.index,
          at: (a + b) / 2 / e.length,
          width: Math.floor(width * 1000) / 1000,
          base: round(base),
          height: Math.floor(height * 1000) / 1000,
        });
      }
    }
  });
  for (const r of result) r.openings = joined(r);
  // A doorway seen from both rooms is one door.
  const plan = { rooms: result };
  for (const r of result)
    r.openings = r.openings.filter((o) => {
      const e = edges(r)[o.edge],
        mid = o.at * e.length;
      return !facing(plan, r, e).some((f) =>
        (f.room.openings || []).some((q) => {
          if (q.edge !== f.edge.index) return false;
          const other = f.from + (1 - q.at) * f.edge.length;
          return (
            Math.abs(other - mid) < (q.width + o.width) / 4 &&
            (q.kind === "window" ? 0 : 1) * 1000 +
              q.width -
              result.indexOf(f.room as DetectedRoom) / 1e6 >
              (o.kind === "window" ? 0 : 1) * 1000 +
                o.width -
                result.indexOf(r) / 1e6
          );
        }),
      );
    });

  const walls = result.flatMap(edges);
  let strip = 0;
  for (let i = 0; i < n; i += 7) {
    if (!header(p[i * 3 + 1])) continue;
    strip++;
    const x = X[i] - left,
      z = Z[i] - near;
    if (
      walls.some((e) => {
        const along = (x - e.ax) * e.dx + (z - e.az) * e.dz,
          out = (x - e.ax) * e.nx + (z - e.az) * e.nz;
        return Math.abs(out) < 0.2 && along > -0.2 && along < e.length + 0.2;
      })
    )
      matched++;
  }
  const notes: string[] = [];
  if (matched < strip * 0.6)
    notes.push("Much of the scan did not match a straight, closed room.");
  if (dropped) notes.push(`${dropped} overlapping area left out.`);
  if (blocked)
    notes.push(
      `Furniture or curtains hide ${blocked} wall ${blocked > 1 ? "areas" : "area"}. Check there for missing openings.`,
    );
  if (upper) notes.push("Only the lowest level was used.");
  return { rooms: result, notes };
}
