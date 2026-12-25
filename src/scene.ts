import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import {
  visible,
  round,
  outline,
  edges,
  facing,
  holes,
  type Edge,
  type IndexedFile,
  type Metrics,
  type Project,
  type Room,
} from "./model.ts";

// Any node of a loaded scan. Only some nodes have something to draw.
export type Shape = T.Object3D & {
  isMesh?: boolean;
  isPoints?: boolean;
  geometry?: T.BufferGeometry;
  material?: T.Material | T.Material[];
};

export async function scan(
  file: File,
  info: Pick<IndexedFile, "axis" | "scale">,
): Promise<{ group: T.Group; metrics: Metrics }> {
  if (file.size > 128 * 1024 ** 2) throw Error("Export a scan under 128 MiB.");
  const group = new T.Group();
  if (/\.glb$/i.test(file.name)) {
    const bytes = await file.arrayBuffer();
    if (new DataView(bytes).getUint32(0, true) !== 0x46546c67)
      throw Error("Expected binary glTF.");
    const manager = new T.LoadingManager();
    manager.setURLModifier((url) => {
      if (!url.startsWith("blob:") && !url.startsWith("data:"))
        throw Error("Use an embedded GLB without external files.");
      return url;
    });
    group.add((await new GLTFLoader(manager).parseAsync(bytes, "")).scene);
  } else if (/\.obj$/i.test(file.name))
    group.add(new OBJLoader().parse(await file.text()));
  else if (/\.ply$/i.test(file.name)) {
    const geometry = new PLYLoader().parse(await file.arrayBuffer());
    const vertexColors = !!geometry.attributes.color;
    if (geometry.index) {
      geometry.computeVertexNormals();
      group.add(
        new T.Mesh(
          geometry,
          new T.MeshStandardMaterial({ vertexColors, side: T.DoubleSide }),
        ),
      );
    } else
      group.add(
        new T.Points(
          geometry,
          new T.PointsMaterial({
            vertexColors,
            size: 2,
            sizeAttenuation: false,
          }),
        ),
      );
  } else throw Error("Use GLB, OBJ or PLY.");
  group.rotation.x = info.axis === "Z" ? -Math.PI / 2 : 0;
  group.scale.setScalar(info.scale ?? 1);
  let count = 0;
  group.traverse((o: Shape) => {
    count += o.geometry?.attributes.position?.count || 0;
  });
  const size = new T.Box3().setFromObject(group, true).getSize(new T.Vector3());
  if (!count || !Number.isFinite(size.length()) || size.length() === 0) {
    dispose(group);
    throw Error("No usable scan geometry.");
  }
  return {
    group,
    metrics: {
      w: round(size.x),
      h: round(size.z),
      height: round(size.y),
      vertices: count,
    },
  };
}
export function sceneModel(d: Project, cut = false) {
  const root = new T.Group();
  for (const r of d.rooms) {
    const g = new T.Group();
    g.name = r.name;
    root.add(g);
    const ring = outline(r),
      floor = new T.ExtrudeGeometry(
        new T.Shape(ring.map((v) => new T.Vector2(...v))),
        { depth: 0.1, bevelEnabled: false },
      ).rotateX(Math.PI / 2);
    g.add(new T.Mesh(floor, new T.MeshStandardMaterial({ color: "#ede1cd" })));
    const walls = edges(r);
    for (const e of walls) walling(d, g, r, e, walls, cut);
  }
  for (const item of visible(d)) {
    const { width: w, height: h, depth: t, color, kind } = item;
    const g = new T.Group();
    root.add(g);
    g.name = item.name;
    g.userData = { group: item.group, kind };
    g.position.set(item.x, item.base, item.z);
    g.rotation.y = (item.angle * Math.PI) / 180;
    const part = (
      x: number,
      y: number,
      z: number,
      a: number,
      b: number,
      c: number,
      m = color,
    ) => box(g, m, x * w, y * h, z * t, a * w, b * h, c * t);
    if (kind === "Desk" || kind === "Table") {
      part(0, 0.96, 0, 1, 0.08, 1);
      for (const x of [-0.45, 0.45])
        for (const z of [-0.41, 0.41])
          part(x, 0.46, z, 0.05, 0.92, 0.1, "#45443f");
    } else if (kind === "Shelving") {
      for (const x of [-0.48, 0.48]) part(x, 0.5, 0, 0.04, 1, 1);
      for (let j = 0; j <= 4; j++)
        part(0, 0.015 + j * 0.2425, 0, 0.92, 0.03, 1);
    } else if (kind === "Sofa") {
      part(0, 0.26, 0, 1, 0.52, 1);
      part(0, 0.76, -0.39, 1, 0.48, 0.22);
      for (const x of [-0.45, 0.45]) part(x, 0.635, 0.11, 0.1, 0.23, 0.78);
    } else if (kind === "Bed") {
      part(0, 0.21, 0, 1, 0.42, 1);
      part(0, 0.62, 0, 0.98, 0.4, 0.98, "#f4f3f0");
      part(0, 0.9, 0.15, 1, 0.2, 0.7);
    } else part(0, 0.5, 0, 1, 1, 1);
  }
  return root;
}
// Build one wall from solid panels around its doors and windows.
function walling(
  d: Project,
  g: T.Group,
  r: Room,
  e: Edge,
  walls: Edge[],
  cut: boolean,
) {
  const near = e.nx + e.nz > 0,
    limit = cut && near ? 0.18 : r.height,
    color = Math.abs(e.dx) > 0.7 ? "#f8f5ef" : "#e0e4df",
    gap = Math.min(...facing(d, r, e).map((f) => f.gap)),
    out = Number.isFinite(gap) ? Math.max(0.0275, gap / 2) : 0.0275,
    list = holes(d, r, e),
    // How far a wall runs past an outer corner to meet the next one.
    corner = (a: Edge, b: Edge) => {
      const turn = Math.atan2(
        a.dx * b.dz - a.dz * b.dx,
        a.dx * b.dx + a.dz * b.dz,
      );
      return turn > 0 ? out * Math.min(3, Math.tan(turn / 2)) : 0;
    },
    before = walls.at(e.index - 1)!,
    after = walls[(e.index + 1) % walls.length],
    panel = (
      a: number,
      b: number,
      low: number,
      high: number,
      material: string,
      thick = out + 0.0275,
    ) => {
      high = Math.min(high, limit);
      if (b - a < 0.001 || high - low < 0.001) return;
      const mid = (a + b) / 2,
        off = (out - 0.0275) / 2;
      const m = box(
        g,
        material,
        e.ax + e.dx * mid + e.nx * off,
        (low + high) / 2,
        e.az + e.dz * mid + e.nz * off,
        b - a,
        high - low,
        thick,
      );
      m.rotation.y = -Math.atan2(e.dz, e.dx);
      return m;
    };
  // Outer corners need the wall to run on by its own thickness.
  const stops = [
    -corner(before, e),
    ...list.flatMap((h) => [h.a, h.b]),
    e.length + corner(e, after),
  ].sort((a, b) => a - b);
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1], stops[i]],
      mid = (a + b) / 2;
    let low = 0;
    for (const h of list
      .filter((h) => h.a < mid && h.b > mid)
      .sort((a, b) => a.base - b.base)) {
      panel(a, b, low, h.base, color);
      low = Math.max(low, h.top);
    }
    panel(a, b, low, r.height, color);
  }
  for (const o of r.openings || []) {
    if (o.edge !== e.index) continue;
    const a = o.at * e.length - o.width / 2,
      b = a + o.width;
    if (o.kind === "window") {
      const glass = panel(a, b, o.base, o.base + o.height, "#9fcbdc", 0.02);
      if (glass)
        Object.assign(glass.material, { transparent: true, opacity: 0.45 });
    } else if (Number.isFinite(gap) && gap > 0.055)
      // Carry the floor through the thickness of the wall.
      box(
        g,
        "#ede1cd",
        e.ax + (e.dx * (a + b)) / 2 + (e.nx * gap) / 2,
        -0.05,
        e.az + (e.dz * (a + b)) / 2 + (e.nz * gap) / 2,
        o.width,
        0.1,
        gap,
      ).rotation.y = -Math.atan2(e.dz, e.dx);
  }
}
function box(
  g: T.Group,
  color: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  t: number,
) {
  const m = new T.Mesh(
    new T.BoxGeometry(w, h, t),
    new T.MeshStandardMaterial({ color }),
  );
  m.position.set(x, y, z);
  g.add(m);
  return m;
}
export function dispose(root: T.Object3D) {
  root.traverse((o: Shape) => {
    o.geometry?.dispose();
    for (const m of [o.material].flat())
      if (m) {
        for (const x of Object.values(m))
          if (x instanceof T.Texture) {
            x.image?.close?.();
            x.dispose();
          }
        m.dispose();
      }
  });
}
export async function exportModel(d: Project) {
  const root = sceneModel(d);
  try {
    // Binary export always returns a buffer.
    return (await new GLTFExporter().parseAsync(root, {
      binary: true,
    })) as ArrayBuffer;
  } finally {
    dispose(root);
  }
}
let shared: T.WebGLRenderer | undefined;
export function preview(container: HTMLElement, root: T.Object3D) {
  const renderer = (shared ??= new T.WebGLRenderer({
    antialias: true,
    alpha: true,
  }));
  container.replaceChildren(renderer.domElement);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(40, 1, 0.01, 1000),
    controls = new OrbitControls(camera, renderer.domElement);
  const light = new T.DirectionalLight(0xfff5e7, 2.15);
  light.position.set(4, 9, 5);
  scene.add(root, new T.HemisphereLight(0xffffff, 0xd5d9df, 1.8), light);
  const bounds = new T.Box3().setFromObject(root),
    radius = bounds.getSize(new T.Vector3()).length() / 2;
  bounds.getCenter(controls.target);
  camera.near = radius / 1000;
  camera.far = radius * 100;
  const draw = () => renderer.render(scene, camera);
  function resize() {
    const w = container.clientWidth,
      h = container.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.position
      .set(1, 1.5, 1.65)
      .normalize()
      .multiplyScalar((2.9 * radius) / Math.min(1, camera.aspect))
      .add(controls.target);
    controls.update();
    draw();
  }
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  return () => {
    observer.disconnect();
    controls.dispose();
    dispose(root);
    renderer.renderLists.dispose();
  };
}
