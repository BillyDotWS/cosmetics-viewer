import * as THREE from "three";
import { buildGeo, type GeoModel } from "./geo";

const MC = "/mc";

let indexPromise: Promise<{ java: Set<string>; entities: Set<string> }> | null = null;
export function assetIndex() {
  indexPromise ??= fetch(`${MC}/index.json`)
    .then((r) => r.json())
    .then((d: { java: string[]; entities: string[] }) => ({ java: new Set(d.java), entities: new Set(d.entities) }));
  return indexPromise;
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();
export function loadImage(url: string): Promise<HTMLImageElement> {
  let hit = imageCache.get(url);
  if (!hit) {
    hit = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`image ${url}`));
      img.src = url;
    });
    imageCache.set(url, hit);
  }
  return hit;
}

export function pixelTexture(image: HTMLImageElement | HTMLCanvasElement): THREE.Texture {
  const tex = new THREE.Texture(image);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Animated textures (vertical strips) are cropped to their first frame.
export function firstFrame(img: HTMLImageElement): HTMLCanvasElement | HTMLImageElement {
  if (img.height <= img.width) return img;
  const c = document.createElement("canvas");
  c.width = c.height = img.width;
  c.getContext("2d")!.drawImage(img, 0, 0);
  return c;
}

export function material(tex: THREE.Texture, opts: Partial<THREE.MeshLambertMaterialParameters> = {}) {
  return new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.1, side: THREE.DoubleSide, ...opts });
}

/** A flat item sprite extruded one pixel deep, the way Minecraft draws held items. */
export async function itemMesh(path: string, tint?: string): Promise<THREE.Object3D> {
  const img = firstFrame(await loadImage(`${MC}/java/${path}.png`));
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 24;

  const tintColor = tint ? new THREE.Color(tint) : null;
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const s = 1 / Math.max(w, h);
  const depth = s;
  const color = new THREE.Color();

  const quad = (pts: number[][], n: number[]) => {
    for (const i of [0, 2, 1, 1, 2, 3]) {
      positions.push(...pts[i]);
      colors.push(color.r, color.g, color.b);
      normals.push(...n);
    }
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue;
      const i = (y * w + x) * 4;
      color.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
      if (tintColor) color.multiply(tintColor);
      const x0 = x * s - 0.5;
      const x1 = x0 + s;
      const y1 = 0.5 - y * s;
      const y0 = y1 - s;
      const zf = depth / 2;
      const zb = -depth / 2;
      quad([[x0, y1, zf], [x1, y1, zf], [x0, y0, zf], [x1, y0, zf]], [0, 0, 1]);
      quad([[x1, y1, zb], [x0, y1, zb], [x1, y0, zb], [x0, y0, zb]], [0, 0, -1]);
      if (!solid(x - 1, y)) quad([[x0, y1, zb], [x0, y1, zf], [x0, y0, zb], [x0, y0, zf]], [-1, 0, 0]);
      if (!solid(x + 1, y)) quad([[x1, y1, zf], [x1, y1, zb], [x1, y0, zf], [x1, y0, zb]], [1, 0, 0]);
      if (!solid(x, y - 1)) quad([[x0, y1, zb], [x1, y1, zb], [x0, y1, zf], [x1, y1, zf]], [0, 1, 0]);
      if (!solid(x, y + 1)) quad([[x0, y0, zf], [x1, y0, zf], [x0, y0, zb], [x1, y0, zb]], [0, -1, 0]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
}

const FACE_SUFFIXES: Record<string, string[]> = {
  east: ["_side", "_east", "_front", ""],
  west: ["_side", "_west", ""],
  up: ["_top", "_up", "_end", ""],
  down: ["_bottom", "_down", "_end", "_top", ""],
  north: ["_side", "_north", ""],
  south: ["_front", "_side", "_south", ""],
};

/** Resolves a block id to per-face texture paths, or null if no block texture exists. */
export async function blockFaces(id: string): Promise<string[] | null> {
  const { java } = await assetIndex();
  const base = `block/${id}`;
  const order = ["east", "west", "up", "down", "south", "north"];
  const faces = order.map((face) => {
    for (const suffix of FACE_SUFFIXES[face]) {
      if (java.has(base + suffix)) return base + suffix;
    }
    return null;
  });
  return faces.every(Boolean) ? (faces as string[]) : null;
}

export async function blockMesh(faces: string[], size = 1): Promise<THREE.Object3D> {
  const textures = await Promise.all(faces.map(async (f) => pixelTexture(firstFrame(await loadImage(`${MC}/java/${f}.png`)))));
  const mats = textures.map((t) => material(t));
  return new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mats);
}

const geoCache = new Map<string, Promise<GeoModel>>();
// Bedrock textures that are only a dye mask, tinted by the game at runtime, drawn instead from
// Java's textures, whose layout the Bedrock geometry shares (each layer at its v offset).
const JAVA_LAYERS: Record<string, Array<[path: string, v: number]>> = {
  sheep: [["entity/sheep/sheep", 0], ["entity/sheep/sheep_wool", 32]],
};

async function layered(layers: Array<[string, number]>): Promise<HTMLCanvasElement> {
  const images = await Promise.all(layers.map(([path]) => loadImage(`${MC}/java/${path}.png`)));
  const c = document.createElement("canvas");
  c.width = images[0].width;
  c.height = Math.max(...images.map((img, i) => layers[i][1] + img.height));
  const ctx = c.getContext("2d")!;
  images.forEach((img, i) => ctx.drawImage(img, 0, layers[i][1]));
  return c;
}

export async function entityModel(name: string, textureUrl?: string): Promise<THREE.Group> {
  let model = geoCache.get(name);
  if (!model) {
    model = fetch(`${MC}/entities/${name}.json`).then((r) => r.json());
    geoCache.set(name, model);
  }
  const layers = !textureUrl ? JAVA_LAYERS[name] : undefined;
  const [geo, img] = await Promise.all([model, layers ? layered(layers) : loadImage(textureUrl ?? `${MC}/entities/${name}.png`)]);
  const mob = buildGeo(geo, material(pixelTexture(img)));
  // Bedrock models face -Z; turn them to face the camera, which looks from +Z.
  mob.rotation.y = Math.PI;
  const wrap = new THREE.Group();
  wrap.add(mob);
  return wrap;
}

/** Player skins and skull textures go through our server: textures.minecraft.net sends no CORS headers. */
export function skinUrl(textureUrl: string): string {
  if (textureUrl.startsWith("/")) return textureUrl; // a bundled skin
  const hash = textureUrl.split("/").pop();
  return `/api/skin/${hash}`;
}

/** A player head: 8x8x8 head plus the 9x9x9 hat layer, from a 64x64 skin. */
export async function skullMesh(textureUrl: string): Promise<THREE.Object3D> {
  const img = await loadImage(skinUrl(textureUrl));
  const model: GeoModel = {
    w: 64,
    h: img.height,
    bones: [
      {
        name: "head",
        pivot: [0, 0, 0],
        cubes: [
          { origin: [-4, 0, -4], size: [8, 8, 8], uv: [0, 0] },
          { origin: [-4, 0, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 },
        ],
      },
    ],
  };
  const group = buildGeo(model, material(pixelTexture(img)));
  group.position.y = -0.25;
  group.rotation.y = Math.PI;
  return group;
}
