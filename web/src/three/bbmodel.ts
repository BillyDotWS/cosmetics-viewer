// Builds three.js meshes from Mineplex's own Blockbench models (web/public/models, written by
// scripts/extract_visuals.py). Free-format .bbmodel: coordinates in pixels, 16 to a block, no
// mirroring, rotations in degrees applied Z then Y then X about each element's or group's origin.

import * as THREE from "three";
import { loadImage, material, pixelTexture } from "./assets";

type Vec3 = [number, number, number];
type Side = "north" | "south" | "east" | "west" | "up" | "down";

interface Face {
  uv: [number, number, number, number];
  texture: number;
  rotation?: number;
}

interface Element {
  uuid: string;
  from: Vec3;
  to: Vec3;
  origin?: Vec3;
  rotation?: Vec3;
  inflate?: number;
  faces: Partial<Record<Side, Face>>;
}

interface Group {
  name: string;
  uuid: string;
  origin?: Vec3;
  rotation?: Vec3;
  visibility?: boolean;
  children: Array<string | Group>;
}

interface Bbmodel {
  resolution: { width: number; height: number };
  elements: Element[];
  outliner: Array<string | Group>;
  textures: Array<{ source: string; width?: number; height?: number; uv_width?: number; uv_height?: number }>;
}

const PX = 1 / 16;
const DEG = Math.PI / 180;
const SIDES: Side[] = ["north", "south", "east", "west", "up", "down"];
const NORMALS: Record<Side, Vec3> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

/** A face's corners as seen from outside it, in the order top-left, top-right, bottom-right, bottom-left. */
function corners(side: Side, a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  switch (side) {
    case "north":
      return [v(b.x, b.y, a.z), v(a.x, b.y, a.z), v(a.x, a.y, a.z), v(b.x, a.y, a.z)];
    case "south":
      return [v(a.x, b.y, b.z), v(b.x, b.y, b.z), v(b.x, a.y, b.z), v(a.x, a.y, b.z)];
    case "east":
      return [v(b.x, b.y, b.z), v(b.x, b.y, a.z), v(b.x, a.y, a.z), v(b.x, a.y, b.z)];
    case "west":
      return [v(a.x, b.y, a.z), v(a.x, b.y, b.z), v(a.x, a.y, b.z), v(a.x, a.y, a.z)];
    case "up":
      return [v(a.x, b.y, a.z), v(b.x, b.y, a.z), v(b.x, b.y, b.z), v(a.x, b.y, b.z)];
    case "down":
      return [v(a.x, a.y, b.z), v(b.x, a.y, b.z), v(b.x, a.y, a.z), v(a.x, a.y, a.z)];
  }
}

function euler(r?: Vec3) {
  return new THREE.Euler((r?.[0] ?? 0) * DEG, (r?.[1] ?? 0) * DEG, (r?.[2] ?? 0) * DEG, "ZYX");
}

function elementGeometry(el: Element, model: Bbmodel): THREE.BufferGeometry {
  const origin = new THREE.Vector3(...(el.origin ?? [0, 0, 0]));
  const grow = el.inflate ?? 0;
  const a = new THREE.Vector3(Math.min(el.from[0], el.to[0]) - grow, Math.min(el.from[1], el.to[1]) - grow, Math.min(el.from[2], el.to[2]) - grow);
  const b = new THREE.Vector3(Math.max(el.from[0], el.to[0]) + grow, Math.max(el.from[1], el.to[1]) + grow, Math.max(el.from[2], el.to[2]) + grow);
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const geo = new THREE.BufferGeometry();
  // One draw group per texture, so a model with several textures keeps them apart.
  const byTexture = new Map<number, number[]>();

  for (const side of SIDES) {
    const face = el.faces[side];
    if (!face) continue;
    const tex = model.textures[face.texture];
    const uw = tex?.uv_width ?? model.resolution.width;
    const uh = tex?.uv_height ?? model.resolution.height;
    const [u1, v1, u2, v2] = face.uv;
    const quad = [
      [u1, v1],
      [u2, v1],
      [u2, v2],
      [u1, v2],
    ];
    const turn = (((face.rotation ?? 0) / 90) % 4 + 4) % 4;
    const base = positions.length / 3;
    corners(side, a, b).forEach((c, k) => {
      const [u, v] = quad[(k - turn + 4) % 4];
      positions.push((c.x - origin.x) * PX, (c.y - origin.y) * PX, (c.z - origin.z) * PX);
      uvs.push(u / uw, 1 - v / uh);
      normals.push(...NORMALS[side]);
    });
    const list = byTexture.get(face.texture) ?? [];
    list.push(base, base + 3, base + 1, base + 1, base + 3, base + 2);
    byTexture.set(face.texture, list);
  }
  for (const [texture, list] of byTexture) {
    geo.addGroup(index.length, list.length, texture);
    index.push(...list);
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}

const cache = new Map<string, Promise<Bbmodel>>();

/** A Mineplex custom model, facing the camera like the vanilla mobs. */
export async function customModel(name: string): Promise<THREE.Object3D> {
  let pending = cache.get(name);
  if (!pending) {
    pending = fetch(`/models/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`model ${name}`);
      return r.json();
    });
    cache.set(name, pending);
  }
  const model = await pending;
  const materials = await Promise.all(model.textures.map(async (t) => material(pixelTexture(await loadImage(t.source)))));
  const elements = new Map(model.elements.map((e) => [e.uuid, e]));

  const place = (node: string | Group, parent: THREE.Object3D, parentOrigin: THREE.Vector3) => {
    if (typeof node === "string") {
      const el = elements.get(node);
      if (!el) return;
      const origin = new THREE.Vector3(...(el.origin ?? [0, 0, 0]));
      const mesh = new THREE.Mesh(elementGeometry(el, model), materials);
      mesh.position.copy(origin).sub(parentOrigin).multiplyScalar(PX);
      mesh.rotation.copy(euler(el.rotation));
      parent.add(mesh);
      return;
    }
    if (node.visibility === false) return;
    const origin = new THREE.Vector3(...(node.origin ?? [0, 0, 0]));
    const group = new THREE.Group();
    group.name = node.name;
    group.position.copy(origin).sub(parentOrigin).multiplyScalar(PX);
    group.rotation.copy(euler(node.rotation));
    parent.add(group);
    for (const child of node.children) place(child, group, origin);
  };

  const root = new THREE.Group();
  for (const node of model.outliner) place(node, root, new THREE.Vector3());
  // Blockbench models face north (-Z); turn them to face the camera, which looks from +Z.
  root.rotation.y = Math.PI;
  const wrap = new THREE.Group();
  wrap.add(root);
  return wrap;
}
