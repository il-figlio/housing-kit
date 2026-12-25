import {
  home,
  room,
  example,
  newLayout,
  id,
  presets,
  piece,
  visible,
  issues,
  round,
  readProject,
  validate,
  area,
  core,
  edges,
  opening,
  openingKinds,
  type Axis,
  type Edge,
  type GuideEntry,
  type GuideIndex,
  type IndexedFile,
  type Item,
  type Opening,
  type OpeningKind,
  type Project,
  type Room,
} from "./model.ts";
import { plan, esc } from "./plan.ts";
import { samples, reconstruct, type DetectedRoom } from "./detect.ts";
import { preview, exportModel, sceneModel, scan, dispose } from "./scene.ts";

type Blobs = Map<string, File>;
type Saved = { data: Project; files: Blobs; updated: number };
type Mode = "plan" | "model" | "capture" | "source";
// Values read from a form. validate() checks them before they are kept.
type Values = Record<string, any>;

const $ = <E extends HTMLElement = HTMLElement>(q: string) =>
    document.querySelector<E>(q)!,
  chosen = (e: Event) => (e.target as HTMLInputElement).value,
  stage = $("#stage"),
  panel = $("#panel"),
  library = $("#library"),
  dialog = $<HTMLDialogElement>("dialog");
let data = example(),
  key = id(),
  files: Blobs = new Map(),
  undo: { data: Project; files: Blobs }[] = [],
  mode: Mode = "plan",
  selected = "",
  fileId = "",
  focus = "",
  filter = "",
  cleanup: (() => void) | null = null,
  revision = 0,
  db: IDBDatabase | null = null,
  notice: ReturnType<typeof setTimeout> | undefined,
  found: { file: string; rooms: DetectedRoom[] } | undefined;
const layout = () => data.layouts[data.active],
  item = () => layout()?.items.find((i) => i.id === selected),
  gap = () => {
    for (const r of data.rooms)
      for (const o of r.openings || []) if (o.id === selected) return { r, o };
  },
  asset = () => data.files.find((f) => f.id === fileId),
  target = () => data.rooms.find((r) => r.id === focus) || data.rooms[0];
const btn = (action: string, label: string, cls = "") =>
  `<button class="${cls}" data-do="${action}">${esc(label)}</button>`;
const opt = (v: unknown, s: string, active: unknown) =>
  `<option value="${esc(v)}" ${v === active ? "selected" : ""}>${esc(s)}</option>`;
const field = (k: string, label: string, v: unknown, type = "text") =>
  `<label>${label}<input name="${k}" type="${type}" value="${esc(v)}" step="any" maxlength="120" required></label>`;
const dims = (o: Values, fields: Record<string, string>) =>
  `<div class="grid">${Object.entries(fields)
    .map(([k, s]) => field(k, s, round(o[k]), "number"))
    .join("")}</div>`;
const choices = (value: string, empty: string) =>
  opt("", empty, value) +
  data.rooms.map((r) => opt(r.id, r.name, value)).join("");
const notes = (o: { notes?: string }) =>
  `<label>Notes<textarea name="notes" rows="2">${esc(o.notes || "")}</textarea></label>`;
const form = (body: string, text = "Apply changes") =>
  `<form>${body}<button class="primary wide">${text}</button></form>`;
function message(text: string) {
  const a = $("[role=alert]");
  a.hidden = false;
  a.textContent = text;
  clearTimeout(notice);
  notice = setTimeout(() => (a.hidden = true), 6000);
}
function modal(content: string) {
  dialog.innerHTML =
    '<button aria-label="Close" class="close" data-do="close">×</button>' +
    content;
  if (!dialog.open) dialog.showModal();
}
function download(name: string, content: BlobPart, type: string) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

// Store browser-local files alongside the project. JSON backups deliberately exclude them.
function storage<T>(op: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db!.transaction("homes", "readwrite"),
      request = op(tx.objectStore("homes"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
async function save() {
  if (!db) {
    $("#saved").textContent = "Session only";
    return;
  }
  $("#saved").textContent = "Saving…";
  try {
    const attached = new Map(
      data.files
        .filter((f) => files.has(f.id))
        .map((f) => [f.id, files.get(f.id)!]),
    );
    await storage((s) =>
      s.put({ data, files: attached, updated: Date.now() }, key),
    );
    $("#saved").textContent = "Saved locally";
  } catch {
    $("#saved").textContent = "Not saved";
    message("Local save failed. Export a project and keep original files.");
  }
}
function open(d: Project, k = id(), blobs: Blobs = new Map()) {
  data = validate(d);
  key = k;
  files = blobs;
  undo = [];
  mode = "plan";
  selected = fileId = focus = filter = "";
  dialog.close();
  render();
  save();
}
function edit(fn: () => unknown) {
  const old = structuredClone(data),
    previousFiles = new Map(files);
  try {
    fn();
    validate(data);
  } catch (e) {
    data = old;
    files = previousFiles;
    message((e as Error).message);
    render();
    return false;
  }
  undo.push({ data: old, files: previousFiles });
  if (undo.length > 35) undo.shift();
  render();
  save();
  return true;
}
async function projects() {
  const records = db ? await storage<Saved[]>((s) => s.getAll()) : [],
    keys = db ? await storage((s) => s.getAllKeys()) : [];
  modal(
    `<h2>Projects</h2>${form(field("name", "Current project", data.name), "Rename")}<hr>${btn("new", "New home", "primary")} ${btn("open", "Open JSON")} ${btn("example", "Example")}<p>Open a project backup or an index from the capture guide. Reattach originals on this device.</p>${records.map((r, i) => `<div class="list">${btn("switch:" + i, r.data.name, keys[i] === key ? "active" : "")}${btn("delete:" + i, "Delete", "danger")}</div>`).join("")}<small>Projects and imported files stay in this browser. Clearing site data removes them.</small>`,
  );
  const rename = dialog.querySelector("form")!;
  rename.onsubmit = (e) => {
    e.preventDefault();
    if (edit(() => (data.name = values(rename).name))) dialog.close();
  };
  dialog
    .querySelectorAll<HTMLElement>('[data-do^="switch:"],[data-do^="delete:"]')
    .forEach(
      (b) =>
        (b.onclick = async (e) => {
          e.stopPropagation();
          const [a, at] = b.dataset.do!.split(":"),
            i = Number(at);
          if (a === "switch")
            open(records[i].data, String(keys[i]), records[i].files);
          else if (
            confirm("Delete this local project and its imported copies?")
          ) {
            await storage((s) => s.delete(keys[i]));
            if (keys[i] === key) open(home("New home"));
            else projects();
          }
        }),
    );
}
function showLibrary() {
  if (filter && !data.rooms.some((r) => r.id === filter)) filter = "";
  library.innerHTML = `<h2>${round(data.rooms.reduce((sum, r) => sum + area(r), 0))} m²</h2><small>${data.rooms.length} rooms · ${data.rooms.filter((r) => r.recorded).length} recorded</small><h3>Rooms</h3>${data.rooms.map((r) => `<div class="list"><button data-do="room:${r.id}" class="${r.id === focus ? "active" : ""}"><span>${area(r).toFixed(1)}</span>${r.recorded ? "✓ " : ""}${esc(r.name)}</button></div>`).join("")}${btn("newRoom", "+ Add room", "wide")}<hr><h3>File index · ${data.files.length}</h3><select id="filter" aria-label="Filter files by room">${choices(filter, "All rooms")}</select><input id="search" type="search" placeholder="Find files or notes" aria-label="Search files"><div id="results"></div><p>GLB, OBJ, PLY, photos and videos. Original files stay separate from your plan.</p>${btn("import", "Import files", "wide")}<hr><a href="guide.html" target="_blank" rel="noopener">Filming guide ↗</a>`;
  $("#filter").onchange = (e) => {
    filter = chosen(e);
    results();
  };
  $("#search").oninput = results;
  results();
}
function results() {
  const q = $<HTMLInputElement>("#search").value.toLowerCase();
  $("#results").innerHTML =
    data.files
      .filter(
        (f) =>
          (!filter || f.room === filter) &&
          [f.name, f.notes, f.type].join(" ").toLowerCase().includes(q),
      )
      .map(
        (f) =>
          `<div class="list"><button data-do="file:${f.id}" class="${f.id === fileId && mode === "source" ? "active" : ""}">${esc(f.name)}<small>${f.type} · ${esc(data.rooms.find((r) => r.id === f.room)?.name || "Unassigned")}</small></button></div>`,
      )
      .join("") || "<small>No matching files</small>";
}
function layoutPanel() {
  const l = layout(),
    i = item();
  if (i) {
    const warnings = visible(data).includes(i)
      ? issues(data, i)
      : ["Hidden in this layout"];
    panel.innerHTML =
      `${btn("back", "← Layout")}<h3>${esc(i.kind)} · metres</h3>${warnings.length ? `<p class="warn">${esc(warnings.join(" · "))}</p>` : ""}<div class="row">${btn("rotate", "Rotate 90°")}${btn("duplicate", "Duplicate")}</div>` +
      form(
        field("name", "Name", i.name) +
          field("group", "Group", i.group) +
          dims(i, {
            width: "Width",
            depth: "Depth",
            height: "Height",
            base: "Lift",
            x: "Centre X",
            z: "Centre Z",
            angle: "Rotation °",
          }) +
          field("color", "Finish", i.color, "color"),
      ) +
      `<div class="row">${btn("hide:" + i.id, i.hidden ? "Show" : "Hide")}${btn("removeItem", "Remove", "danger")}</div>`;
    bind((o) => Object.assign(i, o));
    return;
  }
  panel.innerHTML = `<h2>Layouts</h2><select id="layout" aria-label="Layout">${opt(-1, "Clean base", data.active) + data.layouts.map((a, j) => opt(j, a.name, data.active)).join("")}</select><div class="row">${btn("create", "+ New")}${l ? btn("copy", "Copy") + btn("clean", "Clean base") : ""}</div>`;
  $("#layout").onchange = (e) => edit(() => (data.active = +chosen(e)));
  if (!l) {
    panel.insertAdjacentHTML(
      "beforeend",
      "<p>Only measured rooms are visible. Choose a layout to restore its furniture.</p>",
    );
    return;
  }
  const groups = [...new Set(l.items.map((i) => i.group))];
  panel.insertAdjacentHTML(
    "beforeend",
    `<details><summary>Manage layout</summary>${form(field("name", "Layout name", l.name), "Rename")}${btn("removeLayout", "Remove layout", "danger")}</details><hr><h3>Add furniture</h3>${
      data.rooms.length
        ? `<select aria-label="Place in room" id="target">${data.rooms.map((r) => opt(r.id, r.name, target().id)).join("")}</select><div class="catalog">${Object.keys(
            presets,
          )
            .map((k) => btn("add:" + k, "＋ " + k))
            .join("")}</div>`
        : btn("newRoom", "Add a room first")
    }<h3>Items · ${visible(data).length} visible</h3>${groups
      .map(
        (g, j) =>
          `<div class="list">${btn("group:" + j, g + " · " + (l.muted.includes(g) ? "Show group" : "Hide group"), "active")}</div>${l.items
            .filter((i) => i.group === g)
            .map(
              (i) =>
                `<div class="list">${btn("item:" + i.id, i.name)}${btn("hide:" + i.id, i.hidden ? "Show" : "Hide")}</div>`,
            )
            .join("")}`,
      )
      .join(
        "",
      )}<small>Fit checks use rectangular footprints. Check doors and walking space by hand.</small>`,
  );
  if ($("#target")) $("#target").onchange = (e) => (focus = chosen(e));
  bind((o) => (l.name = o.name));
}
function values(form: HTMLFormElement) {
  const o: Values = {};
  for (const el of form.elements as unknown as HTMLInputElement[])
    if (el.name)
      o[el.name] = el.type === "number" ? el.valueAsNumber : el.value.trim();
  return o;
}
function bind(fn: (o: Values) => void) {
  const form = panel.querySelector("form")!;
  form.onsubmit = (e) => {
    e.preventDefault();
    edit(() => fn(values(form)));
  };
}
function roomPanel(r: Room) {
  panel.innerHTML =
    `${btn("back", "← Layouts")}<h3>Room · metres</h3>` +
    form(
      field("name", "Room name", r.name) +
        dims(r, {
          w: "Width",
          h: "Depth",
          height: "Ceiling",
          x: "Left offset",
          z: "Top offset",
        }) +
        notes(r),
    ) +
    `<p>Offsets start at the top left of your plan. Changing a room leaves items at their original coordinates.</p><div class="row">${btn("capture", "Film room")}${btn("removeRoom", "Remove room", "danger")}</div>`;
  bind((o) => Object.assign(r, o));
  panel.insertAdjacentHTML(
    "beforeend",
    `<hr><h3>Doors and windows</h3>${(r.openings || []).map((o) => `<div class="list">${btn("gap:" + o.id, `${title(o.kind)} · ${round(o.width)} m`)}</div>`).join("")}<div class="row">${btn("addGap:door", "+ Door")}${btn("addGap:window", "+ Window")}</div>`,
  );
}
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
function wallName(e: Edge) {
  if (Math.min(Math.abs(e.dx), Math.abs(e.dz)) > 0.05)
    return `Angled wall · ${round(e.length)} m`;
  const side =
    Math.abs(e.dx) > 0.7
      ? e.nz < 0
        ? "Top"
        : "Bottom"
      : e.nx < 0
        ? "Left"
        : "Right";
  return `${side} wall · ${round(e.length)} m`;
}
// Walls run clockwise, so measure every position from the left or top corner.
const reversed = (e: Edge) =>
  (Math.abs(e.dx) > Math.abs(e.dz) ? e.dx : e.dz) < 0;
function openingPanel({ r, o }: { r: Room; o: Opening }) {
  const walls = edges(r),
    e = walls[o.edge],
    near = o.at * e.length - o.width / 2,
    from = reversed(e) ? e.length - near - o.width : near;
  panel.innerHTML =
    `${btn("room:" + r.id, "← " + r.name)}<h3>Opening · metres</h3>` +
    form(
      `<label>Type<select name="kind">${openingKinds.map((k) => opt(k, title(k), o.kind)).join("")}</select></label><label>Wall<select name="edge">${walls.map((w) => opt(String(w.index), wallName(w), String(o.edge))).join("")}</select></label>` +
        dims(
          { ...o, from },
          {
            from: "From left or top",
            width: "Width",
            base: "Sill height",
            height: "Height",
          },
        ),
    ) +
    btn("removeGap", "Remove", "danger");
  bind((v) => {
    const wall = walls[v.edge],
      mid = v.from + v.width / 2;
    Object.assign(o, {
      kind: v.kind,
      edge: +v.edge,
      width: v.width,
      base: v.base,
      height: v.height,
      at: (reversed(wall) ? wall.length - mid : mid) / wall.length,
    });
  });
}
function capturePanel(r: Room) {
  panel.innerHTML = `<h2>Film ${esc(r.name)}</h2><select id="chooseRoom" aria-label="Filming room">${data.rooms.map((a) => opt(a.id, a.name, r.id)).join("")}</select><p>Landscape · 1× · 30–60 seconds</p><ol type="A"><li>Face across the room. Sweep from floor to ceiling.</li><li>Move to the opposite side and look back at the first corner.</li><li>Pan along the wall. Show openings, fixtures and utilities.</li></ol><p>For automatic detection, use a 3D scanning app and export GLB, OBJ or PLY. Open curtains and interior doors, and sweep every wall up to the ceiling.</p><p>Skip blocked stops. Leave furniture in place, capture bare finishes and avoid reflections. Check width, depth and a diagonal with a tape.</p>${form(notes(r), "Save notes")}<div class="row">${btn("recorded", r.recorded ? "✓ Recorded" : "Mark recorded")}${btn("import", "Index files")}</div>${btn("transfer", "Export guide index", "wide")}<p>Open the index in the <a href="guide.html" target="_blank" rel="noopener">filming guide ↗</a> to print every room.</p>`;
  $("#chooseRoom").onchange = (e) => {
    focus = chosen(e);
    render();
  };
  bind((o) => (r.notes = o.notes));
}
function sourcePanel(f: IndexedFile) {
  panel.innerHTML =
    `<h2>${esc(f.name)}</h2><p>${f.type} · ${(f.size / 1048576).toFixed(2)} MiB</p>` +
    form(
      `<label>Assign to room<select name="room">${choices(f.room, "Unassigned")}</select></label>` +
        notes(f),
      "Update index",
    );
  bind((o) => Object.assign(f, o));
  if (f.type === "scan")
    panel.insertAdjacentHTML(
      "beforeend",
      `<hr><h3>Scan bounds · metres</h3><h2>${f.w} × ${f.h} × ${f.height}</h2><p>Width × depth × height · ${Number(f.vertices).toLocaleString()} vertices</p><div class="grid"><label>Up axis<select id="axis">${["Y", "Z"].map((a) => opt(a, a, f.axis)).join("")}</select></label><label>Source units<select id="scale">${[
        [1, "Metres"],
        [0.01, "cm"],
        [0.001, "mm"],
        [0.3048, "Feet"],
        [0.0254, "Inches"],
      ]
        .map(([n, t]) => opt(n, String(t), f.scale))
        .join(
          "",
        )}</select></label></div>${files.has(f.id) ? btn("detect", "Detect floor plan", "wide primary") : ""}<p>Finds rooms, doors and windows. You review the plan before it is added.</p>${btn("derive", "Draft one room from bounds", "wide")}<p>Use bounds when a single aligned room has missing walls. No textures or objects transfer.</p>`,
    );
  panel.insertAdjacentHTML(
    "beforeend",
    `<hr>${btn("unlink", "Remove from index", "danger")}`,
  );
  if (f.type === "scan")
    for (const k of ["#axis", "#scale"]) {
      const select = $<HTMLSelectElement>(k);
      select.disabled = !files.has(f.id);
      select.onchange = async () => {
        const settings = {
            axis: $<HTMLSelectElement>("#axis").value as Axis,
            scale: +$<HTMLSelectElement>("#scale").value,
          },
          token = revision;
        try {
          const result = await scan(files.get(f.id)!, settings);
          dispose(result.group);
          if (token === revision)
            edit(() => Object.assign(f, settings, result.metrics));
        } catch (e) {
          message((e as Error).message);
        }
      };
    }
}
async function render() {
  const token = ++revision;
  if (!data.rooms.some((r) => r.id === focus)) focus = "";
  cleanup?.();
  cleanup = null;
  stage.replaceChildren();
  const r = target(),
    f = asset();
  if ((mode === "source" && !f) || (!r && mode !== "source")) mode = "plan";
  $("#project").textContent = data.name + " ▾";
  $<HTMLButtonElement>("#undo").disabled = !undo.length;
  $<HTMLButtonElement>("#source").disabled = !data.files.length;
  for (const b of document.querySelectorAll("nav button"))
    b.classList.toggle("active", mode === b.id);
  showLibrary();
  const roomChoice = data.rooms.find((a) => a.id === selected),
    opened = gap();
  if (mode === "source") sourcePanel(f!);
  else if (mode === "capture") capturePanel(r);
  else if (roomChoice) roomPanel(roomChoice);
  else if (opened) openingPanel(opened);
  else layoutPanel();
  if (data.name === "Garden flat · Example" && mode === "plan" && !selected)
    panel.insertAdjacentHTML(
      "afterbegin",
      btn("new", "Start your own home", "wide primary") + "<hr>",
    );
  $("#hint").textContent = {
    plan: "Select a room, door or window to edit · Drag furniture to arrange · Metres",
    model: "Drag to orbit · Scroll to zoom · Front walls lowered",
    capture: "Suggested stops only · Follow the arrows where safe",
    source: "Private original · Excluded from plan and 3D exports",
  }[mode];
  try {
    if (mode === "source" && f) {
      const file = files.get(f.id);
      if (!file) {
        stage.innerHTML = `<div class="empty">Original not stored here. Import the same file to reconnect it.<br>${btn("import", "Import files")}</div>`;
        return;
      }
      if (f.type === "scan") {
        stage.textContent = "Opening scan…";
        const { group } = await scan(file, f);
        if (token !== revision) {
          dispose(group);
          return;
        }
        cleanup = preview(stage, group);
      } else {
        const m = document.createElement(f.type === "photo" ? "img" : "video"),
          url = URL.createObjectURL(file);
        if (m instanceof HTMLVideoElement) m.controls = true;
        m.src = url;
        m.onerror = () => {
          if (token === revision)
            stage.textContent =
              "This browser cannot preview the file. It is still indexed.";
        };
        stage.append(m);
        cleanup = () => URL.revokeObjectURL(url);
      }
    } else if (!r)
      stage.innerHTML = `<div class="empty"><h2>Start your floor plan</h2><p>Import a 3D scan to detect rooms, doors and windows, or enter the first two wall lengths.</p>${btn("import", "Import files", "primary")} ${btn("newRoom", "Add room")}</div>`;
    else if (mode === "model") cleanup = preview(stage, sceneModel(data, true));
    else stage.innerHTML = plan(data, selected, mode === "capture" ? r : null);
  } catch (e) {
    if (token === revision)
      stage.textContent = "Preview unavailable. " + (e as Error).message;
  }
}
function addRoom(f?: IndexedFile) {
  const r = room(
    "Room " + (data.rooms.length + 1),
    round(Math.max(0, ...data.rooms.map((r) => r.x + r.w))),
    0,
    f?.w ?? 4,
    f?.h ?? 3,
  );
  r.height = f?.height || 2.6;
  modal(
    `<h2>${f ? "Review scan bounds" : "Add room"}</h2><p>Metres. Check the dimensions and use offsets from a common origin. Rooms cannot overlap.</p>${form(field("name", "Room name", r.name) + dims(r, { w: "Width", h: "Depth", height: "Ceiling", x: "Left offset", z: "Top offset" }), "Add to plan")}<p class="danger"></p>`,
  );
  const add = dialog.querySelector("form")!;
  add.onsubmit = (e) => {
    e.preventDefault();
    Object.assign(r, values(add));
    try {
      validate({ ...data, rooms: [...data.rooms, r] });
    } catch (e) {
      dialog.querySelector(".danger")!.textContent = (e as Error).message;
      return;
    }
    dialog.close();
    edit(() => {
      data.rooms.push(r);
      if (f) f.room = r.id;
      focus = r.id;
      selected = "";
      mode = "plan";
    });
  };
}
async function detect(f: IndexedFile) {
  const token = revision,
    old = $("#saved").textContent;
  document.body.inert = true;
  $("#saved").textContent = "Finding rooms…";
  await new Promise((r) => setTimeout(r, 50));
  try {
    const { group } = await scan(files.get(f.id)!, f);
    let points;
    try {
      points = samples(group);
    } finally {
      dispose(group);
    }
    const result = reconstruct(points);
    if (token !== revision) return;
    found = { file: f.id, rooms: result.rooms };
    const count = (kind: OpeningKind, s: string) => {
      const n = result.rooms
        .flatMap((r) => r.openings)
        .filter((o) => o.kind === kind).length;
      return `${n} ${s}${n === 1 ? "" : "s"}`;
    };
    const review = { ...home("Review"), rooms: result.rooms };
    validate(review);
    modal(
      `<h2>Review detected plan</h2><p>${result.rooms.length} room${result.rooms.length === 1 ? "" : "s"} · ${count("door", "door")} · ${count("window", "window")} · ${count("opening", "wide opening")}</p><div class="review">${plan(review)}</div>${result.notes.map((s) => `<p class="warn">${esc(s)}</p>`).join("")}<p>Compare with a tape measure. You can correct every room, door and window after adding it.</p>${data.rooms.length ? `${btn("adopt:replace", "Replace current rooms", "primary")} ${btn("adopt:beside", "Add beside them")}<p>Replacing clears current rooms, their notes and file assignments. Undo restores them.</p>` : btn("adopt:replace", "Use this plan", "primary")}`,
    );
  } finally {
    document.body.inert = false;
    $("#saved").textContent = old;
  }
}
function adopt(how: string) {
  const { rooms, file } = found!;
  dialog.close();
  return edit(() => {
    const shift =
      how === "beside" ? Math.max(...data.rooms.map((r) => r.x + r.w)) + 1 : 0;
    if (how === "replace") {
      data.rooms = [];
      for (const f of data.files) f.room = "";
    }
    let n = 0;
    for (const r of rooms) {
      do r.name = "Room " + ++n;
      while (data.rooms.some((o) => o.name === r.name));
      r.x = round(r.x + shift);
      data.rooms.push(r);
    }
    if (rooms.length === 1)
      data.files.find((f) => f.id === file)!.room = rooms[0].id;
    focus = rooms[0].id;
    selected = "";
    mode = "plan";
  });
}
function indexForGuide(): GuideIndex {
  const entry = (
    key: string,
    o: { recorded?: boolean; notes?: string },
  ): GuideEntry => ({
    files: data.files.filter((f) => f.room === key).map((f) => f.name),
    done: !!o.recorded,
    notes: o.notes || "",
  });
  return {
    version: 1,
    walk: entry("", data),
    rooms: data.rooms.map((r) => {
      const c = core(r);
      return {
        ...entry(r.id, r),
        title: r.name,
        x: r.x,
        y: r.z,
        w: r.w,
        h: r.h,
        // Outline and largest clear rectangle, as fractions of width and depth
        ...(r.shape && {
          shape: r.shape,
          core: [(c.x - r.x) / r.w, (c.z - r.z) / r.h, c.w / r.w, c.h / r.h],
        }),
      };
    }),
  };
}
async function act(a: string, value = ""): Promise<unknown> {
  // Buttons appear only when the layout, item or file they act on exists.
  const l = layout()!,
    i = item()!,
    r = target(),
    f = asset()!;
  switch (a) {
    case "close":
      return dialog.close();
    case "project":
      return projects();
    case "new":
      return open(home("New home"));
    case "example":
      return open(example());
    case "open":
      dialog.close();
      return $("#load").click();
    case "undo":
      if (undo.length) {
        ({ data, files } = undo.pop()!);
        selected = "";
        save();
      }
      break;
    case "export":
      return modal(
        `<h2>Export</h2><p>Project JSON includes every layout, notes and file names. Keep the original scans and media separately.</p>${btn("json", "Project JSON", "wide primary")}<hr><p>${esc(l?.name || "Clean base")} · Visible geometry only. Originals are never embedded.</p>${data.rooms.length ? btn("svg", "SVG plan") + " " + btn("glb", "3D GLB") + " " + btn("print", "Print plan") : "Add a room for geometry exports."}`,
      );
    case "json":
      dialog.close();
      return download(
        "housing-kit.json",
        JSON.stringify(data, null, 2),
        "application/json",
      );
    case "transfer":
      return download(
        "capture-index.json",
        JSON.stringify(indexForGuide()),
        "application/json",
      );
    case "svg":
      dialog.close();
      return download("plan.svg", plan(data), "image/svg+xml");
    case "glb":
      dialog.close();
      return download(
        "layout.glb",
        await exportModel(data),
        "model/gltf-binary",
      );
    case "print":
      dialog.close();
      mode = "plan";
      selected = "";
      await render();
      return print();
    case "import":
      return $("#pick").click();
    case "file":
      fileId = value;
      mode = "source";
      selected = "";
      break;
    case "unlink":
      return edit(() => {
        data.files = data.files.filter((o) => o !== f);
        files.delete(f.id);
        fileId = data.files[0]?.id || "";
      });
    case "detect":
      return detect(f);
    case "adopt":
      return adopt(value);
    case "gap":
      selected = value;
      break;
    case "addGap":
      return edit(() => {
        // Use the longest wall with a clear middle, or the longest wall.
        const walls = edges(r).sort((a, b) => b.length - a.length),
          free = walls.find(
            (e) => !(r.openings || []).some((o) => o.edge === e.index),
          ),
          e = free || walls[0],
          o = opening(value as OpeningKind, e.index, 0.5);
        o.width = Math.min(o.width, e.length);
        o.height = Math.min(o.height, r.height - o.base);
        (r.openings ??= []).push(o);
        selected = o.id;
      });
    case "removeGap":
      return edit(() => {
        const { r, o } = gap()!;
        r.openings = r.openings!.filter((v) => v !== o);
        focus = selected = r.id;
      });
    case "newRoom":
      return addRoom();
    case "derive":
      return addRoom(f);
    case "room":
      focus = value;
      if (mode !== "capture") {
        selected = value;
        mode = "plan";
      }
      break;
    case "recorded":
      return edit(() => (r.recorded = !r.recorded));
    case "removeRoom":
      if (
        confirm(
          "Remove the room? Indexed files become unassigned. Furniture stays in place.",
        )
      )
        return edit(() => {
          data.rooms = data.rooms.filter((o) => o !== r);
          for (const f of data.files) if (f.room === r.id) f.room = "";
          focus = selected = "";
        });
      return;
    case "plan":
    case "model":
    case "capture":
    case "source":
      mode = a;
      selected = "";
      if (!asset()) fileId = data.files[0]?.id || "";
      break;
    case "back":
      selected = "";
      break;
    case "create":
    case "copy":
      return edit(() => {
        const copy = a === "copy" ? structuredClone(l) : newLayout("");
        for (const i of copy.items) i.id = id();
        copy.name = "Layout " + (data.layouts.length + 1);
        data.active = data.layouts.push(copy) - 1;
      });
    case "removeLayout":
      return edit(() => {
        data.layouts.splice(data.active, 1);
        data.active = -1;
      });
    case "clean":
      return edit(() => (data.active = -1));
    case "add":
      return edit(() => {
        const c = core(r),
          obj = piece(value, c.x + c.w / 2, c.z + c.h / 2);
        l.items.push(obj);
        l.muted = l.muted.filter((g) => g !== obj.group);
        selected = obj.id;
      });
    case "item":
      selected = value;
      break;
    case "group":
      return edit(() => {
        const g = [...new Set(l.items.map((i) => i.group))][+value];
        l.muted = l.muted.includes(g)
          ? l.muted.filter((s) => s !== g)
          : [...l.muted, g];
      });
    case "hide":
      return edit(() => {
        const obj = l.items.find((i) => i.id === value)!;
        obj.hidden = !obj.hidden;
      });
    case "rotate":
      return edit(() => (i.angle = (i.angle + 90) % 360));
    case "duplicate":
      return edit(() => {
        selected = id();
        l.items.push({ ...i, x: i.x + 0.25, id: selected });
      });
    case "removeItem":
      return edit(() => {
        l.items = l.items.filter((o) => o !== i);
        selected = "";
      });
    default:
      return;
  }
  render();
}
document.onclick = (e) => {
  const b = (e.target as Element).closest("button");
  if (!b || b.form) return;
  const [action, value] = (b.dataset.do || b.id).split(":");
  act(action, value).catch((e) => message(e.message));
};
const load = $<HTMLInputElement>("#load"),
  pick = $<HTMLInputElement>("#pick");
load.onchange = async () => {
  const file = load.files![0];
  load.value = "";
  if (!file) return;
  try {
    open(readProject(JSON.parse(await file.text())));
  } catch (e) {
    message("Could not open project. " + (e as Error).message);
  }
};
pick.onchange = async () => {
  const input = [...pick.files!],
    project = key,
    roomID = mode === "capture" ? target().id : filter || focus || "";
  pick.value = "";
  const errors: string[] = [],
    incoming: (IndexedFile & { file: File })[] = [];
  document.body.inert = true;
  $("#saved").textContent = "Indexing…";
  try {
    for (const file of input) {
      try {
        const type = /\.(obj|ply|glb)$/i.test(file.name)
          ? "scan"
          : file.type.startsWith("image/")
            ? "photo"
            : file.type.startsWith("video/")
              ? "video"
              : "";
        if (!type) throw Error("Use a GLB, OBJ, PLY, image or video.");
        const old = data.files.find(
          (f) =>
            f.name === file.name &&
            (!f.size || f.size === file.size) &&
            !files.has(f.id) &&
            !incoming.some((o) => o.id === f.id),
        );
        const info: IndexedFile = {
          id: id(),
          notes: "",
          room: roomID,
          ...old,
          type,
          name: file.name,
          size: file.size,
        };
        if (type === "scan") {
          info.axis ??= "Y";
          info.scale ??= 1;
          const { metrics, group } = await scan(file, info);
          dispose(group);
          Object.assign(info, metrics);
        }
        incoming.push({ ...info, file });
      } catch (err) {
        errors.push(file.name + ": " + (err as Error).message);
      }
    }
    if (project !== key) return;
    if (incoming.length)
      edit(() => {
        for (const { file, ...info } of incoming) {
          files.set(info.id, file);
          const prior = data.files.find((f) => f.id === info.id);
          if (prior) Object.assign(prior, info);
          else data.files.push(info);
        }
        fileId = incoming[0].id;
        mode = "source";
        selected = filter = "";
      });
    else save();
    if (errors.length) message(errors.join(" · "));
  } finally {
    document.body.inert = false;
  }
};
let drag: {
  node: SVGGElement;
  i: Item;
  startX: number;
  startY: number;
  scale: number;
} | null = null;
stage.onpointerdown = (e) => {
  if (mode !== "plan" || !e.isPrimary) return;
  const node = (e.target as Element).closest<SVGGElement>("[data-item]");
  if (!node) return;
  const i = layout()!.items.find((o) => o.id === node.dataset.item)!;
  stage.setPointerCapture(e.pointerId);
  drag = {
    node,
    i,
    startX: e.clientX,
    startY: e.clientY,
    scale: node.getScreenCTM()!.a,
  };
};
stage.onpointermove = (e) => {
  if (drag && e.isPrimary)
    drag.node.setAttribute(
      "transform",
      `translate(${(e.clientX - drag.startX) / drag.scale} ${(e.clientY - drag.startY) / drag.scale})`,
    );
};
stage.onpointercancel = () => {
  if (drag) drag.node.removeAttribute("transform");
  drag = null;
};
stage.onpointerup = (e) => {
  if (!drag || !e.isPrimary) return;
  const { i, startX, startY, scale } = drag;
  drag = null;
  selected = i.id;
  const dx = e.clientX - startX,
    dz = e.clientY - startY;
  if (Math.hypot(dx, dz) < 4) return render();
  edit(() => {
    i.x = round(i.x + dx / scale);
    i.z = round(i.z + dz / scale);
  });
};
stage.onclick = (e) => {
  if (mode !== "plan") return;
  const at = (q: string) => (e.target as Element).closest<SVGElement>(q),
    o = at("[data-opening]"),
    r = at("[data-room]");
  if (o) act("gap", o.dataset.opening);
  else if (r) act("room", r.dataset.room);
};
async function start() {
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      // Keeps the name used before the rename so saved projects still open.
      const request = indexedDB.open("room-notes", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("homes");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const all = await storage<Saved[]>((s) => s.getAll()),
      keys = await storage((s) => s.getAllKeys());
    if (all.length) {
      const recent = all.reduce((a, b) => (a.updated > b.updated ? a : b));
      return open(recent.data, String(keys[all.indexOf(recent)]), recent.files);
    }
  } catch {
    db = null;
    message("Local storage unavailable. Export JSON before closing.");
  }
  render();
  save();
}
start();
