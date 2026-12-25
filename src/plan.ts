import {
  visible,
  bounds,
  round,
  outline,
  edges,
  facing,
  core,
  type Item,
  type Project,
  type Room,
} from "./model.ts";
export const esc = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function furniture(i: Item, selected: boolean) {
  const { width: w, depth: h, kind } = i;
  const rect = (x: number, z: number, a: number, b: number, color: string) =>
    `<rect x="${x * w}" y="${z * h}" width="${a * w}" height="${b * h}" rx="${Math.min(0.055, w * 0.06, h * 0.1)}" fill="${color}"/>`;
  let details = "";
  if (kind === "Sofa")
    details =
      rect(0.1, 0.23, 0.39, 0.7, "#ffffff44") +
      rect(0.51, 0.23, 0.39, 0.7, "#ffffff44");
  if (kind === "Bed")
    details =
      rect(0.03, 0.04, 0.94, 0.29, "#f6f6f4") +
      rect(0.05, 0.06, 0.42, 0.21, "#ffffff") +
      rect(0.53, 0.06, 0.42, 0.21, "#ffffff") +
      rect(0.02, 0.34, 0.96, 0.12, "#ffffff66");
  if (kind === "Desk")
    details =
      rect(0.23, 0.15, 0.54, 0.12, "#384f50") +
      rect(0.32, 0.45, 0.36, 0.24, "#ffffff88");
  if (kind === "Shelving")
    for (const a of [0.25, 0.5, 0.75])
      details += rect(a, 0, 0.015, 1, "#563e3544");
  return `<g data-item="${i.id}"><g transform="translate(${i.x} ${i.z}) rotate(${-i.angle}) translate(${-w / 2} ${-h / 2})"><rect width="${w}" height="${h}" rx=".045" fill="${i.color}" stroke="${selected ? "#00483e" : "#263d3b66"}" stroke-width="${selected ? 0.055 : 0.016}"/>${details}<path d="M${w * 0.34} ${h * 0.94}h${w * 0.32}" stroke="#16292966" stroke-width=".023"/></g></g>`;
}
function openings(d: Project, r: Room, line: number, selected: string) {
  const walls = edges(r);
  return (r.openings || [])
    .map((o) => {
      const e = walls[o.edge],
        mid = o.at * e.length,
        behind = facing(d, r, e).filter(
          (f) => f.from < mid && f.from + f.edge.length > mid,
        ),
        gap = Math.min(0.1, ...behind.map((f) => f.gap)),
        deep = behind.length ? Math.max(...behind.map((f) => f.gap)) : gap,
        x = mid - o.width / 2,
        y = -deep - line / 2,
        h = deep + line,
        color = o.id === selected ? "#cdeee2" : "#fffcf6",
        mark =
          o.kind === "window"
            ? `<path d="M${x} ${y}h${o.width}M${x} ${y + h / 2}h${o.width}M${x} ${y + h}h${o.width}" stroke="#3b7f97" stroke-width="${line * 0.22}"/>`
            : o.kind === "door"
              ? `<path d="M${x} ${y + h / 2}h${o.width}" stroke="#a8672f" stroke-width="${line * 0.3}"/>`
              : "";
      // A wider invisible strip keeps thin walls easy to tap.
      return `<g data-opening="${o.id}" transform="matrix(${e.dx} ${e.dz} ${-e.nx} ${-e.nz} ${e.ax} ${e.az})"><title>${o.kind} ${round(o.width)} m</title><rect x="${x}" y="${y - line}" width="${o.width}" height="${h + 2 * line}" fill="#fff" fill-opacity="0"/><rect x="${x}" y="${y}" width="${o.width}" height="${h}" fill="${color}"/>${mark}</g>`;
    })
    .join("");
}
export function plan(d: Project, selected = "", focus: Room | null = null) {
  const rooms = focus ? [focus] : d.rooms,
    b = bounds(rooms),
    pad = Math.max(b.w, b.h) * 0.09;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x - pad} ${b.z - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}" text-anchor="middle" font-family="system-ui,sans-serif" fill="#233d39" role="img" aria-label="Room plan in metres">`;
  const line = pad * 0.11,
    points = (r: Room) =>
      outline(r)
        .map((v) => v.join(","))
        .join(" ");
  // A wide stroke under every room fills the thickness of walls between them.
  for (const r of rooms)
    s += `<polygon points="${points(r)}" fill="none" stroke="#2c4140" stroke-width="${Math.max(line, 0.2)}"/>`;
  for (const r of rooms) {
    const c = core(r);
    const size = Math.min(
      pad * 0.34,
      c.h * 0.1,
      c.w / Math.max(7, r.name.length * 0.7),
    );
    s += `<g data-room="${r.id}"><polygon points="${points(r)}" fill="${r.id === selected ? "#e4f3ee" : "#fffcf6"}" stroke="#2c4140" stroke-width="${line}"/><g transform="translate(${c.x + c.w / 2} ${c.z + c.h * 0.63})" font-size="${size}"><text font-weight="600">${esc(r.name)}</text><text y="${size * 1.22}" font-size="${Math.min(size * 0.78, c.w / 14)}" fill="#516764">${round(r.w)} × ${round(r.h)} m</text></g></g>`;
  }
  for (const r of rooms) s += openings(d, r, line, selected);
  if (focus) {
    const c = core(focus),
      u = Math.min(c.w, c.h) * 0.054;
    const stops: [number, number, string, number][] = [
      [0.15, 0.83, "A", -38],
      [0.85, 0.17, "B", 142],
      [0.78, 0.83, "C", -90],
    ];
    for (const [x, y, t, angle] of stops)
      s += `<g transform="translate(${c.x + x * c.w} ${c.z + y * c.h}) scale(${u})" fill="#006958"><path transform="rotate(${angle})" d="M0 -.14H2V-.5L2.8 0 2 .5V.14H0Z"/><circle r="1"/><text y=".38" fill="white" font-size="1.1">${t}</text></g>`;
  } else for (const i of visible(d)) s += furniture(i, i.id === selected);
  s += `<g font-size="${pad * 0.28}" fill="#405855"><path d="M${b.x} ${b.z - pad * 0.48}h${b.w}" stroke="#8ca39e" stroke-width="${pad * 0.017}"/><text x="${b.x + b.w / 2}" y="${b.z - pad * 0.58}">${round(b.w)} m</text><text transform="translate(${b.x - pad * 0.35} ${b.z + b.h / 2}) rotate(-90)">${round(b.h)} m</text></g></svg>`;
  return s;
}
