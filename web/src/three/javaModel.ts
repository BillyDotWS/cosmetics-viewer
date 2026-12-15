// Builds three.js meshes from Java entity models exported by scripts/ExportModels.java.
// Each part carries the game's own pose (offset in pixels, rotations in radians applied Z, Y,
// then X, scale) and its cubes as textured quads, so nothing here interprets cube layouts.

import * as THREE from "three";
import { material } from "./assets";

type Vec3 = [number, number, number];
/** A quad's four corners: x, y, z in pixels and u, v normalised to the model's texture size. */
type Quad = [number, number, number, number, number][];

export interface JavaPart {
  name: string;
  pos: Vec3;
  rot: Vec3;
  scale: Vec3;
  hidden?: boolean;
  quads?: Quad[];
  children?: JavaPart[];
}

export interface JavaModel {
  /** Texture size the model's UVs were laid out for. */
  w: number;
  h: number;
  root: JavaPart;
}

const PX = 1 / 16;

type TextureImage = HTMLImageElement | HTMLCanvasElement;

/** How a layer's quads map onto the actual texture image. */
interface Texturing {
  /** True when every texel under the quad is transparent. */
  blank(quad: Quad): boolean;
  /** True when some texel under the quad is partly transparent, like a slime's jelly. */
  translucent(quad: Quad): boolean;
}

function texturing(image: TextureImage): Texturing {
  const { width: w, height: h } = image;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas unavailable");
  ctx.drawImage(image, 0, 0);
  const alpha = ctx.getImageData(0, 0, w, h).data;
  /** Whether any texel under the quad has an alpha that `test` accepts. */
  const any = (quad: Quad, test: (a: number) => boolean) => {
    const us = quad.map((c) => c[3] * w);
    const vs = quad.map((c) => c[4] * h);
    const x0 = Math.max(0, Math.round(Math.min(...us)));
    const x1 = Math.min(w, Math.round(Math.max(...us)));
    const y0 = Math.max(0, Math.round(Math.min(...vs)));
    const y1 = Math.min(h, Math.round(Math.max(...vs)));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) if (test(alpha[(y * w + x) * 4 + 3])) return true;
    }
    return false;
  };
  return {
    blank: (quad) => !any(quad, (a) => a > 0),
    translucent: (quad) => any(quad, (a) => a > 0 && a < 255),
  };
}

/**
 * The quads of one part. Faces that only cover transparent texels draw nothing in game, but
 * here their edges would sample the opaque texels beside them and show as stray lines.
 */
function quadGeometry(drawn: Quad[]): THREE.BufferGeometry | null {
  if (!drawn.length) return null;
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const quad of drawn) {
    for (const i of [0, 1, 2, 2, 3, 0]) {
      const [x, y, z, u, v] = quad[i];
      positions.push(x * PX, y * PX, z * PX);
      uvs.push(u, 1 - v);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/** The part without its hidden children: a hidden part draws nothing, so nothing should measure it either. */
function shown(part: JavaPart): JavaPart {
  return { ...part, children: part.children?.filter((c) => !c.hidden).map(shown) };
}

/** Cutout for faces whose texels are all opaque or clear, blended for faces with partly clear ones. */
interface Materials {
  cutout: THREE.Material;
  blended: THREE.Material;
}

function buildPart(part: JavaPart, mats: Materials, tex: Texturing): THREE.Group {
  const group = new THREE.Group();
  group.name = part.name;
  group.position.set(part.pos[0] * PX, part.pos[1] * PX, part.pos[2] * PX);
  // ModelPart.translateAndRotate: rotationZYX(zRot, yRot, xRot), the same matrix as Euler "ZYX".
  group.rotation.set(part.rot[0], part.rot[1], part.rot[2], "ZYX");
  group.scale.set(...part.scale);
  const drawn = (part.quads ?? []).filter((q) => !tex.blank(q));
  const cutout = quadGeometry(drawn.filter((q) => !tex.translucent(q)));
  const blended = quadGeometry(drawn.filter((q) => tex.translucent(q)));
  if (cutout) group.add(new THREE.Mesh(cutout, mats.cutout));
  if (blended) group.add(new THREE.Mesh(blended, mats.blended));
  for (const child of part.children ?? []) group.add(buildPart(child, mats, tex));
  return group;
}

/**
 * One model layer in entity space: the game draws entities flipped on X and Y and lifted
 * 1.501 blocks so the feet (y = 24 px) stand on y = 0. `parts` keeps only the named top-level
 * parts, the way armour shows only the pieces its slot covers.
 *
 * Faces whose texels are all opaque or clear draw as cutout, like Java's entity cutout; faces
 * with partly clear texels (a slime's jelly) blend, and three.js draws them after the opaque
 * pass so the body inside stays visible. Deciding per face keeps one stray texel in a skin's
 * hat from making the whole layer blended.
 */
export function buildLayer(model: JavaModel, image: TextureImage, texture: THREE.Texture, parts?: ReadonlySet<string>): THREE.Group {
  model = { ...model, root: shown(model.root) };
  const tex = texturing(image);
  const mats = { cutout: material(texture, { transparent: false }), blended: material(texture, { transparent: true }) };
  const root = buildPart(model.root, mats, tex);
  if (parts) for (const child of root.children) child.visible &&= parts.has(child.name);
  const layer = new THREE.Group();
  layer.rotation.z = Math.PI; // scale(-1, -1, 1) without mirroring the winding
  layer.position.y = 1.501;
  layer.add(root);
  return layer;
}
