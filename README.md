# Housing Kit

Housing Kit turns a 3D scan of a home into a floor plan you can edit. It finds rooms, angled walls, doors and windows, leaves your belongings out, and lets you try furniture layouts on the clean plan. Scans stay on your computer. The demo needs no account, key or network.

[Plan a home](#plan-a-home) · [Command line](#use-the-command-line) · [What detection misses](#what-detection-misses) · [Receipt schema](schema/receipt.json)

![A detected plan with an L-shaped room, a room with an angled wall, two doors, two windows and a sofa](docs/images/plan.png)

## Start locally

Install Node.js 24.12 or newer and npm, then run these commands from the source directory:

```sh
npm ci
npm start
```

Open <http://127.0.0.1:4180>. An invented flat opens first. To try detection, run `node bin/housing-kit.ts sample sample.ply`, import that file, choose **Detect floor plan** and review the result.

After `npm run build` you can also open `dist/index.html` directly, without a server.

| Component | What works | Boundary |
| --- | --- | --- |
| `src/detect.ts` | Rooms, straight and angled walls, doors, windows and ceiling heights from GLB, OBJ or PLY | Fixed geometric rules, not a trained model. Needs a 3D scan. Photos and video are stored for reference only. |
| `src/app.ts` | Projects, file index, editable plan, furniture layouts, 3D view, and SVG, GLB and JSON export | One browser on one device. No accounts, sync or sharing. |
| `src/guide.html` | Printable filming guide with camera positions for each room | Suggested positions only. It does not record or scan. |
| `bin/housing-kit.ts` | Detection without a browser, and a check against rooms with known sizes | The check uses clean, invented rooms. It does not predict accuracy on your scan. |

Do not use a plan for construction. Compare the main dimensions with a tape measure first.

## Plan a home

1. Scan with a phone or camera app that exports GLB, OBJ or PLY. Open the curtains and interior doors, sweep every wall up to the ceiling and include the floor. Points should be about 3 cm apart or closer. Furniture can stay.
2. Choose **Import files**. In **Original**, check the up axis and units, then choose **Detect floor plan**. Files can be up to 128 MiB, uncompressed and self-contained.
3. Review the plan before adding it. Select any door or window to change its type, wall, position or size. Add missing ones from the room panel. If a room has missing walls, use **Draft one room from bounds** or **Add room**.
4. Add furniture and drag it into place. Copy a layout before experimenting, and use groups to show or hide several items. Fit warnings compare footprints, not walking space.
5. Choose **Clean base** to export an unfurnished SVG or GLB. Exports contain generated geometry and labels, never the scan. Room names go into the file, so check them before sharing.

**Capture** shows where to stand in each room. Export its index and open it in the filming guide to print a sheet for every room.

A project holds up to 100 rooms. Use one project per floor.

![The same plan in 3D with the front walls lowered](docs/images/model.png)

## Use the command line

```sh
node bin/housing-kit.ts detect scan.glb --up Z --units m --out plan.json --svg plan.svg
```

This prints each room and any warnings. `--up` is `Y` (default) or `Z`. `--units` is `m` (default), `cm`, `mm`, `ft` or `in`. Open `plan.json` from the project menu to edit it. Existing files are never overwritten.

`npm run demo` measures detection on four invented rooms with known sizes:

```text
pass  furnished-home   24.46 m² (known 24.46)
pass  square-room      15.12 m² (known 15.12)
pass  angled-hall      9.68 m² (known 9.68)
pass  sharp-corner     10.50 m² (known 10.50)
```

Each run writes `runs/<id>/receipts.jsonl` in the [`kit-receipt/v1`](schema/receipt.json) format. A receipt records the measured result, the expected one and a hash of the scan.

Exit codes are 0 for success, 1 when detection or a check fails, and 2 for a bad command.

## What detection misses

Detection reads the strip of wall just below the ceiling. Door and window headers close each room there, and most furniture stays below it. It then looks for holes and recesses in each wall.

- Curved walls become straight pieces or square corners.
- Angled walls need to be about 40 cm or longer and lean at least 15 cm over their length. Smaller ones become square corners.
- Closed doors must sit at least 4 cm behind the wall face. Flush doors, and glass level with the wall, are missed.
- Doors narrower than 55 cm and windows narrower than 35 cm are ignored.
- Cabinets that reach the ceiling count as walls.
- Rooms joined by an opening with nothing above it can become one room.
- Furniture and curtains can hide openings. The review says how many wall areas were hidden.
- Only the lowest level of a multi-storey scan is used.

## Keep your files

The app saves projects and copies of imported files in this browser. Clearing site data, changing browser or moving the app removes access to them. If the header says **Not saved** or **Session only**, export before closing. Use one tab per project.

**Project JSON** holds measurements, layouts, notes and file names, but not the original files. Keep those separately. After opening a backup, import the same files again to reconnect them.

## Develop

The source is TypeScript that Node.js runs directly, with no compile step. `npm run typecheck` checks the types and `npm test` checks detection and the command line. For the browser checks, run `npx playwright install chromium` once, then `npm run test:browser`. Both use invented rooms.

## Contributing and distribution

Housing Kit uses the [MIT License](LICENSE). The browser build includes Three.js, polygon-clipping, SplayTree and robust-predicates under their own licenses. See [NOTICE](NOTICE) and [third-party notices](THIRD_PARTY_NOTICES.md). Read the [contributor guide](CONTRIBUTING.md) and [security policy](SECURITY.md). This is a source distribution. The package stays private to prevent accidental publication to npm.
