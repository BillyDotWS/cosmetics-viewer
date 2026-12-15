import * as THREE from "three";
import { firstFrame, loadImage, pixelTexture } from "../assets";
import type { ParticleField } from "../particles";
import type { Room } from "../room";
import { DEG, TICK, box, crossed, gameView, loadRoom, seeded, tint, v3, type Builder } from "./lib";

// ---------------------------------------------------------------------------------------------
// The rank rooms (LegacyEngine rankrooms/: WinEffectRankUltra = Elite, Hero = Divine, Legend =
// Mythic, Titan = Celestial). Each pastes WinRank<RANK>, a floating island with the winner on a
// pedestal, and ends the same way: every block within 5 of the winner becomes a falling block
// thrown outward (UtilAction.velocity(traj away, 0.75, ySet 0.8)), and the NPC is killed
// (setHealth(0): the client's death animation). The machinery below is shared by divine.ts,
// mythic.ts and celestial.ts, which import it from here.
// ---------------------------------------------------------------------------------------------

type Quad = (string | number)[];
interface Baked {
  q: Quad[];
  full: boolean;
  layer: "solid" | "cutout" | "translucent";
}
let bakedP: Promise<Record<string, Baked>> | null = null;
const baked = () => (bakedP ??= fetch("/mc/blockmodels.json").then((r) => r.json()));

const matCache = new Map<string, Promise<THREE.Material>>();
function blockMaterial(tex: string, layer: Baked["layer"]): Promise<THREE.Material> {
  const key = `${tex}|${layer}`;
  let hit = matCache.get(key);
  if (!hit) {
    hit = loadImage(`/mc/java/${tex}.png`)
      .then((img) => pixelTexture(firstFrame(img)))
      .catch(() => null)
      .then((map) => {
        const opts: THREE.MeshLambertMaterialParameters = { map: map ?? undefined, vertexColors: true };
        if (!map) opts.color = "#8a8a8a";
        if (layer === "translucent") Object.assign(opts, { transparent: true, depthWrite: false });
        else if (layer === "cutout") opts.alphaTest = 0.5;
        return new THREE.MeshLambertMaterial(opts);
      });
    matCache.set(key, hit);
  }
  return hit;
}

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material; translucent: boolean };
const partCache = new Map<string, Promise<Part[]>>();
/** One block state drawn with its game model, every face (nothing to cull against), origin at its bottom centre. */
function blockParts(state: string): Promise<Part[]> {
  let hit = partCache.get(state);
  if (!hit) {
    hit = baked().then(async (models) => {
      const model = models[state];
      if (!model) return [];
      const groups = new Map<string, { pos: number[]; uv: number[]; col: number[] }>();
      for (const q of model.q) {
        const key = q[0] as string;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { pos: [], uv: [], col: [] }));
        const tintc = q[22] as number;
        const r = tintc ? ((tintc >> 16) & 255) / 255 : 1;
        const gg = tintc ? ((tintc >> 8) & 255) / 255 : 1;
        const b = tintc ? (tintc & 255) / 255 : 1;
        for (const c of [0, 3, 2, 0, 2, 1]) {
          g.pos.push((q[1 + c * 3] as number) / 16 - 0.5, (q[2 + c * 3] as number) / 16, (q[3 + c * 3] as number) / 16 - 0.5);
          g.uv.push((q[13 + c * 2] as number) / 16, 1 - (q[14 + c * 2] as number) / 16);
          g.col.push(r, gg, b);
        }
      }
      return Promise.all(
        [...groups].map(async ([tex, g]) => {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
          geo.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
          geo.setAttribute("color", new THREE.Float32BufferAttribute(g.col, 3));
          geo.computeVertexNormals();
          return { geo, mat: await blockMaterial(tex, model.layer), translucent: model.layer === "translucent" };
        }),
      );
    });
    partCache.set(state, hit);
  }
  return hit;
}

export async function blockObject(state: string): Promise<THREE.Group> {
  const g = new THREE.Group();
  for (const p of await blockParts(state)) {
    const mesh = new THREE.Mesh(p.geo, p.mat);
    if (p.translucent) mesh.renderOrder = 1;
    g.add(mesh);
  }
  return g;
}

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** Drops the faces of the given cells from the room's merged meshes (they are drawn on their own instead). */
function carve(room: Room, cells: Set<string>) {
  const a = v3();
  const n = v3();
  room.object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    const p = g.attributes.position;
    const nor = g.attributes.normal;
    const keep: number[] = [];
    for (let i = 0; i < p.count; i += 3) {
      a.set(0, 0, 0);
      for (let j = 0; j < 3; j++) a.add(v3().fromBufferAttribute(p, i + j));
      a.divideScalar(3);
      n.fromBufferAttribute(nor, i);
      a.addScaledVector(n, -0.01);
      if (!cells.has(key(Math.round(a.x), Math.floor(a.y), Math.round(a.z)))) keep.push(i);
    }
    if (keep.length * 3 === p.count) return;
    const out = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) {
      const size = attr.itemSize;
      const arr = new Float32Array(keep.length * 3 * size);
      keep.forEach((i, k) => {
        for (let j = 0; j < 3 * size; j++) arr[k * 3 * size + j] = (attr.array as Float32Array)[i * size + j];
      });
      out.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    mesh.geometry = out;
  });
}

/** How far an axis-aligned box (half width `hw`, height `h`, feet at `p`) can move `d` along `axis` before a solid cell. */
function clampMove(p: THREE.Vector3, d: number, axis: 0 | 1 | 2, hw: number, h: number, solid: (x: number, y: number, z: number) => boolean) {
  if (d === 0) return 0;
  const lo = [p.x - hw, p.y, p.z - hw];
  const hi = [p.x + hw, p.y + h, p.z + hw];
  const off = (ax: number) => (ax === 1 ? 0 : 0.5);
  const others = ([0, 1, 2] as const).filter((ax) => ax !== axis);
  const ranges = others.map((ax) => [Math.floor(lo[ax] + off(ax) + 1e-7), Math.floor(hi[ax] + off(ax) - 1e-7)]);
  const hits = (c: number) => {
    for (let i = ranges[0][0]; i <= ranges[0][1]; i++) {
      for (let j = ranges[1][0]; j <= ranges[1][1]; j++) {
        const cell = [0, 0, 0];
        cell[axis] = c;
        cell[others[0]] = i;
        cell[others[1]] = j;
        if (solid(cell[0], cell[1], cell[2])) return true;
      }
    }
    return false;
  };
  const o = off(axis);
  if (d > 0) {
    const f = hi[axis];
    for (let c = Math.ceil(f + o - 1e-7); c - o < f + d; c++) if (hits(c)) return c - o - f;
  } else {
    const f = lo[axis];
    for (let c = Math.floor(f + o - 1 + 1e-7); c - o + 1 > f + d; c--) if (hits(c)) return c - o + 1 - f;
  }
  return d;
}

export interface BodySpec {
  /** Tick it appears (and starts to fall), at `at`. */
  from: number;
  at: THREE.Vector3;
  hw: number;
  h: number;
  /** false: hangs where it is (an NPC without gravity, a flying mob). */
  gravity?: boolean;
}
export interface Body {
  /** Tick it first came to rest after falling, or -1. */
  landed: number;
  at(tick: number): THREE.Vector3;
}

interface Thrown {
  obj: THREE.Object3D;
  home: THREE.Vector3;
  track: THREE.Vector3[];
  /** Tick it was placed as a block again, or -1. */
  placed: number;
  /** Tick it vanished (could not be placed, or fell away), or -1. */
  gone: number;
}

export interface Stage {
  room: Room;
  object: THREE.Group;
  /** The tick the blocks were thrown. */
  blast: number;
  bodies: Body[];
  thrown: Array<{ home: THREE.Vector3 }>;
  update(t: number): void;
}

/**
 * A rank room and its finish, simulated tick by tick at build time: mob bodies falling (gravity
 * 0.08, drag 0.98), then at the tick `blast` returns true every block within 5 of (0, `cy`, 0)
 * thrown as falling blocks (0.04 gravity, 0.98 drag, placed again where they land, as the game does).
 */
export async function rankStage(opts: {
  room: string;
  ticks: number;
  /** Divine centres its sphere a block up (`_baseLocation.add(0, 1, 0)`). */
  cy?: number;
  bodies?: BodySpec[];
  blast: (tick: number, bodies: Body[]) => boolean;
}): Promise<Stage> {
  const room = await loadRoom(opts.room);
  const models = await baked();
  const cy = opts.cy ?? 0;
  // UtilBlock.getBlocksInRadius(loc, 5, 5): offsets to block centres within 5, |dy| <= 5.
  const cells: Array<{ x: number; y: number; z: number; state: string }> = [];
  for (let x = -6; x <= 6; x++) {
    for (let z = -6; z <= 6; z++) {
      for (let dy = -6; dy <= 6; dy++) {
        if (Math.abs(dy) > 5 || Math.hypot(x, dy + 0.5, z) > 5) continue;
        const y = cy + dy;
        const state = room.state(x, y, z);
        if (/(^|:)(air|cave_air|void_air)$/.test(state)) continue; // a falling AIR block dies at once
        cells.push({ x, y, z, state });
      }
    }
  }
  const removed = new Set(cells.map((c) => key(c.x, c.y, c.z)));
  carve(room, removed);
  const placedCells = new Set<string>();
  let blasted = false;
  const solid = (x: number, y: number, z: number) => {
    const k = key(x, y, z);
    if (placedCells.has(k)) return true;
    if (blasted && removed.has(k)) return false;
    return room.solid(x, y, z);
  };
  const free = (x: number, y: number, z: number) => {
    const k = key(x, y, z);
    if (placedCells.has(k)) return false;
    if (removed.has(k)) return true;
    return !room.solid(x, y, z) && !/(fence|wall|pane|slab|stairs)/.test(room.state(x, y, z));
  };

  const object = new THREE.Group();
  object.add(room.object);
  const thrown: Thrown[] = await Promise.all(
    cells.map(async (c) => {
      const obj = await blockObject(c.state);
      const home = v3(c.x, c.y, c.z);
      obj.position.copy(home);
      object.add(obj);
      return { obj, home, track: [], placed: -1, gone: -1 };
    }),
  );
  // The crater's walls: faces of the blocks around it were culled against the thrown ones.
  const fill = new THREE.Group();
  fill.visible = false;
  object.add(fill);
  const near = new Set<string>();
  for (const c of cells) {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const x = c.x + dx, y = c.y + dy, z = c.z + dz;
      const k = key(x, y, z);
      if (removed.has(k) || near.has(k)) continue;
      const state = room.state(x, y, z);
      const m = models[state];
      if (!m || !m.q.length || m.layer === "translucent") continue;
      near.add(k);
      const obj = await blockObject(state);
      obj.position.set(x, y + 0.001, z);
      obj.scale.setScalar(0.998);
      fill.add(obj);
    }
  }

  // The simulation.
  const specs = opts.bodies ?? [];
  const bodyTracks = specs.map((s) => ({ pos: s.at.clone(), vy: 0, track: [] as THREE.Vector3[], landed: -1, falling: false }));
  const bodies: Body[] = bodyTracks.map((b, i) => ({
    get landed() {
      return b.landed;
    },
    at(tick: number) {
      if (tick < specs[i].from) return specs[i].at.clone();
      return b.track[Math.min(b.track.length - 1, Math.max(0, tick))]?.clone() ?? specs[i].at.clone();
    },
  }));
  const vel: THREE.Vector3[] = thrown.map(() => v3());
  let blastTick = -1;
  for (let tick = 0; tick <= opts.ticks; tick++) {
    bodyTracks.forEach((b) => (b.track[tick] = b.pos.clone()));
    if (!blasted && opts.blast(tick, bodies)) {
      blasted = true;
      blastTick = tick;
      thrown.forEach((b, i) => {
        // CraftWorld.spawnFallingBlock puts it at the block's x+0.5, y+0.5, z+0.5; it flies away from the NPC's feet.
        const from = b.home.clone().add(v3(0, 0.5, 0));
        const away = from.clone().normalize();
        vel[i].set(away.x, 0.8, away.z).normalize().multiplyScalar(0.75);
        b.track.length = 0;
        for (let k = 0; k < tick; k++) b.track.push(b.home);
        b.track.push(from);
      });
    }
    // Step every body to the next tick.
    bodyTracks.forEach((b, i) => {
      const s = specs[i];
      if (tick < s.from || s.gravity === false) return;
      // EntityLiving: move by motY, then motY = (motY - 0.08) * 0.98.
      const d = clampMove(b.pos, b.vy, 1, s.hw, s.h, solid);
      if (d !== b.vy) {
        if (b.vy < 0 && b.falling && b.landed < 0) b.landed = tick + 1;
        b.vy = 0;
      }
      if (d < 0) b.falling = true;
      b.pos.y += d;
      b.vy = (b.vy - 0.08) * 0.98;
    });
    if (!blasted) continue;
    thrown.forEach((b, i) => {
      if (tick <= blastTick || b.placed >= 0 || b.gone >= 0) return;
      const p = b.track[b.track.length - 1].clone();
      const v = vel[i];
      v.y -= 0.04;
      let onGround = false;
      const dy = clampMove(p, v.y, 1, 0.49, 0.98, solid);
      if (dy !== v.y) {
        onGround = v.y < 0;
        v.y = 0;
      }
      p.y += dy;
      const dx = clampMove(p, v.x, 0, 0.49, 0.98, solid);
      if (dx !== v.x) v.x = 0;
      p.x += dx;
      const dz = clampMove(p, v.z, 2, 0.49, 0.98, solid);
      if (dz !== v.z) v.z = 0;
      p.z += dz;
      v.multiplyScalar(0.98);
      b.track.push(p);
      if (onGround) {
        const cx = Math.floor(p.x + 0.5), cyy = Math.floor(p.y + 1e-4), cz = Math.floor(p.z + 0.5);
        if (free(cx, cyy, cz)) {
          placedCells.add(key(cx, cyy, cz));
          b.track.push(v3(cx, cyy, cz));
          b.placed = b.track.length - 1;
        } else b.gone = b.track.length - 1;
      } else if (p.y < -70) b.gone = b.track.length - 1;
    });
  }

  const tmp = v3();
  return {
    room,
    object,
    blast: blastTick,
    bodies,
    thrown: thrown.map((b) => ({ home: b.home })),
    update(t) {
      const f = t * 20;
      const i = Math.floor(f);
      const k = f - i;
      fill.visible = blastTick >= 0 && i >= blastTick;
      for (const b of thrown) {
        if (blastTick < 0 || i < blastTick) {
          b.obj.visible = true;
          b.obj.position.copy(b.home);
          continue;
        }
        if (b.gone >= 0 && i >= b.gone) {
          b.obj.visible = false;
          continue;
        }
        b.obj.visible = true;
        if (b.placed >= 0 && i >= b.placed) {
          b.obj.position.copy(b.track[b.placed]);
          continue;
        }
        const a = b.track[Math.min(i, b.track.length - 1)];
        const c = b.track[Math.min(i + 1, b.track.length - 1)];
        b.obj.position.copy(tmp.copy(a).lerp(c, k));
      }
    },
  };
}

/** Between two ticks of a track, the way the client interpolates. */
export function lerpTrack(at: (tick: number) => THREE.Vector3, t: number) {
  const f = t * 20;
  const i = Math.floor(f);
  return at(i).lerp(at(i + 1), f - i);
}

/** Calls `fn` for every game tick the clock passed this frame (from 0 after a wrap). */
export function eachTick(t: number, dt: number, fn: (tick: number) => void) {
  const end = Math.floor(t * 20 + 1e-6);
  const start = t - dt < 0 ? 0 : Math.floor((t - dt) * 20 + 1e-6) + 1;
  for (let k = start; k <= end; k++) fn(k);
}

/** The game's particle call, seeded: `count` of `id` within `spread` of `at`, `speed` in blocks per tick. */
export function spray(field: ParticleField, rng: ReturnType<typeof seeded>, id: string, at: THREE.Vector3, count: number, spread: THREE.Vector3, speed = 0, color?: string, life?: number) {
  for (let i = 0; i < count; i++) {
    const p = v3(at.x + rng.range(-1, 1) * spread.x, at.y + rng.range(-1, 1) * spread.y, at.z + rng.range(-1, 1) * spread.z);
    const v = v3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).multiplyScalar(speed * 20);
    field.emit(id, p, v, life ?? rng.range(0.5, 1.1), color);
  }
}

/**
 * A killed NPC (setHealth(0)): the client's death animation, red and toppling 90° onto its side over
 * the first 12 ticks, then gone in a puff at 20 ticks. Returns false once it has vanished.
 */
export function dying(model: THREE.Object3D, t: number, t0: number, yaw: number) {
  model.rotation.order = "YXZ";
  if (t < t0) {
    model.visible = true;
    model.rotation.set(0, yaw, 0);
    tint(model, null);
    return true;
  }
  const k = (t - t0) * 20;
  model.visible = k < 20;
  model.rotation.set(0, yaw, Math.min(1, Math.sqrt((Math.max(0, k - 1) / 20) * 1.6)) * 90 * DEG);
  tint(model, "#6a0000");
  return model.visible;
}

/** The puff a dead mob leaves (20 "explode" particles over its box). */
export function deathPuff(field: ParticleField, at: THREE.Vector3, seed: number) {
  spray(field, seeded(seed), "poof", at.clone().add(v3(0, 0.9, 0)), 20, v3(0.3, 0.9, 0.3), 0.02, undefined, 0.6);
}

/** Particles where the blocks were: the blast's block dust. */
export function blastDust(field: ParticleField, stage: Stage, seed: number) {
  const rng = seeded(seed);
  for (const b of stage.thrown) {
    spray(field, rng, "poof", b.home.clone().add(v3(0, 0.5, 0)), 1, v3(0.4, 0.4, 0.4), 0.05);
    spray(field, rng, "smoke", b.home.clone().add(v3(0, 0.5, 0)), 1, v3(0.4, 0.4, 0.4), 0.03);
  }
}

// ---------------------------------------------------------------------------------------------
// Elite (WinEffectRankUltra): the NPC faces the viewers (yaw 0). On the 6th FASTEST update (every
// 3 ticks, so tick 18) a creeper appears 10 above and 2 north of the base, targeting the NPC. It
// drops onto the slab behind the winner, swells for the vanilla 30-tick fuse once the NPC is within
// 3, explodes, and the pedestal is thrown apart.
// ---------------------------------------------------------------------------------------------

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const SPAWN = 18;
  let swell = -1;
  const stage = await rankStage({
    room: "win_rank_elite",
    ticks: 200,
    bodies: [
      { from: SPAWN, at: v3(0, 10, -2), hw: 0.3, h: 1.7 },
      { from: 0, at: v3(), hw: 0.25, h: 1.975 }, // the NPC has gravity
    ],
    blast(tick, bodies) {
      if (tick < SPAWN) return false;
      // PathfinderGoalSwell starts (goals are polled every 3 ticks) once the target is within 3.
      if (swell < 0 && (tick - SPAWN) % 3 === 0 && bodies[0].at(tick).lengthSq() < 9) swell = tick;
      return swell >= 0 && tick - swell >= 30;
    },
  });
  const winner = await kit.player();
  const creeper = (await kit.mob("creeper"))!;
  const field = await kit.particles(["explosion_emitter", "explosion", "poof", "smoke"]);
  root.add(stage.object, winner, creeper, field.object);

  const boom = stage.blast * TICK;
  const length = boom + 2.7;
  return {
    object: root,
    length,
    still: boom + 0.6,
    view: gameView(),
    bounds: box(-13, -12, -13, 13, 12, 13),
    update(t, dt) {
      stage.update(t);
      winner.position.copy(lerpTrack(stage.bodies[1].at, t));
      dying(winner, t, boom, 0);
      if (crossed(t, dt, boom + 1)) deathPuff(field, winner.position, 5);

      const f = t * 20;
      creeper.visible = f >= SPAWN && t < boom;
      creeper.position.copy(lerpTrack(stage.bodies[0].at, t));
      // RenderCreeper: the fuse swells it and flashes it white.
      const fuse = swell < 0 ? 0 : Math.min(1, Math.max(0, (f - swell) / 28));
      const wob = 1 + Math.sin(fuse * 100) * fuse * 0.01;
      const f4 = fuse ** 4;
      creeper.scale.set((1 + f4 * 0.4) * wob, (1 + f4 * 0.1) / wob, (1 + f4 * 0.4) * wob);
      tint(creeper, fuse > 0 && Math.floor(fuse * 10) % 2 !== 0 ? "#909090" : null);

      if (crossed(t, dt, boom)) {
        const at = creeper.position.clone();
        field.emit("explosion_emitter", at.clone().add(v3(0, 0.5, 0)), v3(), 0.4);
        spray(field, seeded(3), "explosion", at.clone().add(v3(0, 0.5, 0)), 10, v3(2.5, 1.5, 2.5), 0, undefined, 0.4);
        blastDust(field, stage, 4);
      }
      field.update(dt);
    },
  };
};

export default build;
