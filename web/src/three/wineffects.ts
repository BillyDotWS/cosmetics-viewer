/**
 * Win effects as short looping scenes, after the Flint classes (ModernEngine
 * cosmetics/impl/wineffect). Each one stages the winner, the blocks, mobs and particles
 * the game spawns, on a timeline in seconds (20 ticks = 1 s), and loops.
 *
 * Coordinates are blocks, the winner stands at the origin facing +Z (the camera).
 */
import * as THREE from "three";
import type { ParticleField } from "./particles";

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
}

type Builder = (kit: Kit) => Promise<WinScene>;

// Helpers

const TICK = 1 / 20;
const DEG = Math.PI / 180;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 before `a`, 1 after `b`, linear between. */
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
  new THREE.Box3(v3(x0, y0, z0), v3(x1, y1, z1));

/** A seeded generator, so every loop and every still plays the same. */
function seeded(seed: number) {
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
function every(rate: number) {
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
const crossed = (t: number, dt: number, mark: number) => t >= mark && t - dt < mark;

/** Turns a model to look along (dx, dz). */
function face(obj: THREE.Object3D, dx: number, dz: number) {
  obj.rotation.y = Math.atan2(dx, dz);
}

// Bone names below are the scenes' own; the models are Java Edition layers.
const JAVA_BONES: Record<string, string> = {
  rightArm: "right_arm",
  leftArm: "left_arm",
  rightLeg: "right_leg",
  leftLeg: "left_leg",
  leg0: "right_hind_leg",
  leg1: "left_hind_leg",
};

/**
 * Sets a bone's rotation in degrees. +x swings a limb forward, +z raises a right arm sideways.
 * Java layers are drawn flipped on X and Y (javaModel.ts), so X and Y turn the other way there.
 */
function pose(model: THREE.Object3D, bone: string, x = 0, y = 0, z = 0) {
  const b = model.getObjectByName(JAVA_BONES[bone] ?? bone);
  if (b) b.rotation.set(-x * DEG, -y * DEG, z * DEG, "ZYX");
}

/** The main-arm swing, a third of a second from `t0`. */
function swing(model: THREE.Object3D, t: number, t0: number) {
  const k = (t - t0) / 0.3;
  pose(model, "rightArm", k >= 0 && k < 1 ? Math.sin(k * Math.PI) * 100 : 0);
}

/** Legs and arms swinging, for a model on the move. */
function stride(model: THREE.Object3D, t: number, speed = 10, amount = 40) {
  const a = Math.sin(t * speed) * amount;
  pose(model, "rightLeg", a);
  pose(model, "leftLeg", -a);
  pose(model, "leg0", a);
  pose(model, "leg1", -a);
  pose(model, "rightArm", -a * 0.8);
  pose(model, "leftArm", a * 0.8);
}

function cameraOf(obj: THREE.Object3D): THREE.Camera | undefined {
  let o: THREE.Object3D | null = obj;
  while (o?.parent) o = o.parent;
  return o?.userData.camera;
}

function billboard(obj: THREE.Object3D) {
  const cam = cameraOf(obj);
  if (cam) obj.quaternion.copy(cam.quaternion);
}

/** Tints a model's own materials, or restores them (hurt flashes, a creeper's fuse). */
function tint(model: THREE.Object3D, color: string | null) {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshLambertMaterial[]) {
      m.emissive?.set(color ?? "#000000");
    }
  });
}

const SKINS = ["steve", "alex", "ari", "efe", "kai", "makena", "noor", "sunny", "zuri"].map(
  (n) => `/mc/java/entity/player/wide/${n}.png`,
);

/** Another player, for the effects that stage the losers. */
async function npc(kit: Kit, i: number) {
  return kit.player(SKINS[(i + 1) % SKINS.length]);
}

/** A ring of `n` points, the way Mineplex lays out its crowds: starting east, turning. */
function ring(n: number, r: number, from = 0, sweep = Math.PI * 2) {
  return Array.from({ length: n }, (_, i) => {
    const a = from + (sweep * i) / (sweep >= Math.PI * 2 ? n : Math.max(1, n - 1));
    return v3(Math.cos(a) * r, 0, Math.sin(a) * r);
  });
}

/** Around the winner, leaving a 50° gap either side of the camera (+Z). */
function arc(n: number, r: number) {
  const gap = 50 * DEG;
  return Array.from({ length: n }, (_, i) => {
    const a = gap + ((2 * Math.PI - 2 * gap) * i) / (n - 1);
    return v3(Math.sin(a) * r, 0, Math.cos(a) * r);
  });
}

interface Floor {
  group: THREE.Group;
  blocks: Array<{ obj: THREE.Object3D; home: THREE.Vector3 }>;
}

/**
 * A round podium of blocks centred on whole coordinates, so the winner at the origin stands
 * in the middle of a block. Each layer is [block id, depth]: the first is the surface.
 */
async function podium(kit: Kit, radius: number, layers: string[] = ["stone_bricks"], edge?: string): Promise<Floor> {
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

const G = 16; // falling-block gravity, blocks/s² (0.04 per tick²)

/** Positions under gravity from a launch at `t0`. Returns false once it is past `life`. */
function fly(obj: THREE.Object3D, from: THREE.Vector3, vel: THREE.Vector3, t: number, t0: number, life = 2.5, g = G) {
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
function crater(floor: Floor, t0: number, radius = 5) {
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
class Fireworks {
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
function lightning(at: THREE.Vector3, seed = 3) {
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
function puff(field: ParticleField, id: string, at: THREE.Vector3, count: number, spread: THREE.Vector3, speed = 0, color?: string) {
  const p = v3();
  const v = v3();
  for (let i = 0; i < count; i++) {
    p.set(at.x + (Math.random() * 2 - 1) * spread.x, at.y + (Math.random() * 2 - 1) * spread.y, at.z + (Math.random() * 2 - 1) * spread.z);
    v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(speed * 20);
    field.emit(id, p, v, 0.5 + Math.random() * 0.6, color);
  }
}

/** Puts `child` in a model's right hand, ten pixels down the arm from the shoulder. */
function hold(model: THREE.Object3D, child: THREE.Object3D) {
  const arm = model.getObjectByName("right_arm");
  if (!arm) return;
  child.scale.setScalar(0.7);
  // In the arm's flipped Java frame +y runs down the arm and -z is forward.
  child.position.set(-0.06, 0.6, -0.19);
  child.rotation.set(-Math.PI / 2, Math.PI / 2, 0);
  child.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
  arm.add(child);
}

const EFFECTS: Record<string, Builder> = {};

export async function winScene(id: string, kit: Kit): Promise<WinScene | null> {
  const build = EFFECTS[id];
  return build ? build(kit) : null;
}

// The effects. Times are seconds; the spec's ticks are /20.

EFFECTS.wineffect_rise_of_the_dead = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["stone_bricks"]);
  const winner = await kit.player();
  const field = await kit.particles(["block", "smoke"]);
  const spots = arc(8, 3.5);
  const dead = await Promise.all(spots.map(() => kit.mob("zombie")));
  dead.forEach((z, i) => {
    if (!z) return;
    face(z, -spots[i].x, -spots[i].z);
    root.add(z);
  });
  root.add(floor.group, winner, field.object);
  const dirt = every(20 / 3);
  return {
    object: root,
    length: 5,
    still: 2.9,
    bounds: box(-4.5, -0.5, -4.5, 4.5, 2.5, 4.5),
    update(t, dt) {
      dead.forEach((z, i) => {
        if (!z) return;
        const start = i * 6 * TICK;
        const k = span(t, start, start + 1.5);
        z.position.set(spots[i].x, -2 + 2 * k, spots[i].z);
        const up = k >= 1;
        pose(z, "rightArm", up ? 90 : 0);
        pose(z, "leftArm", up ? 90 : 0);
        if (crossed(t, dt, start + 1.5)) puff(field, "smoke", v3(spots[i].x, 1, spots[i].z), 8, v3(0.3, 0.5, 0.3));
      });
      dirt(dt, () => {
        dead.forEach((_, i) => {
          const start = i * 6 * TICK;
          if (t > start && t < start + 1.5) puff(field, "block", spots[i], 6, v3(0.3, 0.1, 0.3), 0.08, "#79553a");
        });
      });
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_castle_triumph = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["stone_bricks"]);
  const winner = await kit.player();
  const field = await kit.particles(["dust", "spark", "flash"]);
  const fireworks = new Fireworks(field);
  const spots = arc(6, 3.2);
  const banners = await Promise.all(
    spots.map(() =>
      kit.banner({ base: "blue", patterns: [{ pattern: "minecraft:border", color: "yellow" }, { pattern: "minecraft:circle", color: "yellow" }] }),
    ),
  );
  banners.forEach((b, i) => {
    b.scale.setScalar(0.85);
    face(b, spots[i].x, spots[i].z);
    root.add(b);
  });
  root.add(floor.group, winner, field.object);
  const length = 7.5;
  for (let n = 1; n * 1.25 < length; n++) {
    const s = spots[n % 6];
    fireworks.launch(n * 1.25 - 0.01, v3(s.x, 5.5, s.z), n % 2 ? "#ffc800" : "#2846c8", 0, 0.01, "#ffffff");
  }
  const helix = every(20);
  return {
    object: root,
    length,
    still: 2.6,
    bounds: box(-4, -0.5, -4, 4, 6, 4),
    update(t, dt) {
      const k = span(t, 0, 1);
      banners.forEach((b, i) => b.position.set(spots[i].x, -2 + 2 * k, spots[i].z));
      let tick = Math.floor((t - dt) * 20);
      helix(dt, () => {
        tick++;
        const h = (tick % 40) / 13;
        for (const strand of [0, 1]) {
          const a = tick / 6 + strand * Math.PI;
          field.emit("dust", v3(Math.cos(a) * 1.2, h, Math.sin(a) * 1.2), v3(), 1, strand ? "#ffc800" : "#2846c8");
        }
      });
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_podium = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 4, ["quartz_bricks"], "gold_block");
  const winner = await kit.player();
  const field = await kit.particles(["spark", "flash"]);
  const fireworks = new Fireworks(field);
  const rng = seeded(11);
  const length = 4.05;
  for (let t0 = 0.25; t0 < length; t0 += 0.5) {
    const tick = t0 * 20;
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 + (tick % 240) * (Math.PI / 120);
      const color = new THREE.Color().setHSL(rng.next(), 0.9, 0.6).getStyle();
      fireworks.launch(t0, v3(3 * Math.sin(a), 0, 3 * Math.cos(a)), color, 6, 0.9);
    }
  }
  root.add(floor.group, winner, field.object);
  // Facing west, then a quarter turn every second: north, east, south.
  const headings = [-Math.PI / 2, -Math.PI, -1.5 * Math.PI, -2 * Math.PI];
  return {
    object: root,
    length,
    still: 1.35,
    bounds: box(-4, -0.5, -4, 4, 6.5, 4),
    update(t, dt) {
      const seg = Math.min(3, Math.max(0, t - 1));
      const i = Math.min(2, Math.floor(seg));
      winner.rotation.y = seg >= 3 ? headings[3] : headings[i] + (headings[i + 1] - headings[i]) * (seg - i);
      pose(winner, "head", -27);
      swing(winner, t, Math.floor((t - 0.25) / 0.5) * 0.5 + 0.25);
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

// The logo's real colours live in a schematic the source does not include; this is an "M"
// in orange wool on black terracotta, which the wipe turns white as the game does.
const LOGO = [
  "kkkkkkkkkkkkkkk",
  "kookkkkkkkkkook",
  "koookkkkkkkoook",
  "kooookkkkkooook",
  "kookookkkookook",
  "kookkookookkook",
  "kookkkooookkook",
  "kookkkkookkkook",
  "kkkkkkkkkkkkkkk",
];

EFFECTS.wineffect_mineplex_logo = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 4, ["smooth_stone"]);
  const winner = await kit.player();
  const field = await kit.particles(["explosion_emitter", "spark", "flash"]);
  const fireworks = new Fireworks(field);
  const [stone, orange, black, white] = await Promise.all(
    ["stone", "orange_wool", "black_terracotta", "white_terracotta"].map((b) => kit.block(b)),
  );
  const cols = LOGO[0].length;
  const cells = LOGO.flatMap((row, y) =>
    [...row].map((c, x) => {
      const pos = v3(x - (cols - 1) / 2, LOGO.length - y + 0.5, -4);
      const pieces = { stone: stone.clone(), real: (c === "o" ? orange : black).clone(), white: c === "o" ? null : white.clone() };
      for (const p of [pieces.stone, pieces.real, pieces.white]) {
        if (!p) continue;
        p.position.copy(pos);
        root.add(p);
      }
      return { x, ...pieces };
    }),
  );
  const rng = seeded(5);
  const debris = await Promise.all(
    Array.from({ length: 14 }, async () => ({
      obj: await kit.block("stone"),
      from: v3(rng.range(-cols / 2, cols / 2), rng.range(3, LOGO.length), -3.5),
      vel: v3(0, 0, 20),
    })),
  );
  debris.forEach((d) => root.add(d.obj));
  const length = 7;
  for (let t0 = 3.5; t0 < length; t0 += 0.45) {
    fireworks.launch(t0, v3(rng.range(-6, 6), 10 + rng.range(-1.5, 1.5), rng.range(-4, 2)), "#ffa500", 0, 0.01, "#000000");
  }
  root.add(floor.group, winner, field.object);
  return {
    object: root,
    length,
    still: 4.6,
    bounds: box(-9, -0.5, -4.5, 9, 10, 3),
    update(t, dt) {
      const revealed = t >= 3;
      winner.visible = revealed;
      const wiped = t < 3.5 ? -1 : Math.floor((t - 3.5) / 0.15);
      for (const c of cells) {
        const white = !!c.white && revealed && wiped >= cols - 1 - c.x;
        c.stone.visible = !revealed;
        c.real.visible = revealed && !white;
        if (c.white) c.white.visible = white;
      }
      for (const d of debris) d.obj.visible = fly(d.obj, d.from, d.vel, t, 3, 1);
      if (crossed(t, dt, 3)) puff(field, "explosion_emitter", v3(0, 5, -4), 10, v3(4, 4, 0));
      if (t > 3.5) swing(winner, t, 3.5 + Math.floor((t - 3.5) / 0.45) * 0.45);
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_mr_punchman = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 4, ["smooth_stone"]);
  const winner = await kit.player();
  const spots = ring(6, 3, 0);
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    l.position.copy(spots[i]);
    face(l, -spots[i].x, -spots[i].z);
    root.add(l);
  });
  root.add(floor.group, winner);
  // The game punches the next loser every tick after the first; a little slower reads better.
  const punch = (i: number) => 1 + i * 0.3;
  return {
    object: root,
    length: 4.5,
    still: 1.65,
    bounds: box(-4, -0.5, -4, 4, 2.5, 4),
    update(t) {
      let target = -1;
      losers.forEach((l, i) => {
        l.visible = t < punch(i);
        if (t >= punch(i)) target = i;
      });
      const look = target < 0 ? v3(0, 0, 1) : spots[target];
      face(winner, look.x, look.z);
      swing(winner, t, target < 0 ? -1 : punch(target));
    },
  };
};

/** Flames and Snow Trail: the winner laps a radius-3 circle every 2.4 s. */
function lap(t: number) {
  const a = ((t % 2.4) / 2.4) * Math.PI * 2;
  return { pos: v3(3 * Math.sin(a), 0, 3 * Math.cos(a)), dir: v3(Math.cos(a), 0, -Math.sin(a)) };
}

EFFECTS.wineffect_flames = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["netherrack"], "nether_bricks");
  const winner = await kit.player();
  const field = await kit.particles(["flame"]);
  root.add(floor.group, winner, field.object);
  const burst = every(20 / 3);
  return {
    object: root,
    length: 4.8,
    still: 2.0,
    bounds: box(-4, -0.5, -4, 4, 2.5, 4),
    update(t, dt) {
      const { pos, dir } = lap(t);
      winner.position.copy(pos);
      face(winner, dir.x, dir.z);
      stride(winner, t, 14, 45);
      burst(dt, () => puff(field, "flame", pos, 50, v3(0.05, 0.05, 0.05), 0.1));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_snow_trail = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["snow"], "packed_ice");
  const winner = await kit.player();
  const field = await kit.particles(["item_snowball", "snowflake"]);
  root.add(floor.group, winner, field.object);
  const trail = every(20);
  const snow = every(40);
  return {
    object: root,
    length: 4.8,
    still: 2.0,
    bounds: box(-4, -0.5, -4, 4, 3, 4),
    update(t, dt) {
      const { pos, dir } = lap(t);
      winner.position.copy(pos);
      face(winner, dir.x, dir.z);
      stride(winner, t, 8, 25);
      trail(dt, () => {
        puff(field, "item_snowball", pos.clone().add(v3(0, 1, 0)), 4, v3(0.3, 1, 0.3));
        puff(field, "item_snowball", pos.clone().add(v3(0, 0.2, 0)), 4, v3(0.6, 0.2, 0.6));
      });
      snow(dt, () => field.emit("snowflake", v3((Math.random() - 0.5) * 12, 7, (Math.random() - 0.5) * 12), v3(0.3, -2.2, 0), 3.2));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_hype_train = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 4, ["polished_andesite"]);
  const winner = await kit.player();
  const field = await kit.particles(["cloud", "poof"]);
  // The room and the train are schematics the source does not include: a straight track
  // 3 blocks out, an engine and carts, at the game's 1 block per tick.
  const trackZ = -3;
  const [rail, bed] = await Promise.all([kit.block("powered_rail"), kit.block("polished_andesite")]);
  for (let x = -14; x <= 14; x++) {
    const r = rail.clone();
    r.scale.set(1, 0.06, 1);
    r.position.set(x, 0.03, trackZ);
    const b = bed.clone();
    b.position.set(x, -0.5, trackZ);
    root.add(r, b);
  }
  const train = new THREE.Group();
  const loads = ["furnace", "gold_block", "diamond_block", "emerald_block", "redstone_block", "lapis_block"];
  for (let i = 0; i < loads.length; i++) {
    const cart = await kit.mob("minecart");
    const load = await kit.block(loads[i]);
    const car = new THREE.Group();
    if (cart) {
      cart.rotation.y = Math.PI / 2;
      car.add(cart);
    }
    load.scale.setScalar(0.75);
    load.position.y = 0.55;
    car.add(load);
    car.position.x = -i * 1.3;
    train.add(car);
  }
  train.position.z = trackZ;
  const mates = [v3(-2, 0, 0), v3(2, 0, 0), v3(-1, 0, 1), v3(1, 0, 1)];
  const onTrack = [v3(-5, 0, trackZ), v3(1, 0, trackZ), v3(6, 0, trackZ)];
  const crowd = await Promise.all([...mates, ...onTrack].map((_, i) => npc(kit, i)));
  crowd.forEach((c, i) => {
    c.position.copy(i < mates.length ? mates[i] : onTrack[i - mates.length]);
    face(c, 0, i < mates.length ? -1 : 1);
    root.add(c);
  });
  face(winner, 0, -1);
  root.add(floor.group, winner, train, field.object);
  const start = 0.5;
  const speed = 20;
  return {
    object: root,
    length: 4,
    still: 1.05,
    fromBehind: true,
    bounds: box(-7, -0.5, -4.5, 7, 3, 2),
    update(t, dt) {
      const head = -16 + Math.max(0, t - start) * speed;
      train.position.x = head;
      train.visible = t >= start && head - loads.length * 1.3 < 15;
      onTrack.forEach((p, i) => {
        const c = crowd[mates.length + i];
        const hit = start + (p.x + 16) / speed;
        c.visible = t < hit;
        if (crossed(t, dt, hit)) {
          puff(field, "cloud", p.clone().add(v3(0, 1, 0)), 40, v3(0.4, 0.4, 0.4), 0.15);
          puff(field, "poof", p.clone().add(v3(0, 1, 0)), 12, v3(0.3, 0.3, 0.3), 0.1);
        }
      });
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_baby_chicken = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["hay_block"]);
  const winner = await kit.player();
  const field = await kit.particles(["poof"]);
  const hen = (await kit.mob("chicken"))!;
  const team = ring(3, 3, 0);
  const chicks = await Promise.all(team.map(() => kit.mob("chicken", "baby")));
  chicks.forEach((c, i) => {
    if (!c) return;
    c.position.copy(team[i]);
    root.add(c);
  });
  const rng = seeded(21);
  const eggs = await Promise.all(
    Array.from({ length: 10 }, async () => ({ obj: (await kit.item("egg"))!, vel: v3(rng.range(-2, 2), 10, rng.range(-2, 2)) })),
  );
  eggs.forEach((e) => {
    e.obj.scale.setScalar(0.35);
    root.add(e.obj);
  });
  const hatch = 2;
  const length = 7;
  // Every 2 s the chicken darts to a random point 4 blocks out.
  const stops = [v3()];
  for (let t0 = hatch; t0 < length; t0 += 2) {
    const a = rng.range(0, Math.PI * 2);
    stops.push(v3(Math.cos(a) * 4, 0, Math.sin(a) * 4));
  }
  const bawks = await Promise.all(Array.from({ length: 6 }, () => kit.text("Bawk!", ["white"])));
  const bawkDirs = Array.from({ length: 24 }, () => {
    const a = rng.range(0, Math.PI * 2);
    return v3(Math.cos(a) * 8, 12, Math.sin(a) * 8);
  });
  bawks.forEach((b) => root.add(b));
  root.add(floor.group, winner, hen, field.object);
  const henAt = (t: number) => {
    if (t < hatch) return { pos: v3(), moving: false, dir: v3(0, 0, 1) };
    const k = Math.floor((t - hatch) / 2);
    const from = stops[Math.min(k, stops.length - 1)];
    const to = stops[Math.min(k + 1, stops.length - 1)];
    const p = span(t - hatch - k * 2, 0, from.distanceTo(to) / 7);
    return { pos: from.clone().lerp(to, p), moving: p > 0 && p < 1, dir: to.clone().sub(from) };
  };
  return {
    object: root,
    length,
    still: 2.35,
    bounds: box(-5, -0.5, -5, 5, 3, 5),
    update(t, dt) {
      winner.visible = t < hatch;
      hen.visible = t >= hatch;
      const { pos, moving, dir } = henAt(t);
      hen.position.copy(pos);
      if (dir.lengthSq() > 0) face(hen, dir.x, dir.z);
      stride(hen, moving ? t : 0, 20, 40);
      chicks.forEach((c, i) => c && face(c, pos.x - team[i].x, pos.z - team[i].z));
      eggs.forEach((e) => {
        e.obj.visible = t >= hatch;
        if (t < hatch) return;
        const k = Math.min(t - hatch, 1.3);
        e.obj.position.set(e.vel.x * k, Math.max(0.12, 1 + e.vel.y * k - 0.5 * G * k * k), e.vel.z * k);
      });
      // One "Bawk!" every half second after the hatch, each arcing out from the chicken.
      const n = Math.floor((t - hatch) / 0.5);
      bawks.forEach((b, i) => {
        const slot = n - ((((n - i) % bawks.length) + bawks.length) % bawks.length);
        const t0 = hatch + slot * 0.5;
        const k = t - t0;
        b.visible = t >= hatch && slot >= 0 && k < 0.7;
        if (!b.visible) return;
        const from = henAt(t0).pos;
        const d = bawkDirs[slot % bawkDirs.length];
        b.position.set(from.x + d.x * k * 0.3, 0.7 + d.y * k - 20 * k * k, from.z + d.z * k * 0.3);
        billboard(b);
      });
      if (crossed(t, dt, hatch)) {
        puff(field, "poof", v3(0, 1, 0), 120, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 120, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_lightning_strike = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 5, ["stone_bricks"]);
  const plain = await kit.player();
  const armed = await kit.player();
  await kit.armor(armed, "diamond");
  const sword = await kit.item("diamond_sword");
  if (sword) hold(armed, sword);
  const field = await kit.particles(["poof"]);
  const bolt = lightning(v3(), 4);
  root.add(floor.group, plain, armed, bolt.object, field.object);
  const strike = 2;
  return {
    object: root,
    length: 5,
    still: 2.25,
    bounds: box(-3, -0.5, -3, 3, 3.5, 3),
    update(t, dt) {
      plain.visible = t < strike;
      armed.visible = t >= strike;
      bolt.update(t, strike);
      if (crossed(t, dt, strike)) {
        puff(field, "poof", v3(0, 1, 0), 200, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 200, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_rise_of_the_elder_guardian = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 6, ["prismarine_bricks"], "dark_prismarine");
  const winner = await kit.player();
  const sword = await kit.item("diamond_sword");
  if (sword) hold(winner, sword);
  const field = await kit.particles(["poof"]);
  const elder = (await kit.mob("elder_guardian"))!;
  elder.scale.setScalar(2.35);
  const spots = [45, 135, 225, 315].map((a) => v3(Math.sin(a * DEG) * 5.7, 1, Math.cos(a * DEG) * 5.7));
  const guardians = await Promise.all(spots.map(() => kit.mob("guardian")));
  const beamMat = new THREE.MeshBasicMaterial({ color: "#6a4ad8", transparent: true, opacity: 0.85 });
  const beams = guardians.map((g, i) => {
    if (g) {
      g.position.copy(spots[i]);
      face(g, -spots[i].x, -spots[i].z);
      root.add(g);
    }
    const from = spots[i].clone().add(v3(0, 0.45, 0));
    const to = v3(0, 1.2, 0);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.14, from.distanceTo(to), 0.14), beamMat);
    beam.position.copy(from).add(to).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(v3(0, 1, 0), to.clone().sub(from).normalize());
    root.add(beam);
    return beam;
  });
  root.add(floor.group, winner, elder, field.object);
  const purple = new THREE.Color("#5a3fd0");
  const gold = new THREE.Color("#f2d36b");
  return {
    object: root,
    length: 6.5,
    still: 2.8,
    bounds: box(-5, -0.5, -5, 5, 3.5, 5),
    update(t, dt) {
      const on = t >= 1 && t < 4;
      // Vanilla beams charge over 4 s from purple toward gold; these stop at three quarters.
      beamMat.color.copy(purple).lerp(gold, span(t, 1, 5));
      const pulse = 1 + Math.sin(t * 30) * 0.15;
      beams.forEach((b) => {
        b.visible = on;
        b.scale.set(pulse, 1, pulse);
      });
      winner.visible = t < 4;
      elder.visible = t >= 4;
      if (crossed(t, dt, 4)) {
        puff(field, "poof", v3(0, 1, 0), 200, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 200, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_lava_trap = async (kit) => {
  const root = new THREE.Group();
  const field = await kit.particles(["lava"]);
  const [brick, lavaBlock] = await Promise.all([kit.block("stone_bricks"), kit.block("lava_still")]);
  // The trap room is a schematic the source does not include: a floor whose far half drops
  // into lava 4 blocks down.
  const trap: THREE.Object3D[] = [];
  const put = (proto: THREE.Object3D, x: number, y: number, z: number) => {
    const b = proto.clone();
    b.position.set(x, y + 0.5, z);
    root.add(b);
    return b;
  };
  for (let x = -4; x <= 4; x++) {
    for (let z = -2; z <= 6; z++) {
      const pit = z >= 2 && z <= 5 && Math.abs(x) <= 3;
      const tile = put(brick, x, -1, z);
      if (pit) {
        trap.push(tile);
        put(lavaBlock, x, -5, z);
        put(brick, x, -6, z);
      } else if (z >= 1 && z <= 5 && Math.abs(x) <= 4) {
        // The pit's sides and back; the front is left open so the fall shows.
        for (let y = -2; y >= -6; y--) put(brick, x, y, z);
      }
    }
  }
  const winner = await kit.player();
  const lever = (await kit.item("lever"))!;
  lever.scale.setScalar(0.6);
  lever.position.set(0, 0.3, 1);
  const rows = [...[-1.5, -0.5, 0.5, 1.5].map((x) => v3(x, 0, 3.25)), ...[-1, 0, 1].map((x) => v3(x, 0, 4.55))];
  const losers = await Promise.all(rows.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    l.position.copy(rows[i]);
    face(l, 0, -1);
    root.add(l);
  });
  root.add(winner, lever, field.object);
  const drop = 3.5;
  const pops = every(6);
  return {
    object: root,
    length: 6,
    still: 3.9,
    bounds: box(-4.5, -5, -2.5, 4.5, 2.5, 6.5),
    update(t, dt) {
      pose(winner, "head", t >= 2 ? 40 : 0);
      swing(winner, t, 3);
      lever.rotation.z = t >= 3 ? -0.6 : 0.6;
      trap.forEach((b) => (b.visible = t < drop));
      // Their fall quickens 0.15 a tick, to 1.5 blocks a tick, onto the lava.
      const k = Math.max(0, t - drop) * 20;
      const fallen = Math.min(4, 0.075 * k * k);
      losers.forEach((l) => (l.position.y = -fallen));
      if (t > drop) pops(dt, () => field.emit("lava", v3((Math.random() - 0.5) * 6, -3.9, 2 + Math.random() * 3.5), v3(0, 5, 0), 1.2));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_earthquake = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 8, ["moss_block", "dirt"]);
  const winner = await kit.player();
  const field = await kit.particles(["explosion"]);
  const rng = seeded(31);
  const land = 1.6;
  const ringAt = (r: number) => land + Math.ceil(r / 0.8) * 0.25;
  // Copies of 70% of the surface blocks, thrown as the ring passes them; the ground stays.
  const surface = floor.blocks.filter((b) => b.home.y > -1 && Math.hypot(b.home.x, b.home.z) > 0.8);
  const moss = await kit.block("moss_block");
  const thrown = surface
    .filter(() => rng.next() < 0.7)
    .map((b) => {
      const r = Math.hypot(b.home.x, b.home.z);
      const obj = moss.clone();
      root.add(obj);
      const vel = v3((b.home.x / r) * 6, rng.range(10, 20), (b.home.z / r) * 6);
      return { obj, from: b.home.clone().add(v3(0, 1, 0)), vel, t0: ringAt(r) };
    });
  const spots = ring(6, 4, 0).map((p) => p.multiplyScalar(1 + rng.range(0.4, 0.9) / 4));
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    face(l, -spots[i].x, -spots[i].z);
    root.add(l);
  });
  root.add(floor.group, winner, field.object);
  const drag = -Math.log(0.91) * 20;
  return {
    object: root,
    length: 7,
    still: 2.55,
    bounds: box(-6, -0.5, -6, 6, 5, 6),
    update(t, dt) {
      // From 0.5 s the winner falls 25 blocks, faster each tick up to 32 blocks/s.
      const k = Math.max(0, t - 0.5);
      const fell = k < 0.667 ? 24 * k * k : 10.7 + 32 * (k - 0.667);
      winner.position.y = Math.max(0, 25 - fell);
      if (crossed(t, dt, land)) puff(field, "explosion", v3(0, 0.5, 0), 6, v3(1, 0.3, 1));
      for (const b of thrown) b.obj.visible = fly(b.obj, b.from, b.vel, t, b.t0, 2.4);
      losers.forEach((l, i) => {
        const k2 = Math.max(0, t - ringAt(spots[i].length()));
        const out = (1 - Math.exp(-drag * k2)) / drag;
        l.position.copy(spots[i]).addScaledVector(spots[i].clone().normalize(), 28 * out);
        l.position.y = 20 * out;
        tint(l, k2 > 0 && k2 < 0.25 ? "#aa0000" : null);
        l.visible = k2 < 1.5;
      });
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_party_animal = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 8, ["moss_block"]);
  // The cake podium is a schematic the source does not include: a 3x3 cake to stand on.
  const cake = await kit.block("cake");
  for (let x = -1; x <= 1; x++) {
    for (let z = -1; z <= 1; z++) {
      const c = cake.clone();
      c.position.set(x, 0.5, z);
      root.add(c);
    }
  }
  const winner = await kit.player();
  winner.position.y = 1;
  const field = await kit.particles(["spark", "flash"]);
  const fireworks = new Fireworks(field);
  const rng = seeded(41);
  const spots = ring(20, 6, 0);
  const kinds = spots.map(() => rng.pick(["pig", "sheep", "chicken", "cow"]));
  const animals = await Promise.all(kinds.map((k) => kit.mob(k)));
  const length = 6;
  // Every quarter second each animal on the ground hops with a 30% chance, and half of
  // those also send up a firework.
  const hops = animals.map((a, i) => {
    if (a) {
      a.position.copy(spots[i]);
      face(a, -spots[i].x, -spots[i].z);
      root.add(a);
    }
    const list: Array<{ t0: number; vy: number }> = [];
    let busy = 0;
    for (let t0 = 0; t0 < length - 0.6; t0 += 0.25) {
      if (t0 < busy || rng.next() > 0.3) continue;
      const vy = rng.range(2.2, 15.8);
      list.push({ t0, vy });
      busy = t0 + vy / 16;
      if (rng.next() < 0.5) {
        const color = new THREE.Color().setHSL(rng.next(), 0.9, 0.6).getStyle();
        fireworks.launch(t0, spots[i].clone().add(v3(0, 1, 0)), color, rng.range(6, 9), 1.1);
      }
    }
    return list;
  });
  root.add(floor.group, winner, field.object);
  return {
    object: root,
    length,
    still: 2.5,
    bounds: box(-7, -0.5, -7, 7, 7, 7),
    update(t, dt) {
      animals.forEach((a, i) => {
        if (!a) return;
        let y = 0;
        for (const h of hops[i]) {
          const k = t - h.t0;
          if (k >= 0) y = Math.max(y, h.vy * k - 16 * k * k);
        }
        a.position.y = y;
      });
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

const PRESENT = "http://textures.minecraft.net/texture/e6c4ded057c28b15465dc436af822a3de68782e6c3828c32aaaa8f4b9239ec";

EFFECTS.wineffect_merry_grinchmas = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 7, ["snow"]);
  const winner = await kit.player();
  const grinch = await kit.model("grinch", 1.6);
  const field = await kit.particles(["dust", "witch", "explosion", "cloud", "happy_villager", "firework", "snowflake"]);
  const bolt = lightning(v3(), 8);
  // Whoville's losers stand in the town below the winner; here they wait around the edge.
  const spots = [-70, -45, -20, 20, 45, 70].map((a) => v3(Math.sin(a * DEG) * 5.5, 0, Math.cos(a * DEG) * 5.5 - 1));
  const losers = await Promise.all(spots.map((_, i) => npc(kit, i)));
  losers.forEach((l, i) => {
    l.position.copy(spots[i]);
    face(l, -spots[i].x, -spots[i].z);
    root.add(l);
  });
  const presents = await Promise.all(spots.map(() => kit.skull(PRESENT)));
  presents.forEach((p) => {
    p.scale.setScalar(0.6);
    root.add(p);
  });
  root.add(floor.group, winner, grinch, bolt.object, field.object);
  const strike = 6;
  const throwAt = (i: number) => 7 + i * 0.2;
  const perTick = every(20);
  const snow = every(40);
  return {
    object: root,
    length: 10,
    still: 7.25,
    bounds: box(-6, -0.5, -6, 6, 4, 5),
    update(t, dt) {
      winner.visible = t < strike;
      grinch.visible = t >= strike;
      bolt.update(t, strike);
      let tick = Math.floor((t - dt) * 20);
      perTick(dt, () => {
        tick++;
        if (tick <= 120) {
          const p = tick / 120;
          for (const strand of [0, 1]) {
            for (let step = 0; step < 4; step++) {
              const a = tick * (0.25 + 0.35 * p) + strand * Math.PI + step * 0.35;
              const r = 1.6 - p;
              const h = (0.06 * tick + 0.55 * step) % 2.4;
              field.emit("dust", v3(Math.cos(a) * r, h, Math.sin(a) * r), v3(), 0.8, strand ? "#3bb54a" : "#d7263d");
            }
          }
          if (tick % 6 === 0) puff(field, "witch", v3(0, 1, 0), 4, v3(0.8, 0.8, 0.8));
        }
        if (tick >= 80 && tick < 120) puff(field, "dust", v3(0, 1, 0), 14, v3(0.25, 0.6, 0.25), 0, "#7ac142");
        if (tick > 120 && tick % 10 === 0) puff(field, "happy_villager", v3(0, 1.2, 0), 6, v3(0.6, 0.8, 0.6));
      });
      if (crossed(t, dt, strike)) {
        puff(field, "explosion", v3(0, 1, 0), 2, v3(0.2, 0.2, 0.2));
        puff(field, "cloud", v3(0, 0.5, 0), 40, v3(1.2, 0.5, 1.2), 0.05);
      }
      presents.forEach((p, i) => {
        const k = (t - throwAt(i)) / 0.4;
        const to = spots[i].clone().add(v3(0, 1, 0));
        p.visible = k >= 0 && k < 1;
        if (p.visible) {
          p.position.copy(v3(0, 3.2, 0)).lerp(to, k);
          p.position.y += Math.sin(Math.PI * k) * 2.5;
          p.rotation.y = k * 6;
        }
        if (crossed(t, dt, throwAt(i) + 0.4)) {
          puff(field, "explosion", to, 3, v3(0.3, 0.3, 0.3));
          puff(field, "firework", to, 20, v3(0.4, 0.4, 0.4), 0.08);
          puff(field, "dust", to, 20, v3(0.6, 0.6, 0.6), 0, "#d7263d");
          puff(field, "dust", to, 20, v3(0.6, 0.6, 0.6), 0, "#3bb54a");
        }
        losers[i].visible = t < throwAt(i) + 0.4;
      });
      snow(dt, () => field.emit("snowflake", v3((Math.random() - 0.5) * 14, 7, (Math.random() - 0.5) * 14), v3(0.3, -2.2, 0), 3.2));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_ejected = async (kit) => {
  const root = new THREE.Group();
  const winner = await kit.player();
  // Midnight sky, no room.
  const stars = new THREE.Group();
  const starMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });
  const starGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  const rng = seeded(51);
  for (let i = 0; i < 90; i++) {
    const s = new THREE.Mesh(starGeo, starMat);
    s.position.set(rng.range(-12, 12), rng.range(-4, 10), rng.range(-14, -6));
    stars.add(s);
  }
  const line = "Steve was The Impostor.";
  const typed = await Promise.all([...line].map((_, i) => kit.text(line.slice(0, i + 1), ["white"])));
  typed.forEach((m) => {
    m.scale.setScalar(3);
    m.position.set(0, 5.6, 0);
    m.visible = false;
    root.add(m);
  });
  root.add(stars, winner);
  const start = 2.05;
  const end = start + line.length * 0.1 + 2;
  return {
    object: root,
    length: 7,
    still: 4.2,
    bounds: box(-6, 1.5, -2, 6, 6.5, 2),
    update(t) {
      // 0.2 blocks and 3° a tick, from 20 blocks to the left.
      winner.position.set(-20 + t * 4, 3, 0);
      winner.rotation.y = t * 60 * DEG;
      pose(winner, "rightArm", 0, 0, 25);
      pose(winner, "leftArm", 0, 0, -25);
      const shown = Math.min(typed.length - 1, Math.floor((t - start) / 0.1));
      typed.forEach((m, i) => {
        m.visible = t >= start && i === shown && t < end + 0.5;
        if (!m.visible) return;
        (m.material as THREE.MeshBasicMaterial).opacity = 1 - span(t, end, end + 0.5);
        billboard(m);
      });
    },
  };
};

EFFECTS.wineffect_elite = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 7, ["polished_blackstone_bricks", "blackstone", "blackstone"]);
  const winner = await kit.player();
  const creeper = (await kit.mob("creeper"))!;
  creeper.position.set(0, 0, -2);
  const field = await kit.particles(["explosion_emitter", "explosion"]);
  // Spawns at 0.9 s and is lit at once: the vanilla 1.5 s fuse.
  const boom = 2.4;
  const blast = crater(floor, boom);
  root.add(floor.group, winner, creeper, field.object);
  return {
    object: root,
    length: 5,
    still: 2.3,
    bounds: box(-6, -3.5, -6, 6, 4, 6),
    update(t, dt) {
      creeper.visible = t >= 0.9 && t < boom;
      winner.visible = t < boom;
      const fuse = span(t, 0.9, boom);
      creeper.scale.setScalar(1 + fuse * fuse * 0.25);
      tint(creeper, fuse > 0 && Math.floor(t * 8) % 2 === 0 ? "#888888" : null);
      blast(t);
      if (crossed(t, dt, boom)) {
        puff(field, "explosion_emitter", v3(0, 1, -1), 3, v3(1, 0.5, 1));
        puff(field, "explosion", v3(0, 0.5, 0), 14, v3(3, 1, 3));
      }
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_divine = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 7, ["end_stone_bricks", "end_stone", "end_stone"]);
  const winner = await kit.player();
  const dragon = (await kit.mob("ender_dragon"))!;
  dragon.scale.setScalar(0.7);
  const field = await kit.particles(["explosion_emitter", "explosion", "dragon_breath"]);
  // The game orbits half a lap at radius 15 over 7.5 s before the dive; quicker and closer
  // here so the dragon stays in view.
  const R = 8;
  const orbit = 5;
  const dive = 0.8;
  const boom = orbit + dive + 0.1;
  const blast = crater(floor, boom);
  root.add(floor.group, winner, dragon, field.object);
  const breath = every(20);
  return {
    object: root,
    length: 9,
    still: 3.0,
    bounds: box(-8, -3.5, -8, 8, 6, 8),
    update(t, dt) {
      winner.visible = t < boom;
      let pos: THREE.Vector3;
      if (t < orbit) {
        const a = (t / orbit) * Math.PI;
        pos = v3(-R * Math.cos(a), 3, -R * Math.sin(a));
      } else {
        pos = v3(R, 3, 0).lerp(v3(0, 1.5, 0), span(t, orbit, orbit + dive));
        if (t > orbit + dive) pos.add(v3(-(t - orbit - dive) * 8, (t - orbit - dive) * 6, 0));
      }
      dragon.position.copy(pos);
      face(dragon, -pos.x, -pos.z);
      const flap = Math.sin(t * 6) * 30;
      pose(dragon, "wing", 0, 0, flap);
      pose(dragon, "wing1", 0, 0, -flap);
      if (t > orbit - 0.3 && t < boom) {
        breath(dt, () => field.emit("dragon_breath", pos.clone().add(v3(0, 0.5, 0)), v3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(2), 0.8));
      }
      blast(t);
      if (crossed(t, dt, boom)) puff(field, "explosion_emitter", v3(0, 1, 0), 3, v3(1, 0.5, 1));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_mythic = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 7, ["red_nether_bricks", "nether_bricks", "nether_bricks"]);
  const winner = await kit.player();
  const wither = (await kit.mob("wither"))!;
  const skull = (await kit.mob("wither_skull"))!;
  const field = await kit.particles(["explosion", "smoke"]);
  const R = 6.5;
  const step = 0.15; // one step every 3 ticks, 3.6° of orbit each
  const boom = 45 * step;
  const blast = crater(floor, boom);
  const shots = [5, 10, 15, 20, 25, 30, 35, 40].map((n) => n * step);
  root.add(floor.group, winner, wither, skull, field.object);
  const at = (t: number) => {
    const n = Math.min(45, Math.max(1, Math.floor(t / step)));
    const a = (n * 2 * Math.PI) / 100;
    return v3(-R * Math.cos(a), 0.5, -R * Math.sin(a));
  };
  return {
    object: root,
    length: 8.5,
    still: 3.85,
    bounds: box(-7, -3.5, -7, 7, 5, 7),
    update(t, dt) {
      winner.visible = t < boom;
      const pos = at(t);
      wither.position.copy(pos);
      face(wither, -pos.x, -pos.z);
      skull.visible = false;
      for (const s of shots) {
        const from = at(s).add(v3(0, 3, 0));
        const to = v3(0, 1.2, 0);
        const flight = from.distanceTo(to) / 20;
        const k = (t - s) / flight;
        if (k >= 0 && k < 1) {
          skull.visible = true;
          skull.position.copy(from).lerp(to, k);
        }
        if (crossed(t, dt, s + flight)) puff(field, "explosion", to, 2, v3(0.4, 0.3, 0.4));
      }
      blast(t);
      if (crossed(t, dt, boom)) puff(field, "explosion", v3(0, 0.5, 0), 14, v3(3, 1, 3));
      field.update(dt);
    },
  };
};

EFFECTS.wineffect_celestial = async (kit) => {
  const root = new THREE.Group();
  const floor = await podium(kit, 7, ["quartz_bricks", "smooth_quartz", "smooth_quartz"]);
  const winner = await kit.player();
  const giant = (await kit.mob("zombie"))!;
  giant.scale.setScalar(6);
  const field = await kit.particles(["explosion", "cloud"]);
  const spawn = 0.9;
  const land = spawn + Math.sqrt((2 * 20) / 32);
  const blast = crater(floor, land);
  root.add(floor.group, winner, giant, field.object);
  return {
    object: root,
    length: 5.5,
    still: land + 0.2,
    bounds: box(-7, -3.5, -7, 7, 12.5, 7),
    update(t, dt) {
      winner.visible = t < land;
      giant.visible = t >= spawn;
      const k = Math.max(0, t - spawn);
      // A giant zombie drops 20 blocks onto the winner, then settles into the crater.
      giant.position.set(0.5, t < land ? 20 - 16 * k * k : -2.5 * span(t, land, land + 0.35), 0.5);
      blast(t);
      if (crossed(t, dt, land)) {
        puff(field, "explosion", v3(0, 0.5, 0), 14, v3(3, 1, 3));
        puff(field, "cloud", v3(0, 0.5, 0), 40, v3(3, 0.3, 3), 0.1);
      }
      field.update(dt);
    },
  };
};
