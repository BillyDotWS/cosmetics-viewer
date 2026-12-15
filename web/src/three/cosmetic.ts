import * as THREE from "three";
import type { Cosmetic, Visual } from "../catalog";
import { assetIndex, blockFaces, blockMesh, entityModel, itemMesh, loadImage, material, pixelTexture, skullMesh, skinUrl } from "./assets";
import { customModel } from "./bbmodel";
import { buildGeo, type GeoModel } from "./geo";
import { particleEffect, particleField, pixelArtEffect, type Effect, type Shape } from "./particles";
import { winScene, type Kit } from "./wineffects";
import type { View } from "./render";

export interface Built {
  object: THREE.Object3D;
  update(t: number, dt: number): void;
  /** True when the scene keeps moving (particles), so stills should advance time first. */
  animated: boolean;
  /** Look from behind: wings, capes and tails are on the player's back. */
  fromBehind?: boolean;
  /** For particle cosmetics: the wearer, which album thumbnails dim so the effect reads. */
  wearer?: THREE.Object3D;
  /** The box the camera frames, for scenes whose pieces move (win effects). */
  bounds?: THREE.Box3;
  /** A fixed camera (win rooms: where the players stand). */
  view?: View;
  /** Seconds into the loop the album still shows. */
  stillTime?: number;
}

export const CHAT_COLORS: Record<string, string> = {
  black: "#000000", dark_blue: "#0000aa", dark_green: "#00aa00", dark_aqua: "#00aaaa",
  dark_red: "#aa0000", dark_purple: "#aa00aa", gold: "#ffaa00", gray: "#aaaaaa",
  dark_gray: "#555555", blue: "#5555ff", green: "#55ff55", aqua: "#55ffff",
  red: "#ff5555", light_purple: "#ff55ff", yellow: "#ffff55", white: "#ffffff",
};

const DYES: Record<string, string> = {
  white: "#f9fffe", orange: "#f9801d", magenta: "#c74ebd", light_blue: "#3ab3da",
  yellow: "#fed83d", lime: "#80c71f", pink: "#f38baa", gray: "#474f52",
  light_gray: "#9d9d97", cyan: "#169c9c", purple: "#8932b8", blue: "#3c44aa",
  brown: "#835432", green: "#5e7c16", red: "#b02e26", black: "#1d1d21",
};

// Java entity ids that Bedrock files under another name.
const ENTITY_ALIASES: Record<string, string> = {
  zombified_piglin: "zombie_pigman",
  evoker: "evocation_illager",
  end_crystal: "ender_crystal",
  experience_orb: "xp_orb",
  snowman: "snow_golem",
  mushroom_cow: "mooshroom",
  pig_zombie: "zombie_pigman",
};

const still = (object: THREE.Object3D): Built => ({ object, update() {}, animated: false });
const strip = (key?: string) => (key ?? "").replace(/^minecraft:/, "");

/** Scales and centres an object so its largest side is `size` and it stands on y = 0. */
export function fit(object: THREE.Object3D, size = 2): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(object);
  const dims = box.getSize(new THREE.Vector3());
  const scale = size / Math.max(dims.x, dims.y, dims.z, 0.001);
  const wrap = new THREE.Group();
  object.position.sub(box.getCenter(new THREE.Vector3())).add(new THREE.Vector3(0, dims.y / 2, 0));
  wrap.add(object);
  wrap.scale.setScalar(scale);
  return wrap;
}

async function iconObject(icon: string | undefined, tint?: string): Promise<THREE.Object3D | null> {
  const id = strip(icon);
  if (!id || id === "air") return null;
  const { java } = await assetIndex();
  if (id.endsWith("_carpet")) {
    const wool = await blockFaces(id.replace("_carpet", "_wool"));
    if (wool) {
      const slab = await blockMesh(wool);
      slab.scale.set(2, 0.12, 2.6);
      return slab;
    }
  }
  if (java.has(`item/${id}`)) return itemMesh(`item/${id}`, tint);
  const faces = await blockFaces(id);
  if (faces) return blockMesh(faces);
  if (java.has(`block/${id}`)) return itemMesh(`block/${id}`, tint);
  return null;
}

async function entityObject(entity: string, variant?: string): Promise<THREE.Object3D | null> {
  const { entities } = await assetIndex();
  let name = strip(entity);
  name = ENTITY_ALIASES[name] ?? name;
  const v = (variant ?? "").toLowerCase();
  if (entities.has(v)) name = v;
  if (!entities.has(name)) return null;
  // Cats name their coat ("cat type black"); the Java texture of that name fits the same model.
  const coat = name === "cat" ? /cat type (\w+)/.exec(v)?.[1] : undefined;
  const { java } = await assetIndex();
  const texture = coat && java.has(`entity/cat/cat_${coat}`) ? `/mc/java/entity/cat/cat_${coat}.png` : undefined;
  const model = await entityModel(name, texture);
  if (v.includes("baby")) model.scale.setScalar(0.6);
  return model;
}

/** Pets that are one mob riding another in game; the catalogue only names the mount. */
const RIDERS: Record<string, string> = { pet_rabbit: "zombie" };

export async function mannequin(skin?: string): Promise<THREE.Group> {
  return entityModel("player", skin ? skinUrl(skin) : "/mc/java/entity/player/wide/steve.png");
}

async function tintedTexture(path: string, color: string, overlay?: string): Promise<THREE.Texture> {
  const img = await loadImage(`/mc/java/${path}.png`);
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  if (overlay) ctx.drawImage(await loadImage(`/mc/java/${overlay}.png`), 0, 0);
  return pixelTexture(c);
}

const ARMOR_CUBES: Record<string, GeoModel["bones"]> = {
  helmet: [{ name: "head", pivot: [0, 24, 0], cubes: [{ origin: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0], inflate: 1 }] }],
  chestplate: [
    { name: "body", pivot: [0, 24, 0], cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16], inflate: 1 }] },
    { name: "rightArm", pivot: [-5, 22, 0], cubes: [{ origin: [-8, 12, -2], size: [4, 12, 4], uv: [40, 16], inflate: 1 }] },
    { name: "leftArm", pivot: [5, 22, 0], mirror: true, cubes: [{ origin: [4, 12, -2], size: [4, 12, 4], uv: [40, 16], inflate: 1 }] },
  ],
  leggings: [
    { name: "body", pivot: [0, 24, 0], cubes: [{ origin: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16], inflate: 0.5 }] },
    { name: "rightLeg", pivot: [-1.9, 12, 0], cubes: [{ origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16], inflate: 0.5 }] },
    { name: "leftLeg", pivot: [1.9, 12, 0], mirror: true, cubes: [{ origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 16], inflate: 0.5 }] },
  ],
  boots: [
    { name: "rightLeg", pivot: [-1.9, 12, 0], cubes: [{ origin: [-3.9, 0, -2], size: [4, 12, 4], uv: [0, 16], inflate: 1 }] },
    { name: "leftLeg", pivot: [1.9, 12, 0], mirror: true, cubes: [{ origin: [-0.1, 0, -2], size: [4, 12, 4], uv: [0, 16], inflate: 1 }] },
  ],
};

/** Puts a full set of armour on a player-shaped model: a vanilla material, or leather dyed `color`. */
async function dress(body: THREE.Object3D, kind: string, color?: string, slots = ["helmet", "chestplate", "leggings", "boots"]) {
  for (const slot of slots) {
    const leggings = slot === "leggings";
    const dir = leggings ? "entity/equipment/humanoid_leggings" : "entity/equipment/humanoid";
    const tex = kind === "leather"
      ? await tintedTexture(`${dir}/leather`, color ?? "#a06540", `${dir}/leather_overlay`)
      : pixelTexture(await loadImage(`/mc/java/${dir}/${kind}.png`));
    body.children[0].add(buildGeo({ w: 64, h: 32, bones: ARMOR_CUBES[slot] }, material(tex)));
  }
}

const blockCache = new Map<string, Promise<THREE.Object3D>>();

/** Everything a win-effect scene builds with. */
const kit: Kit = {
  block(id) {
    const key = strip(id);
    let hit = blockCache.get(key);
    if (!hit) {
      hit = (async () => {
        const faces = await blockFaces(key);
        if (faces) return blockMesh(faces);
        const icon = await iconObject(key);
        return icon ?? new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: "#888888" }));
      })();
      blockCache.set(key, hit);
    }
    return hit.then((proto) => proto.clone());
  },
  item: (id) => iconObject(id),
  mob: (entity, variant) => entityObject(entity, variant),
  // A skin that fails to load (the texture server is down, say) falls back to Steve rather than
  // taking the whole scene down with it.
  async player(skin) {
    if (!skin) return mannequin();
    try {
      return await (skin.startsWith("/") ? entityModel("player", skin) : mannequin(skin));
    } catch {
      return mannequin();
    }
  },
  skull: (url) => skullMesh(url).catch(() => skullMesh("/mc/java/entity/player/wide/steve.png")),
  particles: (ids) => particleField(ids),
  text: (text, colors) => nameTag(text, colors),
  banner: (visual) => banner(visual),
  armor: (body, kind, color, slots) => dress(body, kind, color, slots),
  async model(name, height) {
    return fit(await customModel(name), height);
  },
};

async function costume(visual: Visual): Promise<THREE.Object3D | null> {
  const armor = visual.armor;
  if (!armor) return null;
  const body = await mannequin();
  if (armor.slot === "helmet" && visual.skull) {
    const head = await skullMesh(visual.skull);
    head.scale.setScalar(1.18);
    head.position.y = 1.5 - 0.29;
    body.add(head);
    return body;
  }
  const leggings = armor.slot === "leggings";
  const path = leggings ? "entity/equipment/humanoid_leggings/leather" : "entity/equipment/humanoid/leather";
  const tex = await tintedTexture(path, armor.color ?? "#a06540", leggings ? "entity/equipment/humanoid_leggings/leather_overlay" : "entity/equipment/humanoid/leather_overlay");
  const bones = ARMOR_CUBES[armor.slot] ?? ARMOR_CUBES.chestplate;
  // The mannequin's inner group carries the turn to face the camera; armour rides on it.
  body.children[0].add(buildGeo({ w: 64, h: 32, bones }, material(tex)));
  return body;
}

async function banner(visual: NonNullable<Visual["banner"]>): Promise<THREE.Object3D> {
  const c = document.createElement("canvas");
  c.width = 20;
  c.height = 40;
  const ctx = c.getContext("2d")!;
  const layer = async (pattern: string, color: string) => {
    const img = await loadImage(`/mc/java/entity/banner/${pattern}.png`);
    const tmp = document.createElement("canvas");
    tmp.width = 20;
    tmp.height = 40;
    const t = tmp.getContext("2d")!;
    t.drawImage(img, 1, 1, 20, 40, 0, 0, 20, 40);
    t.globalCompositeOperation = "multiply";
    t.fillStyle = DYES[color] ?? color;
    t.fillRect(0, 0, 20, 40);
    t.globalCompositeOperation = "destination-in";
    t.drawImage(img, 1, 1, 20, 40, 0, 0, 20, 40);
    ctx.drawImage(tmp, 0, 0);
  };
  await layer("base", visual.base ?? "white");
  for (const p of visual.patterns ?? []) {
    try {
      await layer(strip(p.pattern), p.color);
    } catch {
      // pattern texture missing in this version
    }
  }
  const group = new THREE.Group();
  const cloth = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.06), material(pixelTexture(c)));
  cloth.position.y = 1.3;
  const wood = new THREE.MeshLambertMaterial({ color: "#6b4a2b" });
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.8, 0.12), wood);
  pole.position.set(0, 1.4, -0.1);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.12), wood);
  bar.position.set(0, 2.36, -0.04);
  group.add(cloth, pole, bar);
  return group;
}

let fontReady: Promise<unknown> | null = null;

/** Text drawn the way Minecraft draws a name above a player. */
export async function nameTag(text: string, colors: string[] = ["white"], height = 0.32): Promise<THREE.Mesh> {
  fontReady ??= document.fonts.load('32px "Pixelify Sans"');
  await fontReady;
  const px = 32;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  ctx.font = `${px}px "Pixelify Sans"`;
  const w = Math.ceil(ctx.measureText(text).width) + 24;
  c.width = w;
  c.height = px + 16;
  ctx.font = `${px}px "Pixelify Sans"`;
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.textBaseline = "middle";
  const hexes = colors.map((col) => CHAT_COLORS[col] ?? col);
  let x = 12;
  [...text].forEach((ch, i) => {
    const color = hexes[Math.floor((i / text.length) * hexes.length)] ?? "#ffffff";
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillText(ch, x + 3, c.height / 2 + 3);
    ctx.fillStyle = color;
    ctx.fillText(ch, x, c.height / 2);
    x += ctx.measureText(ch).width;
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry((height * c.width) / c.height, height),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  return mesh;
}

function particleShape(item: Cosmetic, visual: Visual): Shape {
  if (visual.shape) {
    const s = visual.shape.toLowerCase();
    if (s.includes("wing")) return "wings";
    if (s.includes("halo") || s.includes("ring") || s.includes("crown")) return "halo";
    if (s.includes("helix") || s.includes("spiral")) return "helix";
    if (s.includes("cloud")) return "cloud";
    if (s.includes("jetpack")) return "fountain";
    if (s === "trail" || s === "burst" || s === "aura") return s;
  }
  switch (item.category) {
    case "GADGET_ARROW_TRAIL":
      return "trail";
    case "GADGET_DOUBLE_JUMP":
      return "fountain";
    case "GADGET_DEATH":
    case "GADGET_WIN_EFFECT":
      return "burst";
    default:
      return "aura";
  }
}

/** Effects that throw items instead of particles (bone piles, shattered shields). */
async function itemBurst(items: string[]): Promise<Effect> {
  const group = new THREE.Group();
  const pieces = (
    await Promise.all(Array.from({ length: 10 }, (_, i) => iconObject(items[i % items.length])))
  ).filter((o): o is THREE.Object3D => o !== null);
  const dirs = pieces.map((_, i) => {
    const a = (i / pieces.length) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * 1.2, 3 + (i % 3) * 0.6, Math.sin(a) * 1.2);
  });
  pieces.forEach((p) => {
    p.scale.setScalar(0.35);
    group.add(p);
  });
  return {
    object: group,
    update(t) {
      const k = t % 2.4;
      pieces.forEach((p, i) => {
        const d = dirs[i];
        const y = Math.max(0.1, 1 + d.y * k - 4.9 * k * k);
        p.position.set(d.x * k, y, d.z * k);
        p.rotation.set(k * 3 + i, k * 2, 0);
      });
    },
  };
}

async function withParticles(base: THREE.Object3D, item: Cosmetic, visual: Visual): Promise<Built> {
  const shape = particleShape(item, visual);
  const effect: Effect = visual.image
    ? pixelArtEffect(visual.image, visual.shape ?? "cape")
    : visual.particles?.length
      ? await particleEffect(visual.particles, shape, visual.dust)
      : await itemBurst(visual.items ?? []);
  const group = new THREE.Group();
  group.add(base, effect.object);
  if (shape === "trail") {
    const arrow = await iconObject("minecraft:arrow");
    if (arrow) {
      arrow.rotation.z = -Math.PI / 4;
      arrow.scale.setScalar(0.7);
      group.add(arrow);
      base.visible = false;
      return {
        object: group,
        animated: true,
        update(t, dt) {
          const x = ((t * 1.6) % 3) - 1.5;
          arrow.position.set(x, 1.2 + Math.sin(x * 1.5) * 0.3, 0);
          arrow.rotation.z = -Math.PI / 4 - Math.cos(x * 1.5) * 0.4;
          effect.update(t, dt);
        },
      };
    }
  }
  const onBack = !!visual.image || shape === "wings" || /cape|tail|jetpack/.test(visual.shape ?? "");
  return { object: group, animated: true, update: effect.update, fromBehind: onBack, wearer: base };
}

/** Builds the 3D scene for one cosmetic. Always resolves; unknown visuals fall back to a tag. */
export async function buildCosmetic(item: Cosmetic): Promise<Built> {
  const visual: Visual = item.visual ?? {};
  // A player's own portrait for their vault: their skin, or Steve when there isn't one.
  if (item.id.startsWith("player:")) return still(await mannequin(visual.skin));
  try {
    switch (item.category) {
      case "GADGET_MORPH":
      case "PET":
      case "GADGET_MOUNT": {
        if (visual.skin) return still(await mannequin(visual.skin));
        const variant = visual.variant?.toLowerCase() ?? "";
        if (visual.skull && variant.includes("invisible")) return still(await skullMesh(visual.skull));
        if (visual.model) {
          try {
            return still(fit(await customModel(visual.model), 2));
          } catch (err) {
            console.warn(`custom model for ${item.id} failed`, err);
          }
        }
        if (variant.includes("custom model")) {
          // Mineplex draws these with its own resource pack; show the head it wears instead.
          if (visual.skull) {
            const body = await mannequin();
            const head = await skullMesh(visual.skull);
            head.scale.setScalar(1.1);
            head.position.y = 1.5 - 0.27;
            body.add(head);
            return still(body);
          }
          const icon = await iconObject(visual.icon);
          if (icon) return still(fit(icon, 1.2));
        }
        if (visual.entity) {
          const mob = await entityObject(visual.entity, visual.variant);
          const rider = RIDERS[item.id] ? await entityObject(RIDERS[item.id], "baby") : null;
          if (mob && rider) {
            const height = new THREE.Box3().setFromObject(mob).max.y;
            rider.position.y = height * 0.62;
            const pair = new THREE.Group();
            pair.add(mob, rider);
            return still(fit(pair, 2));
          }
          if (mob) return still(fit(mob, 2));
        }
        if (visual.block) {
          const obj = await iconObject(visual.block);
          if (obj) return still(fit(obj, 1.4));
        }
        break;
      }
      case "GADGET_BALLOON": {
        let obj: THREE.Object3D | null = null;
        if (visual.entity) obj = await entityObject(visual.entity, visual.variant);
        if (!obj && visual.skull) obj = await skullMesh(visual.skull);
        if (!obj) obj = await iconObject(visual.block ?? visual.icon);
        if (obj) {
          const balloon = fit(obj, 1.3);
          balloon.position.y = 1.1;
          const lead = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.1, 0.03), new THREE.MeshLambertMaterial({ color: "#5b4632" }));
          lead.position.y = 0.55;
          const group = new THREE.Group();
          group.add(balloon, lead);
          return {
            object: group,
            animated: true,
            update(t) {
              balloon.position.y = 1.1 + Math.sin(t * 1.6) * 0.06;
              balloon.rotation.y = Math.sin(t * 0.7) * 0.25;
            },
          };
        }
        break;
      }
      case "GADGET_HAT": {
        if (visual.skull) return still(await skullMesh(visual.skull));
        break;
      }
      case "GADGET_COSTUME": {
        const obj = await costume(visual);
        if (obj) return still(obj);
        break;
      }
      case "GADGET_FLAG": {
        if (visual.banner) return still(await banner(visual.banner));
        break;
      }
      case "GADGET_WIN_EFFECT": {
        const scene = await winScene(item.id, kit);
        if (scene) {
          return {
            object: scene.object,
            animated: true,
            bounds: scene.bounds,
            view: scene.view,
            stillTime: scene.still,
            fromBehind: scene.fromBehind,
            update: (t, dt) => scene.update(t % scene.length, dt),
          };
        }
        if (visual.particles?.length || visual.image || visual.items?.length) {
          return withParticles(await mannequin(), item, visual);
        }
        break;
      }
      case "GADGET_PARTICLE":
      case "GADGET_ARROW_TRAIL":
      case "GADGET_DOUBLE_JUMP":
      case "GADGET_DEATH": {
        if (visual.particles?.length || visual.image || visual.items?.length) {
          return withParticles(await mannequin(), item, visual);
        }
        break;
      }
      case "TITLE":
      case "GADGET_LEVEL_PREFIX":
      case "GADGET_DIVINE_SYMBOL":
      case "GADGET_WEAPON_NAME": {
        const text = visual.title?.text ?? item.name;
        const tag = await nameTag(text, visual.title?.colors ?? ["gold"]);
        const group = new THREE.Group();
        if (item.category === "GADGET_WEAPON_NAME") {
          const sword = await iconObject(visual.icon ?? "minecraft:diamond_sword");
          if (sword) {
            sword.position.y = 1;
            sword.rotation.z = Math.PI / 4;
            group.add(sword);
          }
          tag.position.y = 1.9;
        } else {
          group.add(await mannequin());
          tag.position.y = 2.25;
        }
        group.add(tag);
        return {
          object: group,
          animated: false,
          update(_t, _dt) {
            tag.quaternion.copy(group.parent?.userData.camera?.quaternion ?? tag.quaternion);
          },
        };
      }
    }
    if (visual.skull) return still(await skullMesh(visual.skull));
    const icon = await iconObject(visual.icon);
    if (icon) return still(icon);
  } catch (err) {
    console.warn(`3D view for ${item.id} fell back`, err);
  }
  const tag = await nameTag(item.name, ["white"], 0.4);
  return still(tag);
}
