#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { reconstruct, samples } from "../src/detect.ts";
import {
  area,
  edges,
  home,
  ringArea,
  validate,
  type OpeningKind,
  type Room,
} from "../src/model.ts";
import { plan } from "../src/plan.ts";
import { cases, furnished, ply } from "../src/samples.ts";
import { dispose, scan } from "../src/scene.ts";

const usage = `Usage:
  housing-kit detect SCAN [--up Y|Z] [--units m|cm|mm|ft|in] [--out plan.json] [--svg plan.svg]
  housing-kit check [--out DIR]
  housing-kit sample FILE.ply

detect  finds rooms, doors and windows in a GLB, OBJ or PLY scan
check   measures detection on invented rooms with known sizes and writes receipts
sample  writes an invented furnished scan to try`;
type Options = { up?: string; units?: string; out?: string; svg?: string };
const units: Record<string, number> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  ft: 0.3048,
  in: 0.0254,
};

class Usage extends Error {}
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
// Refuse a bad destination before the slow part, and never overwrite.
function fresh(path?: string) {
  if (!path) return;
  if (existsSync(path)) throw new Usage(`${path} already exists.`);
  if (!existsSync(dirname(path)))
    throw new Usage(`Folder ${dirname(path)} does not exist.`);
}
const save = (path: string, body: string | Buffer) =>
  writeFileSync(path, body, { flag: "wx" });
const openings = (rooms: Room[], kind: OpeningKind) =>
  rooms.flatMap((r) => r.openings || []).filter((o) => o.kind === kind).length;
const slanted = (rooms: Room[]) =>
  rooms
    .flatMap(edges)
    .filter((e) => Math.min(Math.abs(e.dx), Math.abs(e.dz)) > 0.05).length;

// Detection only needs shapes, and Node cannot decode a scan's images.
function withoutImages(bytes: Buffer<ArrayBuffer>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 20 || view.getUint32(0, true) !== 0x46546c67) return bytes;
  const end = 20 + view.getUint32(12, true),
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)));
  for (const key of ["images", "textures", "samplers", "materials"])
    delete json[key];
  for (const mesh of json.meshes || [])
    for (const part of mesh.primitives) delete part.material;
  const text = Buffer.from(JSON.stringify(json)),
    body = Buffer.concat([text, Buffer.alloc(-text.length & 3, 0x20)]),
    head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length + bytes.length - end, 8);
  head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, body, bytes.subarray(end)]);
}

async function detect(path: string, options: Options) {
  const scale = units[options.units || "m"],
    axis = (options.up || "Y").toUpperCase();
  if (!scale) throw new Usage("Units are m, cm, mm, ft or in.");
  if (axis !== "Y" && axis !== "Z") throw new Usage("The up axis is Y or Z.");
  if (!existsSync(path) || !statSync(path).isFile())
    throw new Usage(`${path} is not a file.`);
  fresh(options.out);
  fresh(options.svg);
  let bytes = readFileSync(path);
  if (/\.glb$/i.test(path)) bytes = withoutImages(bytes);
  const { group } = await scan(new File([bytes], basename(path)), {
    axis,
    scale,
  });
  const points = samples(group);
  dispose(group);
  const { rooms, notes } = reconstruct(points),
    project = validate({ ...home(basename(path).slice(0, 120)), rooms });
  const count = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"}`;
  for (const r of rooms) {
    const parts = [
      count(openings([r], "door"), "door"),
      count(openings([r], "window"), "window"),
      count(openings([r], "opening"), "wide opening"),
      count(slanted([r]), "angled wall"),
    ];
    console.log(
      `${r.name}  ${r.w} × ${r.h} m  ${area(r).toFixed(1)} m²  ceiling ${r.height} m  ${parts.join(", ")}`,
    );
  }
  for (const note of notes) console.log("Check: " + note);
  if (options.out) save(options.out, JSON.stringify(project, null, 2) + "\n");
  if (options.svg) save(options.svg, plan(project));
}

function check(options: Options) {
  const run = randomUUID().slice(0, 8),
    dir = options.out || join("runs", run),
    file = join(dir, "receipts.jsonl");
  if (existsSync(file)) throw new Usage(`${file} already exists.`);
  mkdirSync(dir, { recursive: true });
  let failed = 0;
  for (const c of cases) {
    const points = c.scan(),
      started = new Date(),
      list: { id: string; kind: string; ok: boolean; detail: string }[] = [];
    let error: string | null = null,
      rooms: Room[] = [];
    try {
      rooms = reconstruct(points).rooms;
      validate({ ...home("Check"), rooms });
    } catch (e) {
      error = (e as Error).message;
      rooms = [];
    }
    const seconds = (Date.now() - started.getTime()) / 1000,
      expect = (id: string, actual: number, wanted: number, slack = 0) =>
        list.push({
          id,
          kind: "measure",
          ok: !error && Math.abs(actual - wanted) <= slack,
          detail: error || `found ${actual}, expected ${wanted}`,
        }),
      found = Math.round(rooms.reduce((t, r) => t + area(r), 0) * 1000) / 1000,
      wanted =
        Math.round(c.rings.reduce((t, r) => t + ringArea(r), 0) * 1000) / 1000;
    expect("rooms", rooms.length, c.rings.length);
    expect(
      "corners",
      rooms.reduce((t, r) => t + edges(r).length, 0),
      c.rings.flat().length,
    );
    expect("floor_area_m2", found, wanted, wanted * 0.03);
    expect("angled_walls", slanted(rooms), c.angled);
    expect("doors", openings(rooms, "door"), c.doors);
    expect("windows", openings(rooms, "window"), c.windows);
    const ok = list.every((v) => v.ok);
    if (!ok) failed++;
    // Written as each case ends, so an interrupted run keeps its evidence.
    appendFileSync(
      file,
      JSON.stringify({
        schema: "kit-receipt/v1",
        kit: "housing-kit",
        run_id: run,
        case: c.id,
        candidate: "geometry",
        inputs: {
          version,
          scan_sha256: createHash("sha256")
            .update(new Uint8Array(points.buffer))
            .digest("hex"),
        },
        attempt: 1,
        started_at: started.toISOString(),
        seconds,
        outcome: ok ? "pass" : "task_failed",
        checks: list,
        violations: [],
        metrics: {
          area_error_percent: error
            ? null
            : Math.round((Math.abs(found - wanted) / wanted) * 1e4) / 100,
          latency_ms: seconds * 1000,
        },
      }) + "\n",
    );
    console.log(
      `${ok ? "pass" : "FAIL"}  ${c.id.padEnd(16)} ${found.toFixed(2)} m² (known ${wanted.toFixed(2)})`,
    );
    for (const v of list) if (!v.ok) console.log(`      ${v.id}: ${v.detail}`);
  }
  console.log(`${cases.length - failed} of ${cases.length} passed · ${file}`);
  if (failed) process.exitCode = 1;
}

try {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        up: { type: "string" },
        units: { type: "string" },
        out: { type: "string" },
        svg: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new Usage((e as Error).message);
  }
  const { values, positionals } = parsed,
    [command, path, ...extra] = positionals;
  if (values.help) console.log(usage);
  else if (command === "detect" && path && !extra.length)
    await detect(path, values);
  else if (command === "check" && !path) check(values);
  else if (command === "sample" && path && !extra.length) {
    fresh(path);
    save(path, ply(furnished()));
    console.log(`Wrote ${path}. It is invented, with metres and Y up.`);
  } else throw new Usage(usage);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = e instanceof Usage ? 2 : 1;
}
