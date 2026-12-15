import * as THREE from "three";
import { buildLayer, type JavaModel } from "./javaModel";

const MC = "/mc";

/** One model layer of an entity and the Java texture path drawn on it. */
interface EntityLayer {
  model: string;
  texture: string;
}

interface AssetIndex {
  java: Set<string>;
  /** Items with a shape from the jar's item models (see itemModel.ts). */
  items: Set<string>;
  entities: Map<string, EntityLayer[]>;
}

let indexPromise: Promise<AssetIndex> | null = null;
export function assetIndex(): Promise<AssetIndex> {
  indexPromise ??= fetch(`${MC}/index.json`)
    .then((r) => r.json())
    .then((d: { java: string[]; items: string[]; entities: Record<string, EntityLayer[]> }) => ({
      java: new Set(d.java),
      items: new Set(d.items),
      entities: new Map(Object.entries(d.entities)),
    }));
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

/** One sprite of a generated item model, with the tint the item gives it. */
export interface SpriteLayer {
  texture: string;
  tint?: string | null;
}

/**
 * Stacks an item's sprite layers into one RGBA buffer, each tinted, later layers on top: how
 * Java bakes a generated item model (a dyed helmet under its undyed overlay).
 */
async function spritePixels(layers: SpriteLayer[]): Promise<{ w: number; h: number; data: Uint8ClampedArray }> {
  const images = await Promise.all(layers.map(async (l) => firstFrame(await loadImage(`${MC}/java/${l.texture}.png`))));
  const w = images[0].width;
  const h = images[0].height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const out = new Uint8ClampedArray(w * h * 4);
  layers.forEach((layer, n) => {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(images[n], 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    // Java multiplies the tint into the sRGB texel values, so read it back in sRGB too.
    const tint = layer.tint ? new THREE.Color(layer.tint).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace) : null;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] <= 24) continue;
      out[i] = tint ? px[i] * tint.r : px[i];
      out[i + 1] = tint ? px[i + 1] * tint.g : px[i + 1];
      out[i + 2] = tint ? px[i + 2] * tint.b : px[i + 2];
      out[i + 3] = px[i + 3];
    }
  });
  return { w, h, data: out };
}

/** A flat item sprite extruded one pixel deep, the way Minecraft draws held items. */
export async function itemMesh(layers: SpriteLayer[]): Promise<THREE.Object3D> {
  const { w, h, data } = await spritePixels(layers);
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 24;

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

const modelCache = new Map<string, Promise<JavaModel>>();
function loadModel(name: string): Promise<JavaModel> {
  let hit = modelCache.get(name);
  if (!hit) {
    hit = fetch(`${MC}/models/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`model ${name}: ${r.status}`);
      return r.json();
    });
    modelCache.set(name, hit);
  }
  return hit;
}

// SkinTextureDownloader.processLegacySkin: a 64x32 skin has no left limbs, so the game mirrors
// the right arm and leg into the left-limb regions of a 64x64 skin. [x, y, dx, dy, w, h]
const LEGACY_COPIES: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [4, 16, 16, 32, 4, 4], [8, 16, 16, 32, 4, 4], [0, 20, 24, 32, 4, 12], [4, 20, 16, 32, 4, 12],
  [8, 20, 8, 32, 4, 12], [12, 20, 16, 32, 4, 12], [44, 16, -8, 32, 4, 4], [48, 16, -8, 32, 4, 4],
  [40, 20, 0, 32, 4, 12], [44, 20, -8, 32, 4, 12], [48, 20, -16, 32, 4, 12], [52, 20, -8, 32, 4, 12],
];

/** A legacy 64x32 skin in the 64x64 layout, its left limbs mirrored from the right ones. */
function modernSkin(legacy: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const s = legacy.width / 64;
  const c = document.createElement("canvas");
  c.width = legacy.width;
  c.height = legacy.width;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(legacy, 0, 0);
  for (const [x, y, dx, dy, w, h] of LEGACY_COPIES) {
    ctx.save();
    ctx.translate((x + dx + w) * s, (y + dy) * s);
    ctx.scale(-1, 1);
    ctx.drawImage(legacy, x * s, y * s, w * s, h * s, 0, 0, w * s, h * s);
    ctx.restore();
  }
  return c;
}

/** A model layer textured with an image URL or a drawn canvas; `parts` limits it to those top-level parts. */
export async function modelLayer(name: string, texture: string | HTMLCanvasElement, parts?: ReadonlySet<string>): Promise<THREE.Group> {
  const [model, loaded] = await Promise.all([loadModel(name), typeof texture === "string" ? loadImage(texture) : texture]);
  const img = model.w === model.h && loaded.width === loaded.height * 2 ? modernSkin(loaded) : loaded;
  return buildLayer(model, img, pixelTexture(img), parts);
}

/**
 * An entity with all its layers (a sheep's wool, a slime's outer jelly). `textureUrl`
 * replaces the first layer's texture: a player's skin, a cat's coat.
 *
 * The result's only child holds the layers; add further layers (armour) to that child so they
 * share the turn towards the camera.
 */
export async function entityModel(name: string, textureUrl?: string): Promise<THREE.Group> {
  const layers = (await assetIndex()).entities.get(name);
  if (!layers) throw new Error(`no model for entity ${name}`);
  const built = await Promise.all(
    layers.map((l, i) => modelLayer(l.model, i === 0 && textureUrl ? textureUrl : `${MC}/java/${l.texture}.png`)),
  );
  // Java models face -Z; turn them to face the camera, which looks from +Z.
  const mob = new THREE.Group();
  mob.rotation.y = Math.PI;
  mob.add(...built);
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

/** A head from one of the skull models, centred on the origin and facing the camera. */
export async function headMesh(model: string, textureUrl: string): Promise<THREE.Object3D> {
  const head = await modelLayer(model, textureUrl);
  // Skulls are drawn without the entity layer's flip-and-lift offset; centre the head on the origin.
  head.position.y = -new THREE.Box3().setFromObject(head).getCenter(new THREE.Vector3()).y;
  const group = new THREE.Group();
  group.rotation.y = Math.PI;
  group.add(head);
  return group;
}

/** A player head with its hat layer, from the player's skin. */
export function skullMesh(textureUrl: string): Promise<THREE.Object3D> {
  return headMesh("player_head", skinUrl(textureUrl));
}
