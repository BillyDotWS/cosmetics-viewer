// Builds three.js meshes from Bedrock .geo.json bones.
// Coordinates follow Blockbench's Bedrock import: X is mirrored, rotations on X and Y flip sign,
// Euler order ZYX, units are 1/16 of a block.

import * as THREE from "three";

type Vec3 = [number, number, number];
type FaceName = "north" | "south" | "east" | "west" | "up" | "down";
type FaceUv = { uv: [number, number]; uv_size: [number, number] };

interface Cube {
  origin: Vec3;
  size: Vec3;
  uv?: [number, number] | Partial<Record<FaceName, FaceUv>>;
  inflate?: number;
  mirror?: boolean;
  pivot?: Vec3;
  rotation?: Vec3;
}

interface Bone {
  name: string;
  parent?: string;
  pivot?: Vec3;
  rotation?: Vec3;
  bind_pose_rotation?: Vec3;
  /** Position from the mob's resting animations, baked in at build time. */
  offset?: Vec3;
  mirror?: boolean;
  inflate?: number;
  cubes?: Cube[];
  neverRender?: boolean;
}

export interface GeoModel {
  w: number;
  h: number;
  bones: Bone[];
}

const DEG = Math.PI / 180;
const PX = 1 / 16;

// Corners of each face seen from outside: top-left, top-right, bottom-left, bottom-right.
function faceCorners(face: FaceName, a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  switch (face) {
    case "north":
      return [v(b.x, b.y, a.z), v(a.x, b.y, a.z), v(b.x, a.y, a.z), v(a.x, a.y, a.z)];
    case "south":
      return [v(a.x, b.y, b.z), v(b.x, b.y, b.z), v(a.x, a.y, b.z), v(b.x, a.y, b.z)];
    case "east":
      return [v(b.x, b.y, b.z), v(b.x, b.y, a.z), v(b.x, a.y, b.z), v(b.x, a.y, a.z)];
    case "west":
      return [v(a.x, b.y, a.z), v(a.x, b.y, b.z), v(a.x, a.y, a.z), v(a.x, a.y, b.z)];
    case "up":
      return [v(a.x, b.y, a.z), v(b.x, b.y, a.z), v(a.x, b.y, b.z), v(b.x, b.y, b.z)];
    case "down":
      return [v(a.x, a.y, b.z), v(b.x, a.y, b.z), v(a.x, a.y, a.z), v(b.x, a.y, a.z)];
  }
}

// UV rectangles [u1, v1, u2, v2] in texture pixels for Minecraft's box layout.
function boxUv(u: number, v: number, [w, h, d]: Vec3, mirror: boolean): Record<FaceName, number[]> {
  const rects: Record<FaceName, number[]> = {
    east: [u, v + d, u + d, v + d + h],
    north: [u + d, v + d, u + d + w, v + d + h],
    west: [u + d + w, v + d, u + 2 * d + w, v + d + h],
    south: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
    up: [u + d + w, v + d, u + d, v],
    down: [u + d + 2 * w, v, u + d + w, v + d],
  };
  if (!mirror) return rects;
  const flip = (r: number[]) => [r[2], r[1], r[0], r[3]];
  return {
    east: flip(rects.west),
    west: flip(rects.east),
    north: flip(rects.north),
    south: flip(rects.south),
    up: flip(rects.up),
    down: flip(rects.down),
  };
}

const FACES: FaceName[] = ["north", "south", "east", "west", "up", "down"];

function cubeGeometry(cube: Cube, bone: Bone, model: GeoModel, pivot: THREE.Vector3): THREE.BufferGeometry {
  const [ox, oy, oz] = cube.origin;
  const [sx, sy, sz] = cube.size;
  const inflate = cube.inflate ?? bone.inflate ?? 0;
  const a = new THREE.Vector3(-(ox + sx) - inflate, oy - inflate, oz - inflate);
  const b = new THREE.Vector3(-ox + inflate, oy + sy + inflate, oz + sz + inflate);
  const mirror = cube.mirror ?? bone.mirror ?? false;

  let rects: Partial<Record<FaceName, number[]>>;
  if (Array.isArray(cube.uv) || cube.uv === undefined) {
    const [u, v] = (cube.uv as [number, number]) ?? [0, 0];
    rects = boxUv(u, v, [Math.floor(sx), Math.floor(sy), Math.floor(sz)], mirror);
  } else {
    rects = {};
    for (const face of FACES) {
      const f = cube.uv[face];
      if (f) rects[face] = [f.uv[0], f.uv[1], f.uv[0] + f.uv_size[0], f.uv[1] + f.uv_size[1]];
    }
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const normal: Record<FaceName, Vec3> = {
    north: [0, 0, -1],
    south: [0, 0, 1],
    east: [1, 0, 0],
    west: [-1, 0, 0],
    up: [0, 1, 0],
    down: [0, -1, 0],
  };

  for (const face of FACES) {
    const r = rects[face];
    if (!r) continue;
    const corners = faceCorners(face, a, b);
    const base = positions.length / 3;
    const uvCorner = [
      [r[0], r[1]],
      [r[2], r[1]],
      [r[0], r[3]],
      [r[2], r[3]],
    ];
    corners.forEach((c, i) => {
      positions.push((c.x - pivot.x) * PX, (c.y - pivot.y) * PX, (c.z - pivot.z) * PX);
      uvs.push(uvCorner[i][0] / model.w, 1 - uvCorner[i][1] / model.h);
      normals.push(...normal[face]);
    });
    index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}

const toPivot = (p?: Vec3) => (p ? new THREE.Vector3(-p[0], p[1], p[2]) : new THREE.Vector3());
const toEuler = (r?: Vec3) => new THREE.Euler(-(r?.[0] ?? 0) * DEG, -(r?.[1] ?? 0) * DEG, (r?.[2] ?? 0) * DEG, "ZYX");

// Equipment and attachment bones that the base texture does not cover.
const HIDDEN_BONES = /^(saddle|bag|chest|armor|helmet|leash|rightItem|leftItem|cape|elytra)$/i;

export function buildGeo(model: GeoModel, material: THREE.Material): THREE.Group {
  const root = new THREE.Group();
  const groups = new Map<string, { group: THREE.Group; pivot: THREE.Vector3 }>();

  for (const bone of model.bones) {
    const pivot = toPivot(bone.pivot);
    const group = new THREE.Group();
    group.name = bone.name;
    group.rotation.copy(toEuler(bone.rotation));
    groups.set(bone.name, { group, pivot });

    const holder = new THREE.Group();
    if (bone.bind_pose_rotation) holder.rotation.copy(toEuler(bone.bind_pose_rotation));
    group.add(holder);

    if (HIDDEN_BONES.test(bone.name) || bone.neverRender) continue;
    for (const cube of bone.cubes ?? []) {
      // A rotated cube without its own pivot turns about its centre.
      const centre: Vec3 = [0, 1, 2].map((i) => cube.origin[i] + cube.size[i] / 2) as Vec3;
      const cubePivot = cube.rotation ? toPivot(cube.pivot ?? centre) : pivot;
      const mesh = new THREE.Mesh(cubeGeometry(cube, bone, model, cubePivot), material);
      if (cube.rotation) {
        const wrap = new THREE.Group();
        wrap.position.copy(cubePivot).sub(pivot).multiplyScalar(PX);
        wrap.rotation.copy(toEuler(cube.rotation));
        wrap.add(mesh);
        holder.add(wrap);
      } else {
        holder.add(mesh);
      }
    }
  }

  for (const bone of model.bones) {
    const own = groups.get(bone.name)!;
    const parent = bone.parent ? groups.get(bone.parent) : undefined;
    const parentPivot = parent?.pivot ?? new THREE.Vector3();
    own.group.position.copy(own.pivot).sub(parentPivot).add(toPivot(bone.offset)).multiplyScalar(PX);
    (parent?.group ?? root).add(own.group);
  }
  return root;
}
