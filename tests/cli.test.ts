import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readProject } from "../src/model.ts";

const bin = fileURLToPath(new URL("../bin/housing-kit.ts", import.meta.url));
function setup(t: TestContext) {
  // A space in the path catches unquoted arguments.
  const dir = mkdtempSync(join(tmpdir(), "housing kit "));
  t.after(() => rmSync(dir, { recursive: true }));
  return {
    dir,
    run: (...args: string[]) =>
      spawnSync(process.execPath, [bin, ...args], {
        cwd: dir,
        encoding: "utf8",
      }),
  };
}

test("turns a scan into a project the planner can open", (t) => {
  const { dir, run } = setup(t);
  assert.equal(run("sample", "scan.ply").status, 0);
  const result = run(
    ...["detect", "scan.ply", "--out", "plan.json", "--svg", "plan.svg"],
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 angled wall\b/);
  assert.match(result.stdout, /hide 1 wall area/);
  const d = readProject(
    JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")),
  );
  assert.deepEqual(
    d.rooms.map((r) => r.shape?.length),
    [6, 5],
  );
  assert.match(readFileSync(join(dir, "plan.svg"), "utf8"), /^<svg /);
  // A second run must not replace corrected work.
  const again = run("detect", "scan.ply", "--out", "plan.json");
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already exists/);
});

test("reads a GLB whose images Node cannot decode", (t) => {
  const { dir, run } = setup(t),
    [w, h, d] = [4, 2.5, 3],
    corner = (i: number) => [i & 1 ? w : 0, i & 2 ? h : 0, i & 4 ? d : 0],
    faces = [
      [0, 1, 5, 4],
      [2, 3, 7, 6],
      [0, 1, 3, 2],
      [4, 5, 7, 6],
      [0, 2, 6, 4],
      [1, 3, 7, 5],
    ],
    points = Float32Array.from(
      faces.flatMap(([a, b, c, e]) => [a, b, c, a, c, e].flatMap(corner)),
    ),
    pad = (body: Buffer) =>
      Buffer.concat([body, Buffer.alloc(-body.length & 3, " ")]),
    text = pad(
      Buffer.from(
        JSON.stringify({
          asset: { version: "2.0" },
          scene: 0,
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0 }],
          meshes: [
            { primitives: [{ attributes: { POSITION: 0 }, material: 0 }] },
          ],
          materials: [
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
          ],
          textures: [{ source: 0 }],
          images: [{ uri: "missing.png" }],
          accessors: [
            {
              bufferView: 0,
              componentType: 5126,
              count: points.length / 3,
              type: "VEC3",
              min: [0, 0, 0],
              max: [w, h, d],
            },
          ],
          bufferViews: [{ buffer: 0, byteLength: points.byteLength }],
          buffers: [{ byteLength: points.byteLength }],
        }),
      ),
    ),
    head = Buffer.alloc(20),
    chunk = Buffer.alloc(8);
  head.write("glTF");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + points.byteLength, 8);
  head.writeUInt32LE(text.length, 12);
  head.write("JSON", 16);
  chunk.writeUInt32LE(points.byteLength, 0);
  chunk.write("BIN\0", 4);
  writeFileSync(
    join(dir, "room.glb"),
    Buffer.concat([head, text, chunk, Buffer.from(points.buffer)]),
  );
  const result = run("detect", "room.glb");
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Room 1 {2}4(\.0\d)? × 3(\.0\d)? m .*ceiling 2\.[45]/,
  );
});

test("writes receipts that hold the measured result", (t) => {
  const { dir, run } = setup(t),
    result = run("check", "--out", "out");
  assert.equal(result.status, 0, result.stdout);
  const schema = JSON.parse(
      readFileSync(new URL("../schema/receipt.json", import.meta.url), "utf8"),
    ),
    receipts = readFileSync(join(dir, "out", "receipts.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  assert.equal(receipts.length, 4);
  for (const receipt of receipts) {
    for (const key of schema.required) assert.ok(key in receipt, key);
    assert.equal(receipt.outcome, "pass");
    assert.ok(receipt.metrics.area_error_percent < 2);
  }
  assert.equal(run("check", "--out", "out").status, 2);
});

test("separates bad commands from failed detection", (t) => {
  const { dir, run } = setup(t);
  for (const args of [
    [],
    ["detect"],
    ["detect", "missing.ply"],
    ["publish", "x"],
    ["check", "--wrong"],
  ])
    assert.equal(run(...args).status, 2, args.join(" "));
  writeFileSync(join(dir, "scan.obj"), "not a scan");
  const result = run("detect", "scan.obj", "--out", "plan.json");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No usable scan geometry/);
  assert.throws(() => readFileSync(join(dir, "plan.json")));
});
