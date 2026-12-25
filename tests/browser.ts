import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, devices } from "playwright";
import type { GuideIndex, Project } from "../src/model.ts";
import { furnished as furnishedScan, ply } from "../src/samples.ts";
const browser = await chromium.launch({
  args: ["--enable-unsafe-swiftshader"],
});
const url = new URL("../dist/index.html", import.meta.url).href;
const file = (name: string, body: string | Buffer) => ({
  name,
  mimeType: "application/octet-stream",
  buffer: Buffer.from(body),
});
const obj = file(
  "original.obj",
  `v 0 0 0
v 4 0 0
v 4 0 3
v 0 0 3
v 0 2.5 0
v 4 2.5 0
v 4 2.5 3
v 0 2.5 3
f 1 2 3 4
f 5 8 7 6
f 1 5 6 2
f 2 6 7 3
f 3 7 8 4
f 4 8 5 1`,
);
const points = file(
  "cloud.ply",
  `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
end_header
0 0 0
400 300 250
0 300 0
`,
);
try {
  const p = await browser.newPage({ offline: true });
  p.setDefaultTimeout(6000);
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  const text = async (q: string) => (await p.textContent(q)) || "";
  const click = (q: string) => p.click(q),
    action = (a: string) => click(`[data-do="${a}"]`),
    upload = (f: typeof obj | (typeof obj)[]) => p.setInputFiles("#pick", f);
  async function download(a: string) {
    if (a !== "transfer") await click("#export");
    const pending = p.waitForEvent("download");
    await action(a);
    return readFile(await (await pending).path());
  }
  await p.goto(url);
  await action("new");
  await upload([obj, points, file("bad.glb", "not binary glTF")]);
  await p.waitForSelector("canvas");
  assert.match(await text("[role=alert]"), /bad.glb/);
  assert.match(await text("#panel"), /4 × 3 × 2.5/);
  await action("derive");
  await p.fill("dialog [name=name]", "Studio");
  await click("dialog form button");
  await click("#source");
  await p.fill("#panel textarea", "private reference");
  await click("#panel form button");
  await p.getByText("cloud.ply").first().click();
  await p.selectOption("#axis", "Z");
  await p.getByText("400 × 300 × 250", { exact: true }).waitFor();
  await p.selectOption("#scale", "0.01");
  await p.getByText("4 × 3 × 2.5", { exact: true }).waitFor();
  await p.getByText("Saved locally").waitFor();
  await p.reload();
  await p.waitForSelector("#filter");
  await p.selectOption("#filter", { label: "Studio" });
  await p.fill("#search", "PRIVATE");
  assert.equal(await p.locator("#results button").count(), 1);
  await click("#results button");
  await p.waitForSelector("canvas");
  await click("#capture");
  await action("recorded");
  const index = await download("transfer");
  assert.deepEqual((JSON.parse(String(index)) as GuideIndex).rooms[0].files, [
    "original.obj",
  ]);
  const guide = await browser.newPage({ offline: true });
  await guide.goto(new URL("guide.html", url).href);
  await guide.setInputFiles("#open", file("index.json", index));
  await guide
    .getByText(/Studio/)
    .first()
    .waitFor({ timeout: 4000 });
  await guide.close();
  await click("#plan");
  await action("add:Desk");
  const rect = (await p.locator("[data-item]").boundingBox())!;
  const pixelsPerMetre = await p
    .locator("[data-room] polygon")
    .evaluate((el) => el.getBoundingClientRect().width / 4);
  await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await p.mouse.down();
  await p.mouse.move(
    rect.x + rect.width / 2 + 0.6 * pixelsPerMetre,
    rect.y + rect.height / 2,
  );
  await p.mouse.up();
  assert.ok(Math.abs(Number(await p.inputValue("[name=x]")) - 2.6) < 0.01);
  await action("rotate");
  await action("duplicate");
  assert.match(await text(".warn"), /Overlaps/);
  await click("#undo");
  await action("copy");
  await action("group:0");
  assert.equal(await p.locator("[data-item]").count(), 0);
  await p.selectOption("#layout", "0");
  assert.equal(await p.locator("[data-item]").count(), 1);
  const project = await download("json");
  assert.equal(
    (JSON.parse(String(project)) as Project).layouts[0].items[0].angle,
    90,
  );
  const furnished = await download("glb");
  assert.ok(furnished.includes("Desk"));
  await action("clean");
  for (const a of ["svg", "glb"]) {
    const bytes = await download(a);
    assert.ok(bytes.includes("Studio"));
    assert.doesNotMatch(
      bytes.toString(),
      /Desk|original.obj|private reference|cloud.ply|Furniture/,
    );
  }
  await upload(file("layout.glb", furnished));
  await p.waitForSelector("canvas");
  await p.getByText("layout.glb", { exact: true }).waitFor();
  for (const bytes of [index, project]) {
    await click("#project");
    await action("open");
    await p.setInputFiles("#load", file("backup.json", bytes));
    await p.getByText("Saved locally").waitFor();
    await click("#source");
    await p.getByText(/Original not stored/).waitFor();
    await upload(obj);
    await p.waitForSelector("canvas");
    assert.equal(await p.locator("#results button").count(), 2);
  }
  await click("#project");
  await p.locator("dialog button").filter({ hasText: "Garden flat" }).click();
  assert.equal(await p.locator("[data-room]").count(), 5);
  // Detection against the known dimensions in samples.ts
  await click("#project");
  await click('dialog [data-do="new"]');
  await upload(file("furnished.ply", ply(furnishedScan())));
  await p.waitForSelector("canvas");
  await action("detect");
  await p
    .getByText("2 rooms · 2 doors · 2 windows")
    .waitFor({ timeout: 30000 });
  assert.match(await text("dialog"), /hide 1 wall area/);
  await action("adopt:replace");
  const detected: Project = JSON.parse(String(await download("json")));
  const near = (actual: number, expected: number, slack = 0.04) =>
    assert.ok(
      Math.abs(actual - expected) <= slack,
      `${actual} is not within ${slack} of ${expected}`,
    );
  const [living, bedroom] = detected.rooms;
  near(living.w, 5);
  near(living.h, 4);
  near(living.height, 2.6);
  near(bedroom.x, 5.12);
  near(bedroom.w, 3.2);
  near(bedroom.h, 2.5);
  near(bedroom.height, 2.4);
  assert.equal(living.shape?.length, 6);
  assert.equal(bedroom.shape?.length, 5);
  assert.ok(
    living.shape?.some(
      ([u, v]) => Math.abs(u * 5 - 3) < 0.05 && Math.abs(v * 4 - 2.5) < 0.05,
    ),
  );
  const openings = detected.rooms.flatMap((r) => r.openings || []);
  const sash = living.openings!.find((o) => o.kind === "window")!;
  const slanted = bedroom.openings!.find((o) => o.kind === "window")!;
  near(slanted.width, 0.7);
  near(sash.width, 1.5);
  near(sash.base, 0.9);
  near(sash.height, 1.2);
  for (const width of [0.82, 0.9])
    assert.ok(
      openings.some(
        (o) => o.kind === "door" && Math.abs(o.width - width) < 0.04,
      ),
    );

  // The exported model keeps the plan size, including around an exterior door.
  const model = await download("glb");
  await upload(file("detected.glb", model));
  await p.getByText("detected.glb", { exact: true }).first().waitFor();
  const size = (await p.locator("#panel h2").nth(1).textContent())!
    .split(" × ")
    .map(Number);
  // Outer wall thickness and the floor slab add to the room dimensions.
  [8.375, 4.055, 2.7].forEach((v, i) => near(size[i], v));
  await click("#plan");

  // Correct a detection, then reject one that no longer fits its wall
  await p.locator("[data-opening]").filter({ hasText: "window 1.5" }).click();
  near(Number(await p.inputValue("[name=from]")), 0.8);
  await p.fill("[name=width]", "1.2");
  await click("#panel form button");
  await p.getByText("window 1.2 m").waitFor({ state: "attached" });
  await p.fill("[name=width]", "9");
  await click("#panel form button");
  assert.match(await text("[role=alert]"), /does not fit/);
  await action("removeGap");
  assert.equal(await p.locator("[data-opening]").count(), 3);
  await action("addGap:window");
  assert.equal(await p.locator("[data-opening]").count(), 4);
  // The guide must accept the L-shaped outline.
  await click("#capture");
  const shapedIndex = await download("transfer");
  const shapedGuide = await browser.newPage({ offline: true });
  await shapedGuide.goto(new URL("guide.html", url).href);
  await shapedGuide.setInputFiles("#open", file("index.json", shapedIndex));
  await shapedGuide.getByText("Room 2").first().waitFor({ timeout: 4000 });
  await shapedGuide.close();
  // A scan without closed walls explains itself and changes nothing.
  await upload(points);
  await p.waitForSelector("canvas");
  await action("detect");
  await p.getByText(/Too few scan points/).waitFor();

  const mobile = await browser.newPage({
    ...devices["Pixel 7"],
    offline: true,
  });
  await mobile.goto(url);
  await mobile.tap("#capture");
  await mobile.waitForSelector("#chooseRoom");
  assert.ok(
    await mobile.evaluate(
      () =>
        matchMedia("(pointer:coarse)").matches &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Offline import, detection, index, capture, layout, exports, restore and touch checks passed.",
  );
} finally {
  await browser.close();
}
