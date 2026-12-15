// Draws items the way Java's item models describe them (written by scripts/fetch_assets.py):
// flat sprites extruded like held items, block models as their cuboid elements, mob heads as
// their skull model.

import * as THREE from "three";
import { firstFrame, headMesh, itemMesh, loadImage, material, pixelTexture, type SpriteLayer } from "./assets";

type Vec3 = [number, number, number];
type Side = "north" | "south" | "east" | "west" | "up" | "down";

interface Face {
  /** [u1, v1, u2, v2] in 1/16ths of the texture. */
  uv: [number, number, number, number];
  texture: string;
  /** Clockwise turn of the texture on the face, in degrees. */
  rotation: number;
  tint: string | null;
}

interface Element {
  /** Corners in 1/16ths of a block: x east, y up, z south. */
  from: Vec3;
  to: Vec3;
  faces: Partial<Record<Side, Face>>;
  rotation?: { origin: Vec3; angles: Vec3; rescale: boolean };
}

export type ItemShape =
  | { type: "sprite"; layers: SpriteLayer[] }
  | { type: "elements"; elements: Element[] }
  | { type: "head"; model: string; texture: string };

/** A face's corners seen from outside: top-left, top-right, bottom-right, bottom-left. */
function corners(side: Side, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3): Vec3[] {
  switch (side) {
    case "north":
      return [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]];
    case "south":
      return [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]];
    case "west":
      return [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]];
    case "east":
      return [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]];
    case "up":
      return [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    case "down":
      return [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]];
  }
}

/** The element's own rotation about its origin, with Java's optional rescale back to block size. */
function elementMatrix(rotation: Element["rotation"]): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  if (!rotation) return m;
  const [ax, ay, az] = rotation.angles.map((a) => THREE.MathUtils.degToRad(a));
  const scale = new THREE.Vector3(1, 1, 1);
  const turned = [ax, ay, az].filter((a) => a !== 0);
  if (rotation.rescale && turned.length === 1) {
    const k = 1 / Math.cos(turned[0]);
    scale.set(ax ? 1 : k, ay ? 1 : k, az ? 1 : k);
  }
  const o = new THREE.Vector3(...rotation.origin);
  return m
    .makeTranslation(o)
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, ay, az, "XYZ")))
    .multiply(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z))
    .multiply(new THREE.Matrix4().makeTranslation(o.negate()));
}

const textureCache = new Map<string, Promise<THREE.Texture>>();
function blockTexture(path: string): Promise<THREE.Texture> {
  let hit = textureCache.get(path);
  if (!hit) {
    hit = loadImage(`/mc/java/${path}.png`).then((img) => pixelTexture(firstFrame(img)));
    textureCache.set(path, hit);
  }
  return hit;
}

/** Block-model elements as meshes, one per texture and tint, standing on y = 0 and centred. */
async function elementsMesh(elements: Element[]): Promise<THREE.Object3D> {
  const batches = new Map<string, { face: Face; positions: number[]; uvs: number[] }>();
  const v = new THREE.Vector3();
  for (const element of elements) {
    const m = elementMatrix(element.rotation);
    for (const [side, face] of Object.entries(element.faces) as [Side, Face][]) {
      const key = `${face.texture}|${face.tint ?? ""}`;
      let batch = batches.get(key);
      if (!batch) batches.set(key, (batch = { face, positions: [], uvs: [] }));
      const [u1, v1, u2, v2] = face.uv.map((n) => n / 16);
      const uvCorners = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
      const steps = Math.round(face.rotation / 90) & 3;
      const quad = corners(side, element.from, element.to).map((c, i) => {
        v.set(...c).applyMatrix4(m);
        // A texture turned clockwise shows at each corner what sat one corner anticlockwise.
        const [u, vv] = uvCorners[(i - steps + 4) % 4];
        return { p: [v.x / 16 - 0.5, v.y / 16, v.z / 16 - 0.5], uv: [u, 1 - vv] };
      });
      for (const i of [0, 3, 1, 1, 3, 2]) {
        batch.positions.push(...quad[i].p);
        batch.uvs.push(...quad[i].uv);
      }
    }
  }
  const group = new THREE.Group();
  await Promise.all(
    [...batches.values()].map(async ({ face, positions, uvs }) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geo.computeVertexNormals();
      const tint = face.tint ? { color: new THREE.Color(face.tint) } : {};
      group.add(new THREE.Mesh(geo, material(await blockTexture(face.texture), tint)));
    }),
  );
  return group;
}

const shapeCache = new Map<string, Promise<ItemShape>>();

/** The item as Java draws it from its item model. Only for ids listed in the asset index. */
export async function itemObject(id: string): Promise<THREE.Object3D> {
  let shape = shapeCache.get(id);
  if (!shape) {
    shape = fetch(`/mc/items/${id}.json`).then((r) => {
      if (!r.ok) throw new Error(`item ${id}: ${r.status}`);
      return r.json();
    });
    shapeCache.set(id, shape);
  }
  const s = await shape;
  switch (s.type) {
    case "sprite":
      return itemMesh(s.layers);
    case "elements":
      return elementsMesh(s.elements);
    case "head":
      return headMesh(s.model, `/mc/java/${s.texture}.png`);
  }
}
