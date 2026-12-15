// Win-effect rooms: the game's own schematics (web/public/rooms, from scripts/export_rooms.py) drawn
// with Minecraft's block models (mc/blockmodels.json, baked by scripts/fetch_assets.py).
//
// Coordinates: Minecraft's, which three.js shares (+x east, +y up, +z south). The base location,
// where the winner stands, is the origin: block (x, y, z) relative to the base spans
// [x - 0.5, x + 0.5] × [y, y + 1] × [z - 0.5, z + 0.5], so a marker's point (x, y, z) is the
// bottom centre of the block it names. Viewers stand 10 blocks out along +z, looking back at it.

import * as THREE from "three";
import { firstFrame, loadImage, pixelTexture } from "./assets";

type Quad = (string | number)[];
interface Baked {
  q: Quad[];
  full: boolean;
  layer: "solid" | "cutout" | "translucent";
  liquid?: string;
}
interface RoomFile {
  size: [number, number, number];
  offset: [number, number, number];
  palette: string[];
  runs: number[];
  markers: Array<{ kind: "gold" | "iron" | "sponge"; colour: string; at: [number, number, number] }>;
}

export interface Room {
  object: THREE.Group;
  /** Marker points with this wool colour (and recipe, if given), in the order the room stores them. */
  markers(colour: string, kind?: "gold" | "iron" | "sponge"): THREE.Vector3[];
  /** Whether the block at base-relative (x, y, z) is solid. */
  solid(x: number, y: number, z: number): boolean;
  /** The block state at base-relative (x, y, z), or "minecraft:air". */
  state(x: number, y: number, z: number): string;
  /** Height of the top of the highest solid block at (x, z) from `fromY` down, like the game's floor probe. */
  floorAt(x: number, z: number, fromY: number, depth?: number): number;
  /** With `layers`, one group per schematic y level, lowest first, for rooms built up over time. */
  layers: THREE.Object3D[];
}

const MC = "/mc";
let bakedPromise: Promise<Record<string, Baked>> | null = null;
const baked = () => (bakedPromise ??= fetch(`${MC}/blockmodels.json`).then((r) => r.json()));

const roomFiles = new Map<string, Promise<RoomFile>>();
const roomFile = (name: string) => {
  let hit = roomFiles.get(name);
  if (!hit) {
    hit = fetch(`/rooms/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`room ${name}`);
      return r.json();
    });
    roomFiles.set(name, hit);
  }
  return hit;
};

const materials = new Map<string, Promise<THREE.Material>>();
function blockMaterial(texture: string, layer: Baked["layer"]): Promise<THREE.Material> {
  const key = `${texture}|${layer}`;
  let hit = materials.get(key);
  if (!hit) {
    hit = loadImage(`${MC}/java/${texture}.png`)
      .then((img) => pixelTexture(firstFrame(img)))
      .catch(() => null)
      .then((map) => {
        const opts: THREE.MeshLambertMaterialParameters = { map: map ?? undefined, vertexColors: true };
        if (!map) opts.color = "#8a8a8a";
        if (layer === "translucent") Object.assign(opts, { transparent: true, depthWrite: false, opacity: 1 });
        else if (layer === "cutout") opts.alphaTest = 0.5;
        return new THREE.MeshLambertMaterial(opts);
      });
    materials.set(key, hit);
  }
  return hit;
}

// Cull sides: 1 down, 2 up, 3 north, 4 south, 5 west, 6 east.
const SIDE_STEP: Array<[number, number, number]> = [[0, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

interface Buffers {
  pos: number[];
  uv: number[];
  col: number[];
  layer: Baked["layer"];
}

export interface RoomOptions {
  /** Build one group per y level (see Room.layers). Faces between levels are kept. */
  layers?: boolean;
  /** Block offset of the paste origin from the base; defaults to the room's own anchor. */
  origin?: [number, number, number];
}

export async function loadRoom(name: string, opts: RoomOptions = {}): Promise<Room> {
  const [file, models] = await Promise.all([roomFile(name), baked()]);
  const [w, h, l] = file.size;
  const [ox, oy, oz] = opts.origin ?? file.offset;
  const blocks = new Uint16Array(w * h * l);
  for (let i = 0, k = 0; i < file.runs.length; i += 2) {
    blocks.fill(file.runs[i], k, k + file.runs[i + 1]);
    k += file.runs[i + 1];
  }
  const pal = file.palette.map((s) => models[s] ?? { q: [], full: false, layer: "cutout" as const });
  const at = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= l ? -1 : blocks[(y * l + z) * w + x];

  // One set of buffers per texture and layer (per y level too, with `layers`).
  const groups = new Map<string, Buffers>();
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < l; z++) {
      for (let x = 0; x < w; x++) {
        const id = blocks[(y * l + z) * w + x];
        const model = pal[id];
        if (!model.q.length) continue;
        for (const q of model.q) {
          const cull = q[21] as number;
          if (cull) {
            const [dx, dy, dz] = SIDE_STEP[cull];
            if (!(opts.layers && dy !== 0)) {
              const n = at(x + dx, y + dy, z + dz);
              if (n >= 0) {
                const other = pal[n];
                if (other.full || (n === id && model.layer !== "solid") || (model.liquid && other.liquid === model.liquid)) continue;
              }
            }
          }
          const tex = q[0] as string;
          const key = `${opts.layers ? y : 0}|${tex}|${model.layer}`;
          let g = groups.get(key);
          if (!g) groups.set(key, (g = { pos: [], uv: [], col: [], layer: model.layer }));
          const tint = q[22] as number;
          const r = tint ? ((tint >> 16) & 255) / 255 : 1;
          const gg = tint ? ((tint >> 8) & 255) / 255 : 1;
          const b = tint ? (tint & 255) / 255 : 1;
          // Two triangles: 0-3-2, 0-2-1 (corners run clockwise from top-left seen from outside).
          for (const c of [0, 3, 2, 0, 2, 1]) {
            g.pos.push(
              x + ox - 0.5 + (q[1 + c * 3] as number) / 16,
              y + oy + (q[2 + c * 3] as number) / 16,
              z + oz - 0.5 + (q[3 + c * 3] as number) / 16,
            );
            g.uv.push((q[13 + c * 2] as number) / 16, 1 - (q[14 + c * 2] as number) / 16);
            g.col.push(r, gg, b);
          }
        }
      }
    }
  }

  const object = new THREE.Group();
  object.name = `room:${name}`;
  const layers: THREE.Object3D[] = [];
  const layerGroup = (y: number) => {
    if (!opts.layers) return object;
    while (layers.length <= y) {
      const g = new THREE.Group();
      layers.push(g);
      object.add(g);
    }
    return layers[y];
  };
  await Promise.all(
    [...groups].map(async ([key, g]) => {
      const [y, tex] = key.split("|");
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(g.col, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, await blockMaterial(tex, g.layer));
      if (g.layer === "translucent") mesh.renderOrder = 1;
      layerGroup(Number(y)).add(mesh);
    }),
  );
  if (opts.layers) for (let y = 0; y < h; y++) layerGroup(y);

  const local = (x: number, y: number, z: number) => at(Math.round(x) - ox, Math.floor(y) - oy, Math.round(z) - oz);
  const state = (x: number, y: number, z: number) => {
    const id = local(x, y, z);
    return id < 0 ? "minecraft:air" : file.palette[id];
  };
  const solid = (x: number, y: number, z: number) => {
    const id = local(x, y, z);
    if (id < 0) return false;
    const s = file.palette[id];
    return pal[id].q.length > 0 && !/(air|water|lava|grass|fern|flower|torch|carpet|plate|snow\[layers=1\]|vine|sapling|bush|poppy|dandelion|tulip|orchid|daisy|allium|bluet|cobweb)/.test(s);
  };
  return {
    object,
    layers,
    state,
    solid,
    markers: (colour, kind) =>
      file.markers.filter((m) => m.colour === colour && (!kind || m.kind === kind)).map((m) => new THREE.Vector3(...m.at)),
    floorAt(x, z, fromY, depth = 6) {
      for (let y = Math.floor(fromY); y > fromY - depth; y--) if (solid(x, y, z)) return y + 1;
      return fromY;
    },
  };
}
