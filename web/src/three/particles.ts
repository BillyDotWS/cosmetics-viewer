import * as THREE from "three";
import { loadImage, pixelTexture } from "./assets";

// Minecraft particle id -> sprite and default tint.
const SPRITES: Record<string, { tex: string; tint?: string; size?: number }> = {
  flame: { tex: "flame" },
  soul_fire_flame: { tex: "soul_fire_flame" },
  small_flame: { tex: "flame", size: 0.6 },
  lava: { tex: "lava" },
  heart: { tex: "heart" },
  note: { tex: "note", tint: "#55ff55" },
  enchant: { tex: "sga_k", tint: "#e9e9ff" },
  dust: { tex: "generic_1", tint: "#ff3333", size: 0.7 },
  redstone: { tex: "generic_1", tint: "#ff3333", size: 0.7 },
  smoke: { tex: "generic_5", tint: "#6b6b6b" },
  large_smoke: { tex: "generic_7", tint: "#4a4a4a", size: 1.4 },
  campfire_cosy_smoke: { tex: "big_smoke_4", tint: "#cfcfcf", size: 1.6 },
  cloud: { tex: "generic_6", tint: "#ffffff", size: 1.3 },
  poof: { tex: "generic_5", tint: "#ffffff" },
  splash: { tex: "splash_1", tint: "#3f76e4" },
  fishing: { tex: "splash_2", tint: "#3f76e4" },
  dripping_water: { tex: "drip_hang", tint: "#3f76e4" },
  falling_water: { tex: "drip_fall", tint: "#3f76e4" },
  dripping_lava: { tex: "drip_hang", tint: "#ff7a1a" },
  crit: { tex: "critical_hit" },
  enchanted_hit: { tex: "enchanted_hit" },
  firework: { tex: "spark_3", tint: "#ffffff" },
  // Win-effect firework bursts, drawn bigger so they read across a whole room.
  spark: { tex: "spark_3", tint: "#ffffff", size: 1.7 },
  happy_villager: { tex: "glint", tint: "#4cd34c" },
  angry_villager: { tex: "angry" },
  witch: { tex: "spell_4", tint: "#a24ed1" },
  effect: { tex: "effect_3", tint: "#ffffff" },
  instant_effect: { tex: "spell_2", tint: "#ffffff" },
  entity_effect: { tex: "effect_4", tint: "#7fd1ff" },
  portal: { tex: "generic_2", tint: "#b35cff" },
  reverse_portal: { tex: "generic_2", tint: "#b35cff" },
  end_rod: { tex: "glitter_3", tint: "#ffffff" },
  totem_of_undying: { tex: "glitter_5", tint: "#d8f05a" },
  explosion: { tex: "explosion_4", size: 2.6 },
  explosion_emitter: { tex: "explosion_8", size: 3.4 },
  snowflake: { tex: "generic_3", tint: "#ffffff" },
  item_snowball: { tex: "generic_2", tint: "#f3fbff" },
  dragon_breath: { tex: "generic_3", tint: "#d14fd8" },
  bubble: { tex: "bubble" },
  glow: { tex: "glow" },
  wax_on: { tex: "glow", tint: "#ffb340" },
  cherry_leaves: { tex: "cherry_3" },
  sculk_soul: { tex: "sculk_soul_3" },
  soul: { tex: "soul_3" },
  sonic_boom: { tex: "sonic_boom_5", size: 2 },
  sweep_attack: { tex: "sweep_3", size: 2 },
  damage_indicator: { tex: "damage" },
  block: { tex: "generic_2", tint: "#9a6b45" },
  item: { tex: "generic_2", tint: "#c9c9c9" },
  falling_dust: { tex: "generic_1", tint: "#c8b58a" },
  mycelium: { tex: "generic_1", tint: "#8e7c8f" },
  composter: { tex: "glint", tint: "#6bb04a" },
  electric_spark: { tex: "glitter_2", tint: "#fffbe6" },
  scrape: { tex: "glow", tint: "#7fe0d0" },
  wax_off: { tex: "glow", tint: "#fffbe6" },
  dust_color_transition: { tex: "generic_1", tint: "#ff3333", size: 0.7 },
};

export type Shape = "aura" | "wings" | "halo" | "helix" | "cloud" | "trail" | "burst" | "fountain" | "rain";

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  color: THREE.Color;
}

const MAX = 900;

class Stream {
  readonly points: THREE.Points;
  private parts: Particle[] = [];
  private positions = new Float32Array(MAX * 3);
  private colors = new Float32Array(MAX * 3);
  private baseColor: THREE.Color;
  private gravity: number;

  constructor(tex: THREE.Texture, baseColor: THREE.Color, size: number, gravity: number) {
    this.baseColor = baseColor;
    this.gravity = gravity;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      map: tex,
      size: 0.26 * size,
      vertexColors: true,
      transparent: true,
      alphaTest: 0.2,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  spawn(pos: THREE.Vector3, vel: THREE.Vector3, life: number, color?: THREE.Color) {
    if (this.parts.length >= MAX) this.parts.shift();
    this.parts.push({ pos: pos.clone(), vel: vel.clone(), age: 0, life, color: color ?? this.baseColor });
  }

  update(dt: number) {
    this.parts = this.parts.filter((p) => (p.age += dt) < p.life);
    this.parts.forEach((p, i) => {
      p.vel.y -= this.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      this.positions.set([p.pos.x, p.pos.y, p.pos.z], i * 3);
      const fade = Math.min(1, (p.life - p.age) * 3);
      this.colors.set([p.color.r * fade, p.color.g * fade, p.color.b * fade], i * 3);
    });
    const geo = this.points.geometry;
    geo.setDrawRange(0, this.parts.length);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }
}

export interface Effect {
  object: THREE.Object3D;
  update(t: number, dt: number): void;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// Wing outline in the shape Mineplex draws its particle wings with, x/y in blocks.
const WING = [
  [0.15, 0.1], [0.3, 0.25], [0.45, 0.4], [0.6, 0.55], [0.75, 0.62], [0.88, 0.6], [0.95, 0.48],
  [0.9, 0.3], [0.8, 0.12], [0.7, -0.05], [0.55, -0.15], [0.4, -0.2], [0.25, -0.12],
  [0.45, 0.2], [0.6, 0.3], [0.72, 0.35], [0.6, 0.1], [0.45, 0.02],
];

// The outline above, filled in between neighbouring points so the wing reads as a shape.
const WING_DOTS: Array<[number, number]> = (() => {
  const out: Array<[number, number]> = [];
  const join = (a: number[], b: number[]) => {
    for (let k = 0; k < 4; k++) out.push([a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4]);
  };
  for (let i = 0; i < 12; i++) join(WING[i], WING[i + 1]);
  for (let i = 13; i < WING.length - 1; i++) join(WING[i], WING[i + 1]);
  for (let i = 1; i < 12; i += 2) join(WING[i], WING[13 + (i % 5)]);
  return out;
})();

/**
 * A looping particle effect. `anchor` is the point the shape is centred on (the mannequin's
 * chest for auras, its feet for leaps).
 */
export async function particleEffect(ids: string[], shape: Shape, dust: string[] = []): Promise<Effect> {
  const group = new THREE.Group();
  const kinds = ids.length ? ids : ["dust"];
  const streams = await Promise.all(
    kinds.slice(0, 4).map(async (id, i) => {
      const sprite = SPRITES[id] ?? SPRITES.dust;
      const tex = pixelTexture(await loadImage(`/mc/java/particle/${sprite.tex}.png`));
      const tint = (id === "dust" || id === "redstone" || id === "dust_color_transition") && dust[i % Math.max(1, dust.length)] ? dust[i % dust.length] : sprite.tint;
      const falls = ["dripping_water", "falling_water", "dripping_lava", "lava", "splash", "block", "item"].includes(id);
      const scale = (sprite.size ?? 1) * (shape === "wings" ? 1.5 : 1);
      const stream = new Stream(tex, new THREE.Color(tint ?? "#ffffff"), scale, falls ? 6 : 0);
      group.add(stream.points);
      return stream;
    }),
  );

  const v = new THREE.Vector3();
  const p = new THREE.Vector3();
  let acc = 0;
  let cycle = 0;

  const emit = (t: number) => {
    streams.forEach((s, i) => {
      const rate = streams.length > 1 ? 1 / streams.length : 1;
      if (shape !== "wings" && Math.random() > rate * 1.4) return;
      switch (shape) {
        case "wings": {
          const flap = Math.sin(t * 2.4) * 0.12;
          for (const [wx, wy] of WING_DOTS) {
            if (Math.random() > rate * 0.5) continue;
            for (const side of [-1, 1]) {
              p.set(side * wx * (1 + flap), 1.25 + wy, -0.32 - wx * 0.18 * (1 + flap));
              const tint = dust.length > 1 ? new THREE.Color(dust[(i + (wy > 0.3 ? 1 : 0)) % dust.length]) : undefined;
              s.spawn(p, v.set(0, 0, 0), 0.3, tint);
            }
          }
          break;
        }
        case "halo": {
          const a = t * 4 + i;
          for (let k = 0; k < 3; k++) {
            const ang = a + (k * Math.PI * 2) / 3;
            s.spawn(p.set(Math.cos(ang) * 0.35, 2.15, Math.sin(ang) * 0.35), v.set(0, 0, 0), 0.6);
          }
          break;
        }
        case "helix": {
          const h = (t * 0.9) % 2;
          for (const off of [0, Math.PI]) {
            const ang = t * 5 + off;
            s.spawn(p.set(Math.cos(ang) * 0.6, h, Math.sin(ang) * 0.6), v.set(0, 0.1, 0), 0.9);
          }
          break;
        }
        case "cloud": {
          s.spawn(p.set(rand(-0.5, 0.5), 2.6 + rand(-0.08, 0.08), rand(-0.5, 0.5)), v.set(0, i === 0 ? 0 : -1.2, 0), i === 0 ? 0.5 : 0.7);
          break;
        }
        case "rain": {
          s.spawn(p.set(rand(-1.2, 1.2), 3, rand(-1.2, 1.2)), v.set(0, -3, 0), 1);
          break;
        }
        case "trail": {
          const x = ((t * 1.6) % 3) - 1.5;
          s.spawn(p.set(x, 1.2 + Math.sin(x * 1.5) * 0.3, 0), v.set(rand(-0.1, 0.1), rand(-0.1, 0.1), rand(-0.1, 0.1)), 0.7);
          break;
        }
        case "fountain": {
          s.spawn(p.set(0, 0.05, 0), v.set(rand(-0.9, 0.9), rand(2.5, 4), rand(-0.9, 0.9)), 1.2);
          break;
        }
        case "burst": {
          const phase = t % 2.2;
          if (phase < 0.08 && cycle !== Math.floor(t / 2.2)) {
            cycle = Math.floor(t / 2.2);
            for (let k = 0; k < 40; k++) {
              v.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize().multiplyScalar(rand(1, 2.6));
              s.spawn(p.set(0, 0.9, 0), v, rand(0.6, 1.2));
            }
          }
          break;
        }
        default: {
          const ang = rand(0, Math.PI * 2);
          const r = rand(0.35, 0.75);
          s.spawn(p.set(Math.cos(ang) * r, rand(0.1, 2), Math.sin(ang) * r), v.set(0, rand(0.1, 0.5), 0), rand(0.6, 1.4));
        }
      }
    });
  };

  return {
    object: group,
    update(t, dt) {
      acc += dt;
      while (acc > 1 / 30) {
        acc -= 1 / 30;
        emit(t);
      }
      streams.forEach((s) => s.update(dt));
    },
  };
}

/**
 * Pixel-art particle cosmetics (picture wings, capes, tails): Mineplex draws a grid of coloured
 * dust. Each cell becomes a small square behind the player; wings are mirrored and flap.
 */
export function pixelArtEffect(grid: Array<Array<string | null>>, shape: string): Effect {
  const rows = grid.length;
  const cols = Math.max(...grid.map((r) => r.length));
  const cell = 0.07;
  const cells: Array<{ x: number; y: number; color: string }> = [];
  grid.forEach((row, y) => row.forEach((color, x) => color && cells.push({ x, y, color })));

  const wings = shape.includes("wing");
  const geo = new THREE.PlaneGeometry(cell * 0.92, cell * 0.92);
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const color = new THREE.Color();

  // Wings get two mirrored halves hinged at the spine; capes and tails one centred sheet.
  const halves = (wings ? [1, -1] : [1]).map((mirror) => {
    const half = new THREE.Group();
    const im = new THREE.InstancedMesh(geo, mat, cells.length);
    cells.forEach((c, i) => {
      const x = wings ? (c.x + 0.5) * cell * mirror : (c.x - cols / 2 + 0.5) * cell;
      m.makeTranslation(x, -(c.y + 0.5) * cell, 0);
      im.setMatrixAt(i, m);
      im.setColorAt(i, color.set(c.color));
    });
    half.add(im);
    group.add(half);
    return half;
  });

  const top = shape.includes("tail") ? 0.95 : 1.75;
  halves.forEach((h, side) => {
    h.position.set(wings ? (side === 0 ? 0.1 : -0.1) : 0, top + (wings ? rows * cell * 0.35 : 0), -0.24);
  });

  return {
    object: group,
    update(t) {
      if (wings) {
        const flap = 0.35 + Math.sin(t * 2.2) * 0.25;
        halves[0].rotation.y = -flap;
        halves[1].rotation.y = flap;
      } else {
        group.rotation.x = 0.12 + Math.sin(t * 1.8) * 0.04;
      }
    },
  };
}

const FALLING = new Set(["dripping_water", "falling_water", "dripping_lava", "lava", "splash", "block", "item", "item_snowball"]);

/** Free-standing particles a scripted scene emits wherever it likes (win effects). */
export interface ParticleField {
  object: THREE.Object3D;
  /** One particle of `id` (a Minecraft particle id, loaded up front) at `pos`. */
  emit(id: string, pos: THREE.Vector3, vel?: THREE.Vector3, life?: number, color?: string): void;
  update(dt: number): void;
}

export async function particleField(ids: string[]): Promise<ParticleField> {
  const group = new THREE.Group();
  const streams = new Map<string, Stream>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const sprite = SPRITES[id] ?? SPRITES.dust;
      const tex = pixelTexture(await loadImage(`/mc/java/particle/${sprite.tex}.png`));
      const stream = new Stream(tex, new THREE.Color(sprite.tint ?? "#ffffff"), sprite.size ?? 1, FALLING.has(id) ? 6 : 0);
      streams.set(id, stream);
      group.add(stream.points);
    }),
  );
  const zero = new THREE.Vector3();
  const colors = new Map<string, THREE.Color>();
  return {
    object: group,
    emit(id, pos, vel = zero, life = 0.8, color) {
      const stream = streams.get(id);
      if (!stream) return;
      let c: THREE.Color | undefined;
      if (color) {
        c = colors.get(color);
        if (!c) colors.set(color, (c = new THREE.Color(color)));
      }
      stream.spawn(pos, vel, life, c);
    },
    update(dt) {
      streams.forEach((s) => s.update(dt));
    },
  };
}
