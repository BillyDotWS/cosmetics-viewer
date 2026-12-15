/**
 * Win effects as short looping scenes, after the Flint classes (ModernEngine
 * cosmetics/impl/wineffect). Each one stages the winner, the blocks, mobs and particles
 * the game spawns, on a timeline in seconds (20 ticks = 1 s), and loops.
 *
 * Coordinates are blocks, the winner stands at the origin facing +Z (the camera).
 */
import * as THREE from "three";
import type { View } from "../render";
export type { View };
import { loadRoom } from "../room";
export { loadRoom };
import type { ParticleField } from "../particles";

export interface Kit {
  /** A 1x1x1 block centred on its origin. Shares textures with every other copy. */
  block(id: string): Promise<THREE.Object3D>;
  item(id: string): Promise<THREE.Object3D | null>;
  mob(entity: string, variant?: string): Promise<THREE.Object3D | null>;
  player(skin?: string): Promise<THREE.Group>;
  skull(textureUrl: string): Promise<THREE.Object3D>;
  particles(ids: string[]): Promise<ParticleField>;
  text(text: string, colors?: string[]): Promise<THREE.Mesh>;
  banner(visual: { base?: string; patterns?: Array<{ pattern: string; color: string }> }): Promise<THREE.Object3D>;
  /** Dresses a player-shaped model: "diamond", "iron", … or "leather" dyed `color`. */
  armor(body: THREE.Object3D, kind: string, color?: string, slots?: string[]): Promise<void>;
  /** A Mineplex Blockbench model, scaled to `height` blocks, standing on y = 0. */
  model(name: string, height: number): Promise<THREE.Object3D>;
}

export interface WinScene {
  object: THREE.Object3D;
  /** `t` is seconds into the loop, already wrapped. */
  update(t: number, dt: number): void;
  /** Loop length in seconds. */
  length: number;
  bounds: THREE.Box3;
  /** The moment the album still shows. */
  still: number;
  /** Frame it from behind (the cast faces away from +Z). */
  fromBehind?: boolean;
  /** The game's camera: where the players are stood, looking at the room. */
  view?: View;
}

export type Builder = (kit: Kit) => Promise<WinScene>;

// Helpers

export const TICK = 1 / 20;
export const DEG = Math.PI / 180;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 before `a`, 1 after `b`, linear between. */
export const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new THREE.Box3(v3(x0, y0, z0), v3(x1, y1, z1));

/** A seeded generator, so every loop and every still plays the same. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (lo: number, hi: number) => lo + next() * (hi - lo), pick: <T>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}

/** Calls `fn` at a steady `rate` per second, however long the frame. */
export function every(rate: number) {
  let acc = 0;
  return (dt: number, fn: () => void) => {
    acc += dt * rate;
    while (acc >= 1) {
      acc -= 1;
      fn();
    }
  };
}

/** Did the loop clock pass `mark` this frame? */
export const crossed = (t: number, dt: number, mark: number) => t >= mark && t - dt < mark;

/** Turns a model to look along (dx, dz). */
export function face(obj: THREE.Object3D, dx: number, dz: number) {
  obj.rotation.y = Math.atan2(dx, dz);
}

// The scenes name bones as Bedrock models do; the models are Java Edition layers (javaModel.ts).
const JAVA_BONES: Record<string, string> = {
  rightArm: "right_arm",
  leftArm: "left_arm",
  rightLeg: "right_leg",
  leftLeg: "left_leg",
  leg0: "right_hind_leg",
  leg1: "left_hind_leg",
  leg2: "right_front_leg",
  leg3: "left_front_leg",
  wing: "right_wing",
  wing0: "right_wing",
  wing1: "left_wing",
  wingtip: "right_wing_tip",
  wingtip1: "left_wing_tip",
};

const missingBones = new Set<string>();

/** A model's bone by the scenes' name, or its Java name; warns once per name that is not there. */
export function bone(model: THREE.Object3D, name: string): THREE.Object3D | undefined {
  const found = model.getObjectByName(JAVA_BONES[name] ?? name);
  if (!found && !missingBones.has(name)) {
    missingBones.add(name);
    console.warn(`win effect: no bone "${name}" on ${model.name || "a model"}`);
  }
  return found;
}

/**
 * Sets a bone's rotation in degrees. +x swings a limb forward, +z turns it toward the model's left.
 * Java layers are drawn flipped on X and Y, so X and Y turn the other way in the bone's own frame.
 */
export function pose(model: THREE.Object3D, name: string, x = 0, y = 0, z = 0) {
  bone(model, name)?.rotation.set(-x * DEG, -y * DEG, z * DEG, "ZYX");
}

/** The main-arm swing, a third of a second from `t0`. */
export function swing(model: THREE.Object3D, t: number, t0: number) {
  const k = (t - t0) / 0.3;
  pose(model, "rightArm", k >= 0 && k < 1 ? Math.sin(k * Math.PI) * 100 : 0);
}

/** Legs and arms swinging, for a model on the move. */
export function stride(model: THREE.Object3D, t: number, speed = 10, amount = 40) {
  const a = Math.sin(t * speed) * amount;
  pose(model, "rightLeg", a);
  pose(model, "leftLeg", -a);
  // Four-legged mobs walk on diagonals, as QuadrupedModel: each front leg with the opposite hind one.
  if (model.getObjectByName("right_hind_leg")) {
    pose(model, "leg0", a);
    pose(model, "leg1", -a);
    pose(model, "leg2", -a);
    pose(model, "leg3", a);
  }
  pose(model, "rightArm", -a * 0.8);
  pose(model, "leftArm", a * 0.8);
}

export function cameraOf(obj: THREE.Object3D): THREE.Camera | undefined {
  let o: THREE.Object3D | null = obj;
  while (o?.parent) o = o.parent;
  return o?.userData.camera;
}

export function billboard(obj: THREE.Object3D) {
  const cam = cameraOf(obj);
  if (cam) obj.quaternion.copy(cam.quaternion);
}

/** Tints a model's own materials, or restores them (hurt flashes, a creeper's fuse). */
export function tint(model: THREE.Object3D, color: string | null) {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshLambertMaterial[]) {
      m.emissive?.set(color ?? "#000000");
    }
  });
}

export const SKINS = ["steve", "alex", "ari", "efe", "kai", "makena", "noor", "sunny", "zuri"].map(
  (n) => `/mc/java/entity/player/wide/${n}.png`,
);

/** Another player, for the effects that stage the losers. */
export async function npc(kit: Kit, i: number) {
  return kit.player(SKINS[(i + 1) % SKINS.length]);
}

/** A ring of `n` points, the way Mineplex lays out its crowds: starting east, turning. */
export function ring(n: number, r: number, from = 0, sweep = Math.PI * 2) {
  return Array.from({ length: n }, (_, i) => {
    const a = from + (sweep * i) / (sweep >= Math.PI * 2 ? n : Math.max(1, n - 1));
    return v3(Math.cos(a) * r, 0, Math.sin(a) * r);
  });
}

/** Around the winner, leaving a 50° gap either side of the camera (+Z). */
export function arc(n: number, r: number) {
  const gap = 50 * DEG;
  return Array.from({ length: n }, (_, i) => {
    const a = gap + ((2 * Math.PI - 2 * gap) * i) / (n - 1);
    return v3(Math.sin(a) * r, 0, Math.cos(a) * r);
  });
}

export interface Floor {
  group: THREE.Group;
  blocks: Array<{ obj: THREE.Object3D; home: THREE.Vector3 }>;
}

/**
 * A round podium of blocks centred on whole coordinates, so the winner at the origin stands
 * in the middle of a block. Each layer is [block id, depth]: the first is the surface.
 */
export async function podium(kit: Kit, radius: number, layers: string[] = ["stone_bricks"], edge?: string): Promise<Floor> {
  const group = new THREE.Group();
  const blocks: Floor["blocks"] = [];
  for (let depth = 0; depth < layers.length; depth++) {
    const proto = await kit.block(layers[depth]);
    const rim = edge && depth === 0 ? await kit.block(edge) : null;
    for (let x = -radius; x <= radius; x++) {
      for (let z = -radius; z <= radius; z++) {
        const d = Math.hypot(x, z);
        if (d > radius + 0.3) continue;
        const obj = (rim && d > radius - 0.7 ? rim : proto).clone();
        obj.position.set(x, -0.5 - depth, z);
        group.add(obj);
        blocks.push({ obj, home: obj.position.clone() });
      }
    }
  }
  return { group, blocks };
}

export const G = 16; // falling-block gravity, blocks/s² (0.04 per tick²)

/** Positions under gravity from a launch at `t0`. Returns false once it is past `life`. */
export function fly(obj: THREE.Object3D, from: THREE.Vector3, vel: THREE.Vector3, t: number, t0: number, life = 2.5, g = G) {
  const k = t - t0;
  if (k < 0 || k > life) return false;
  obj.position.set(from.x + vel.x * k, from.y + vel.y * k - 0.5 * g * k * k, from.z + vel.z * k);
  obj.rotation.set(k * vel.z * 0.3, 0, -k * vel.x * 0.3);
  return true;
}

/**
 * The rank rooms' finish: every block within 5 of the winner's feet thrown outward as a
 * falling block (about 0.59 blocks/tick out, 0.47 up), leaving a crater.
 */
export function crater(floor: Floor, t0: number, radius = 5) {
  const rng = seeded(7);
  const thrown = floor.blocks
    .filter((b) => b.home.length() <= radius + 0.01)
    .map((b) => {
      const out = v3(b.home.x, 0, b.home.z);
      if (out.lengthSq() < 0.01) out.set(rng.range(-1, 1), 0, rng.range(-1, 1));
      out.normalize().multiplyScalar(11.8 * rng.range(0.7, 1.1));
      out.y = 9.4 * rng.range(0.7, 1.2);
      return { ...b, vel: out };
    });
  return (t: number) => {
    for (const b of thrown) {
      if (t < t0) {
        b.obj.visible = true;
        b.obj.position.copy(b.home);
        b.obj.rotation.set(0, 0, 0);
      } else {
        b.obj.visible = fly(b.obj, b.home, b.vel, t, t0, 2.2);
      }
    }
  };
}

/** Bursts of firework sparks, and rockets that climb and burst. */
export class Fireworks {
  private rockets: Array<{ t0: number; from: THREE.Vector3; rise: number; height: number; color: string; fade?: string }> = [];
  private field: ParticleField;
  constructor(field: ParticleField) {
    this.field = field;
  }

  burst(at: THREE.Vector3, color: string, fade?: string, count = 70, speed = 5) {
    const v = v3();
    for (let i = 0; i < count; i++) {
      v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
      if (v.lengthSq() > 1) {
        i--;
        continue;
      }
      v.normalize().multiplyScalar(speed * (0.75 + Math.random() * 0.25));
      this.field.emit("spark", at, v, 0.9 + Math.random() * 0.5, fade && Math.random() < 0.3 ? fade : color);
    }
    this.field.emit("flash", at, v3(), 0.15, color);
  }

  /** A rocket from `from`, `height` blocks up over `rise` seconds, bursting at the top. */
  launch(t0: number, from: THREE.Vector3, color: string, height = 7, rise = 1, fade?: string) {
    this.rockets.push({ t0, from: from.clone(), rise, height, color, fade });
  }

  update(t: number, dt: number) {
    const p = v3();
    for (const r of this.rockets) {
      const k = (t - r.t0) / r.rise;
      if (k >= 0 && k < 1) {
        p.copy(r.from).add(v3(0, r.height * (1 - (1 - k) * (1 - k)), 0));
        this.field.emit("spark", p, v3(Math.random() - 0.5, -1, Math.random() - 0.5), 0.4, "#ffffff");
      }
      if (crossed(t, dt, r.t0 + r.rise)) this.burst(p.copy(r.from).add(v3(0, r.height, 0)), r.color, r.fade);
    }
  }
}

/** A bolt from the sky to `at`, drawn for a moment from `t0`. */
export function lightning(at: THREE.Vector3, seed = 3) {
  const rng = seeded(seed);
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: "#e8f0ff", transparent: true, opacity: 0.9 });
  let p = at.clone().add(v3(0, 24, 0));
  while (p.y > at.y) {
    const next = v3(at.x + rng.range(-1.2, 1.2), p.y - rng.range(1.5, 3), at.z + rng.range(-1.2, 1.2));
    if (next.y < at.y) next.set(at.x, at.y, at.z);
    const len = p.distanceTo(next);
    for (const w of [0.18, 0.4]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(w, len, w), w > 0.2 ? new THREE.MeshBasicMaterial({ color: "#9fb8ff", transparent: true, opacity: 0.35 }) : mat);
      seg.position.copy(p).add(next).multiplyScalar(0.5);
      seg.quaternion.setFromUnitVectors(v3(0, 1, 0), next.clone().sub(p).normalize());
      group.add(seg);
    }
    p = next;
  }
  group.visible = false;
  return {
    object: group,
    update(t: number, t0: number) {
      const k = t - t0;
      group.visible = k >= 0 && k < 0.45 && Math.floor(k / 0.075) % 3 !== 1;
    },
  };
}

/** `count` particles of `id` scattered `spread` around `at`, the game's particle call. */
export function puff(field: ParticleField, id: string, at: THREE.Vector3, count: number, spread: THREE.Vector3, speed = 0, color?: string) {
  const p = v3();
  const v = v3();
  for (let i = 0; i < count; i++) {
    p.set(at.x + (Math.random() * 2 - 1) * spread.x, at.y + (Math.random() * 2 - 1) * spread.y, at.z + (Math.random() * 2 - 1) * spread.z);
    v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(speed * 20);
    field.emit(id, p, v, 0.5 + Math.random() * 0.6, color);
  }
}

/**
 * Where an item sits in the right hand, in the arm's own frame, as the game draws it:
 * ItemInHandLayer turns the pose -90° about X and 180° about Y and moves it (1/16, 2/16, -10/16)
 * blocks; the item model's third-person right-hand display (item/handheld.json: translation
 * [0, 4, 0.5] px, rotation [0, -90, 55]°, scale 0.85) is applied on top. Item meshes here are
 * centred on their origin, as the game's item models are once it moves them half a block.
 */
const HAND = new THREE.Matrix4()
  .makeRotationX(-Math.PI / 2)
  .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
  .multiply(new THREE.Matrix4().makeTranslation(1 / 16, 2 / 16, -10 / 16))
  .multiply(new THREE.Matrix4().makeTranslation(0, 4 / 16, 0.5 / 16))
  .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, -90 * DEG, 55 * DEG, "XYZ")))
  .multiply(new THREE.Matrix4().makeScale(0.85, 0.85, 0.85));

/** Puts `child` in a model's right hand. */
export function hold(model: THREE.Object3D, child: THREE.Object3D) {
  const arm = bone(model, "rightArm");
  if (!arm) return;
  HAND.decompose(child.position, child.quaternion, child.scale);
  arm.add(child);
}


export function lap(t: number) {
  const a = ((t % 2.4) / 2.4) * Math.PI * 2;
  return { pos: v3(3 * Math.sin(a), 0, 3 * Math.cos(a)), dir: v3(Math.cos(a), 0, -Math.sin(a)) };
}

/**
 * Where LegacyEngine's WinEffectGadget.teleport() stands the players: 10 blocks out along the base
 * location's facing (+Z) and 3 up, looking at the winner's feet. Eye height 1.62; the game's FOV.
 */
export function gameView(): View {
  // The look runs from their feet to the base, so from the eye it points 3 down over 10 across.
  return { from: v3(0, 3 + 1.62, 10), at: v3(0, 1.62, 0), fov: 70 };
}
