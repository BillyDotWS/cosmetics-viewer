import * as THREE from "three";
import { firstFrame, loadImage, pixelTexture } from "../assets";
import { Fireworks, box, loadRoom, seeded, swing, v3, type Builder, type View } from "./lib";

// LegacyEngine's WinEffectLogo, on LogoEffect. The viewers stand on the green gold-plate marker,
// facing south at the logo (glass and terracotta in front of a grey wool wall, between the two
// yellow iron-plate corners).
// - buildWinnerRoom: every wool, stained clay and stained glass block between the corners that is
//   not wool is set to stone, so the logo starts as a stone silhouette and the winner is absent.
// - Tick 60: the logo is restored, an explosion goes off (HUGE_EXPLOSION at base + (3, 8, 0),
//   spread 4, 4, 0, ×10), the winner appears on the base facing the viewers (an NPC with gravity),
//   and 14 stone falling blocks shoot out of the logo's front face at the viewers (velocity 1 a tick
//   north, from x in the corners' range, y in start + 2 .. end), landing as stone where they come down.
// - From tick 70, every 3 ticks: one column (east to west, x 6 down to -7, wrapping) of the logo's
//   non-wool blocks turns white (data 0) for 240 ms. Every third run (9 ticks) an orange ball firework
//   with a black fade bursts at a random spot within 10, 3, 10 of base + (0, 13, 0), and the winner
//   swings an arm and jumps (0.42) when on the ground, so every other time.
// The loop starts at tick 40 (a second of stone) and ends after two sweeps.

const T0 = 40; // game tick the loop starts at
const REVEAL = 60;
const WIPE = 70;
const WIPE_EVERY = 3;
const WHITE_TICKS = 5; // 240 ms, expired on the 5th tick
const T_END = WIPE + WIPE_EVERY * 28 + 6;
const LOGO = /^minecraft:[a-z_]+_(stained_glass|terracotta)$/;

const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;

const textures = new Map<string, Promise<THREE.Texture>>();
const texture = (path: string) => {
  let hit = textures.get(path);
  if (!hit) textures.set(path, (hit = loadImage(`/mc/java/${path}.png`).then((img) => pixelTexture(firstFrame(img)))));
  return hit;
};

/**
 * Pulls the faces of the given blocks out of the room's merged meshes, grouped by a key per block,
 * each with the material it was drawn with. A face belongs to the block just behind it.
 */
function carve(room: THREE.Object3D, keyOf: (x: number, y: number, z: number) => string | undefined) {
  const out = new Map<string, Array<{ geo: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; renderOrder: number }>>();
  const meshes: THREE.Mesh[] = [];
  room.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const a = v3();
  const b = v3();
  const d = v3();
  const c = v3();
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const attrs = ["position", "uv", "color", "normal"].filter((n) => geo.getAttribute(n));
    const blank = () => Object.fromEntries(attrs.map((n) => [n, [] as number[]])) as Record<string, number[]>;
    const keep = blank();
    const moved = new Map<string, Record<string, number[]>>();
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      d.fromBufferAttribute(pos, t + 2);
      c.copy(a).add(b).add(d).multiplyScalar(1 / 3);
      const n = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
      c.addScaledVector(n, -0.01);
      const key = keyOf(Math.round(c.x), Math.floor(c.y), Math.round(c.z));
      let dest = keep;
      if (key !== undefined) {
        dest = moved.get(key) ?? blank();
        moved.set(key, dest);
      }
      for (const name of attrs) {
        const attr = geo.getAttribute(name);
        for (let j = 0; j < 3; j++) for (let k = 0; k < attr.itemSize; k++) dest[name].push(attr.array[(t + j) * attr.itemSize + k]);
      }
    }
    if (!moved.size) continue;
    const make = (data: Record<string, number[]>) => {
      const g = new THREE.BufferGeometry();
      for (const name of attrs) g.setAttribute(name, new THREE.Float32BufferAttribute(data[name], geo.getAttribute(name).itemSize));
      return g;
    };
    mesh.geometry = make(keep);
    geo.dispose();
    moved.forEach((data, key) => {
      const list = out.get(key) ?? [];
      list.push({ geo: make(data), material: mesh.material, renderOrder: mesh.renderOrder });
      out.set(key, list);
    });
  }
  return out;
}

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("logo_effect");
  const winner = await kit.player();
  const field = await kit.particles(["explosion_emitter", "spark", "flash"]);
  const fireworks = new Fireworks(field);
  root.add(room.object, winner, field.object);

  // The corners, sorted east first as buildWinnerRoom does: start (east) and end (west).
  const corners = room.markers("yellow", "iron").sort((p, q) => q.x - p.x);
  const start = corners[0] ?? v3(6, 3, 9);
  const end = corners[1] ?? v3(-7, 18, 13);
  const [x0, x1] = [Math.min(start.x, end.x), Math.max(start.x, end.x)];
  const [y0, y1] = [Math.min(start.y, end.y), Math.max(start.y, end.y)];
  const [z0, z1] = [Math.min(start.z, end.z), Math.max(start.z, end.z)];
  const logoKind = (x: number, y: number, z: number) => {
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) return undefined;
    const s = room.state(x, y, z).split("[")[0];
    return LOGO.test(s) ? (s.endsWith("glass") ? "glass" : "clay") : undefined;
  };

  // Each logo column in three looks: as built (stone), as pasted, and wiped white.
  const lambert = async (path: string, glass: boolean) => {
    const m = new THREE.MeshLambertMaterial({ map: await texture(path), vertexColors: true });
    if (glass) Object.assign(m, { transparent: true, depthWrite: false });
    return m;
  };
  const [stoneMat, whiteGlass, whiteClay] = await Promise.all([
    lambert("block/stone", false),
    lambert("block/white_stained_glass", true),
    lambert("block/white_terracotta", false),
  ]);
  const carved = carve(room.object, (x, y, z) => {
    const kind = logoKind(x, y, z);
    return kind && `${x}|${kind}`;
  });
  const columns = new Map<number, { stone: THREE.Group; real: THREE.Group; white: THREE.Group }>();
  carved.forEach((parts, key) => {
    const [xs, kind] = key.split("|");
    const x = Number(xs);
    let col = columns.get(x);
    if (!col) {
      col = { stone: new THREE.Group(), real: new THREE.Group(), white: new THREE.Group() };
      columns.set(x, col);
      root.add(col.stone, col.real, col.white);
    }
    for (const p of parts) {
      const real = new THREE.Mesh(p.geo, p.material);
      real.renderOrder = p.renderOrder;
      const white = new THREE.Mesh(p.geo, kind === "glass" ? whiteGlass : whiteClay);
      white.renderOrder = kind === "glass" ? 1 : 0;
      col.real.add(real);
      col.white.add(white);
      col.stone.add(new THREE.Mesh(p.geo, stoneMat));
    }
  });

  // The viewers: the green marker's block corner, facing south (yaw 0), eye height 1.62.
  const spot = room.markers("green", "gold")[0] ?? v3(0, 5, -16);
  const eye = spot.clone().add(v3(-0.5, 1.62, -0.5));
  const view: View = { from: eye, at: eye.clone().add(v3(0, 0, 10)), fov: 70 };

  // The barriers teleport() builds round the viewers, which the debris can land on.
  const barrier = new Set<string>();
  {
    const bx = Math.round(eye.x - 0.5 + 0.5);
    const by = spot.y;
    const bz = Math.round(eye.z - 0.5 + 0.5);
    const cells: Array<[number, number, number]> = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push([dx, -1, dz], [dx, 3, dz]);
    for (let s = -1; s <= 1; s++) cells.push([2, 1, s], [-2, 1, s], [s, 1, 2], [s, 1, -2]);
    for (const [dx, dy, dz] of cells) if (room.state(bx + dx, by + dy, bz + dz) === "minecraft:air") barrier.add(cellKey(bx + dx, by + dy, bz + dz));
  }
  const placed = new Set<string>();
  const solid = (x: number, y: number, z: number) => room.solid(x, y, z) || barrier.has(cellKey(x, y, z)) || placed.has(cellKey(x, y, z));

  // The 14 falling blocks, run tick by tick as Minecraft moves them (0.98 box, y then x then z).
  const rng = seeded(5);
  const rInt = (lo: number, hi: number) => lo + Math.floor(rng.next() * (1 + hi - lo));
  const HALF = 0.49;
  const H = 0.98;
  const moveAxis = (p: THREE.Vector3, axis: "x" | "y" | "z", dist: number) => {
    if (dist === 0) return 0;
    const lo = { x: p.x - HALF, y: p.y, z: p.z - HALF };
    const hi = { x: p.x + HALF, y: p.y + H, z: p.z + HALF };
    const range = (l: number, h: number, y = false) => (y ? [Math.floor(l), Math.floor(h - 1e-6)] : [Math.round(l), Math.round(h)]);
    const [ax, bx] = range(Math.min(lo.x, lo.x + (axis === "x" ? dist : 0)), Math.max(hi.x, hi.x + (axis === "x" ? dist : 0)));
    const [ay, by] = range(Math.min(lo.y, lo.y + (axis === "y" ? dist : 0)), Math.max(hi.y, hi.y + (axis === "y" ? dist : 0)), true);
    const [az, bz] = range(Math.min(lo.z, lo.z + (axis === "z" ? dist : 0)), Math.max(hi.z, hi.z + (axis === "z" ? dist : 0)));
    let d = dist;
    for (let x = ax; x <= bx; x++)
      for (let y = ay; y <= by; y++)
        for (let z = az; z <= bz; z++) {
          if (!solid(x, y, z)) continue;
          const cl = { x: x - 0.5, y, z: z - 0.5 };
          const ch = { x: x + 0.5, y: y + 1, z: z + 0.5 };
          const other = (["x", "y", "z"] as const).filter((k) => k !== axis);
          if (!other.every((k) => ch[k] > lo[k] && cl[k] < hi[k])) continue;
          if (d < 0 && ch[axis] <= lo[axis]) d = Math.max(d, ch[axis] - lo[axis]);
          if (d > 0 && cl[axis] >= hi[axis]) d = Math.min(d, cl[axis] - hi[axis]);
        }
    p[axis] += d;
    return d;
  };
  const debris = await Promise.all(
    Array.from({ length: 14 }, async () => {
      const at = v3(rInt(end.x, start.x), rInt(start.y + 2, end.y) + 0.5, start.z);
      const vel = v3(0, 0, -1);
      const track: THREE.Vector3[] = [at.clone()];
      let landed: THREE.Vector3 | null = null;
      for (let k = 0; k < 100 && !landed; k++) {
        vel.y -= 0.04;
        const dy = moveAxis(at, "y", vel.y);
        const dx = moveAxis(at, "x", vel.x);
        const dz = moveAxis(at, "z", vel.z);
        const ground = vel.y < 0 && dy > vel.y + 1e-9;
        if (dx !== vel.x) vel.x = 0;
        if (dz !== vel.z) vel.z = 0;
        vel.multiplyScalar(0.98);
        track.push(at.clone());
        if (ground) {
          landed = v3(Math.round(at.x), Math.floor(at.y + 1e-6), Math.round(at.z));
          placed.add(cellKey(landed.x, landed.y, landed.z));
        }
      }
      const obj = await kit.block("stone");
      root.add(obj);
      return { obj, track, landed };
    }),
  );

  // Explosion: 10 huge-explosion emitters, each throwing out large explosion puffs for 8 ticks.
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const emitters = Array.from({ length: 10 }, () => v3(3 + gauss() * 4, 8 + gauss() * 4, 0));

  // The winner: falls onto the base at the reveal, jumps 0.42 when grounded on every third run.
  const heights: number[] = [];
  {
    let y = 0;
    let vy = 0;
    let grounded = false;
    for (let T = REVEAL; T <= T_END + 1; T++) {
      if (T >= WIPE && (T - WIPE) % (WIPE_EVERY * 3) === 0 && grounded) vy = 0.42;
      heights[T] = y;
      y += vy;
      grounded = false;
      if (y <= 0) {
        y = 0;
        vy = 0;
        grounded = true;
      } else {
        vy = (vy - 0.08) * 0.98;
      }
    }
  }
  const runs: number[] = [];
  for (let T = WIPE; T < T_END; T += WIPE_EVERY) runs.push(T);
  const shows = runs.filter((_, i) => i % 3 === 0).map((T) => ({
    T,
    at: v3(rng.range(-10, 10), 13 + rng.range(-3, 3), rng.range(-10, 10)),
  }));

  const length = (T_END - T0) / 20;
  winner.rotation.y = Math.PI;
  const tickOf = (t: number) => T0 + t * 20;
  return {
    object: root,
    length,
    still: (100 - T0) / 20,
    view,
    bounds: box(-9, -3, -17, 9, 19, 14),
    update(t, dt) {
      const T = tickOf(t);
      const prev = tickOf(Math.max(0, t - dt));
      const tick = Math.floor(T);
      const revealed = tick >= REVEAL;
      columns.forEach((col, x) => {
        let white = false;
        for (let k = 0; k * WIPE_EVERY + WIPE <= tick; k++) {
          const at = WIPE + k * WIPE_EVERY;
          if (tick < at + WHITE_TICKS && start.x - (k % (start.x - end.x + 1)) === x) white = true;
        }
        col.stone.visible = !revealed;
        col.real.visible = revealed && !white;
        col.white.visible = revealed && white;
      });

      winner.visible = revealed;
      if (revealed) {
        const f = T - tick;
        const h0 = heights[tick] ?? 0;
        const h1 = heights[tick + 1] ?? h0;
        winner.position.set(0, h0 + (h1 - h0) * f, 0);
      }
      const lastHit = shows.filter((s) => s.T <= T).pop();
      swing(winner, T / 20, lastHit ? lastHit.T / 20 : -10);

      for (const d of debris) {
        const k = T - REVEAL;
        const flying = k >= 0 && k < d.track.length - 1;
        d.obj.visible = k >= 0;
        if (flying) {
          const i = Math.floor(k);
          const p = d.track[i].clone().lerp(d.track[i + 1], k - i);
          d.obj.position.set(p.x, p.y + 0.49, p.z);
        } else if (k >= 0) {
          if (d.landed) d.obj.position.set(d.landed.x, d.landed.y + 0.5, d.landed.z);
          else d.obj.visible = false;
        }
      }

      // The explosion's emitters live 8 ticks, 6 puffs a tick each (3 drawn, as bigger sprites).
      for (let k = Math.max(REVEAL, Math.floor(prev) + 1); k <= tick && k < REVEAL + 8; k++) {
        if (prev === T) break;
        for (const e of emitters) {
          for (let i = 0; i < 3; i++) {
            const p = e.clone().add(v3((Math.random() - Math.random()) * 4, (Math.random() - Math.random()) * 4, (Math.random() - Math.random()) * 4));
            field.emit("explosion_emitter", p, v3(), 0.3 + Math.random() * 0.2);
          }
        }
      }
      for (const s of shows) {
        const burst = s.T + 1;
        if (prev < burst && T >= burst) fireworks.burst(s.at, "#ffa500", "#000000", 70, 5);
      }
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

export default build;
