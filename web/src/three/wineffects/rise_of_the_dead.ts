import * as THREE from "three";
import { blockMesh, modelLayer } from "../assets";
import { DEG, TICK, box, crossed, lightning, loadRoom, puff, seeded, v3, type Builder, type Kit, type View } from "./lib";

// LegacyEngine's WinEffectRiseOfTheDead, on RiseOfTheDeadRoom, at midnight, 12 s.
// - Tick 0: lightning strikes just north of the winner, who stands on the crypt; every 70 ticks after,
//   a bolt hits somewhere 30 blocks out. Every tick, cloud fog drifts over the ground (3 puffs, 4..19
//   out, 3.6 down), and every 3 ticks one of the room's jack o'lanterns goes dark for 2..5 ticks.
// - The red gold-plate markers are graves, opened as a sweep round the crypt (sorted by angle from
//   west through north): the first at tick 25, then every 8 ticks. The dirt mound under the marker
//   (and the dirt below it) bursts out, smoke puffs, and a zombie (an armour stand in a zombie head
//   and dyed leather, arms up) climbs 2.9 blocks out of the hole over 29 ticks, then holds its arms
//   out and shambles towards the crypt at 0.025 a tick, swaying, until it is 4 from the base.
// - Tick 45: 8 bats burst from each black marker (the chapel doors).
// - The viewers stand on the white marker, looking at the base + 2.

const LENGTH_TICKS = 240;
const FIRST_GRAVE = 25;
const STAGGER = 8;
const RISE = 28;
const RISE_HEIGHT = 2.8;
const BATS_TICK = 45;
const SHAMBLE = 0.025;
const DIRT = /^minecraft:(dirt|coarse_dirt|podzol)$/; // all Material.DIRT in 1.8

const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;

/**
 * Pulls the faces of the given blocks out of the room's merged meshes into one group per set, so a
 * set can be hidden (the blocks broken). Each face belongs to the block just behind it.
 */
function carve(room: THREE.Object3D, sets: Array<Set<string>>): THREE.Group[] {
  const owner = new Map<string, number>();
  sets.forEach((s, i) => s.forEach((k) => owner.set(k, i)));
  const groups = sets.map(() => new THREE.Group());
  const meshes: THREE.Mesh[] = [];
  room.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  const c = v3();
  const n = v3();
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const attrs = ["position", "uv", "color", "normal"].filter((a) => geo.getAttribute(a));
    const keep: Record<string, number[]> = {};
    const out = sets.map(() => ({} as Record<string, number[]>));
    for (const a of attrs) {
      keep[a] = [];
      for (const o of out) o[a] = [];
    }
    let moved = false;
    for (let t = 0; t < pos.count; t += 3) {
      c.set(0, 0, 0);
      for (let j = 0; j < 3; j++) c.add(v3(pos.getX(t + j), pos.getY(t + j), pos.getZ(t + j)));
      c.multiplyScalar(1 / 3);
      const a = v3(pos.getX(t), pos.getY(t), pos.getZ(t));
      const b = v3(pos.getX(t + 1), pos.getY(t + 1), pos.getZ(t + 1));
      const d = v3(pos.getX(t + 2), pos.getY(t + 2), pos.getZ(t + 2));
      n.copy(b.sub(a)).cross(d.sub(a)).normalize();
      c.addScaledVector(n, -0.01);
      const i = owner.get(cellKey(Math.round(c.x), Math.floor(c.y), Math.round(c.z)));
      const dest = i === undefined ? keep : out[i];
      if (i !== undefined) moved = true;
      for (const name of attrs) {
        const attr = geo.getAttribute(name);
        for (let j = 0; j < 3; j++) for (let k = 0; k < attr.itemSize; k++) dest[name].push(attr.array[(t + j) * attr.itemSize + k]);
      }
    }
    if (!moved) continue;
    const make = (data: Record<string, number[]>) => {
      const g = new THREE.BufferGeometry();
      for (const name of attrs) g.setAttribute(name, new THREE.Float32BufferAttribute(data[name], geo.getAttribute(name).itemSize));
      return g;
    };
    mesh.geometry = make(keep);
    geo.dispose();
    out.forEach((data, i) => {
      if (!data.position.length) return;
      const m = new THREE.Mesh(make(data), mesh.material);
      m.renderOrder = mesh.renderOrder;
      groups[i].add(m);
    });
  }
  return groups;
}

/** The walls and floor of a hole: the faces of the blocks round it that the room had culled. */
function holeWalls(cells: Set<string>, solid: (x: number, y: number, z: number) => boolean, mat: THREE.Material) {
  const pos: number[] = [];
  const uv: number[] = [];
  const dirs: Array<[number, number, number]> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const k of cells) {
    const [x, y, z] = k.split(",").map(Number);
    for (const [dx, dy, dz] of dirs) {
      if (cells.has(cellKey(x + dx, y + dy, z + dz)) || !solid(x + dx, y + dy, z + dz)) continue;
      // A quad on the shared side, facing into the hole.
      const cx = x + dx * 0.5;
      const cy = y + 0.5 + dy * 0.5;
      const cz = z + dz * 0.5;
      const nrm = v3(-dx, -dy, -dz);
      const u = Math.abs(dy) ? v3(1, 0, 0) : v3(0, 1, 0);
      const w = nrm.clone().cross(u);
      const corner = (a: number, b: number) => v3(cx, cy, cz).addScaledVector(u, a * 0.5).addScaledVector(w, b * 0.5);
      const quad = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, -1), corner(1, 1), corner(-1, 1)];
      const uvs = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
      quad.forEach((p, j) => {
        pos.push(p.x, p.y, p.z);
        uv.push(uvs[j][0], uvs[j][1]);
      });
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

/**
 * Sets the pose of every bone of this name (the stand's own and its armour's), Bukkit EulerAngle
 * degrees, which ArmorStandModel copies straight into the Java part's rotation.
 */
function standPose(model: THREE.Object3D, bone: string, x: number, y = 0, z = 0) {
  model.traverse((o) => {
    if (o.name.replaceAll("_", "") === bone) o.rotation.set(x * DEG, y * DEG, z * DEG, "ZYX");
  });
}

/** An armour stand (arms, no base plate) in a zombie head and dyed leather. */
async function undead(kit: Kit) {
  const stand = (await kit.mob("armor_stand")) ?? (await kit.player());
  const plate = stand.getObjectByName("base_plate");
  if (plate) plate.visible = false;
  await kit.armor(stand, "leather", "#375f37", ["chestplate"]);
  await kit.armor(stand, "leather", "#2d3264", ["leggings"]);
  await kit.armor(stand, "leather", "#3c2d1e", ["boots"]);
  const head = stand.getObjectByName("head");
  if (head) {
    // The zombie head's parts, without the entity layer's flip: the stand's head is already in the
    // Java frame, and a worn skull is drawn 1.1875 times its size (CustomHeadLayer).
    const layer = await modelLayer("zombie_head", "/mc/java/entity/zombie/zombie.png");
    const skull = layer.children[0];
    skull.scale.multiplyScalar(1.1875);
    head.add(skull);
  }
  return stand;
}

function nightSky() {
  const group = new THREE.Group();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(190, 24, 12),
    new THREE.MeshBasicMaterial({ color: "#05060f", side: THREE.BackSide, depthWrite: false, fog: false }),
  );
  sky.renderOrder = -1;
  const rng = seeded(77);
  const p: number[] = [];
  for (let i = 0; i < 900; i++) {
    const u = rng.range(-0.1, 1);
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(1 - u * u);
    p.push(Math.cos(a) * r * 180, u * 180, Math.sin(a) * r * 180);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  group.add(sky, new THREE.Points(g, new THREE.PointsMaterial({ color: "#ffffff", size: 1.6, sizeAttenuation: false, fog: false })));
  return group;
}

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("rise_of_the_dead_room");
  const winner = await kit.player();
  const field = await kit.particles(["cloud", "large_smoke", "block"]);
  const rng = seeded(13);

  // The camera: the white marker, looking at the base + 2 (the room has no lime marker).
  const eye = room.markers("white")[0] ?? v3(0, 4, 17);
  const lime = room.markers("lime")[0];
  const view: View = { from: eye.clone().add(v3(0, 1.62, 0)), at: lime ? lime.clone().add(v3(0, 0.5, 0)) : v3(0, 2, 0), fov: 70 };

  // Graves, swept round by angle; doors.
  const graves = room.markers("red").sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));
  const doors = room.markers("black");
  const openAt = graves.map((_, i) => FIRST_GRAVE + i * STAGGER);

  // The blocks each grave breaks: dirt in the 3x3 under the marker, and the dirt under those.
  const holes = graves.map((g) => {
    const cells = new Set<string>();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const x = Math.round(g.x) + dx;
        const y = Math.floor(g.y) - 1;
        const z = Math.round(g.z) + dz;
        if (!DIRT.test(room.state(x, y, z))) continue;
        cells.add(cellKey(x, y, z));
        if (DIRT.test(room.state(x, y - 1, z))) cells.add(cellKey(x, y - 1, z));
      }
    }
    return cells;
  });
  const mounds = carve(room.object, holes);
  const dirtMat = ((await kit.block("dirt")) as THREE.Mesh).material as THREE.Material[];
  const wallMat = dirtMat[0].clone();
  wallMat.side = THREE.DoubleSide;
  const walls = holes.map((cells) => holeWalls(cells, (x, y, z) => room.solid(x, y, z), wallMat));
  root.add(room.object, ...mounds, ...walls);

  // Jack o'lanterns, and when each goes dark (a pumpkin over it).
  const lanterns: THREE.Vector3[] = [];
  for (let y = -20; y < 25; y++)
    for (let z = -21; z < 22; z++)
      for (let x = -21; x < 22; x++) if (room.state(x, y, z).startsWith("minecraft:jack_o_lantern")) lanterns.push(v3(x, y, z));
  const dark: Array<Array<[number, number]>> = lanterns.map(() => []);
  {
    const until = lanterns.map(() => -1);
    for (let tick = 0; tick < LENGTH_TICKS; tick++) {
      if (!lanterns.length || tick % 3 !== 0) continue;
      const i = Math.floor(rng.next() * lanterns.length);
      const back = tick + 2 + Math.floor(rng.next() * 4);
      if (until[i] > tick) continue;
      until[i] = back;
      dark[i].push([tick, back]);
    }
  }
  const pumpkin = await blockMesh(["block/pumpkin_side", "block/pumpkin_side", "block/pumpkin_top", "block/pumpkin_top", "block/carved_pumpkin", "block/pumpkin_side"], 1.004);
  const unlit = lanterns.map((p) => {
    const m = pumpkin.clone();
    m.position.set(p.x, p.y + 0.5, p.z);
    m.visible = false;
    root.add(m);
    return m;
  });

  // The dead: where each stands, which way it faces, and its head, every tick.
  type Frame = { p: THREE.Vector3; yaw: number; hx: number; hz: number };
  const dead = await Promise.all(graves.map(() => undead(kit)));
  const tracks = graves.map((g, i): Frame[] => {
    const frames: Frame[] = [];
    const p = v3(g.x, g.y - 2 - 1.8, g.z);
    let yaw = Math.atan2(-p.x, -p.z);
    let hx = 0;
    let hz = 0;
    const risenAt = openAt[i] + 1 + RISE;
    for (let tick = openAt[i]; tick < LENGTH_TICKS; tick++) {
      if (tick < risenAt) p.y += RISE_HEIGHT / RISE;
      else if (tick > risenAt && p.lengthSq() > 16) {
        const step = v3(-p.x, 0, -p.z).normalize().multiplyScalar(SHAMBLE);
        p.add(step);
        yaw -= Math.sin(tick * 0.3 + i) * 2 * DEG;
        hx = Math.sin(tick * 0.15 + i) * 0.25;
        hz = Math.cos(tick * 0.1 + i) * 0.2;
      }
      frames.push({ p: p.clone(), yaw, hx, hz });
    }
    return frames;
  });
  dead.forEach((z) => root.add(z));

  // Bats: 8 from each door at tick 45, thrown out towards the viewers, then flitting about.
  const bats = await Promise.all(doors.flatMap(() => Array.from({ length: 8 }, () => kit.mob("bat"))));
  const flights = bats.map((_, j) => {
    const door = doors[Math.floor(j / 8)];
    const p = v3(door.x, door.y + 1, door.z);
    const v = v3(rng.next() - 0.5, 0.4, 0.6).multiplyScalar(0.6);
    let target: THREE.Vector3 | null = null;
    const path: THREE.Vector3[] = [];
    for (let tick = BATS_TICK; tick < LENGTH_TICKS; tick++) {
      path.push(p.clone());
      // EntityBat: pick a spot within 7 across and -2..+4 up now and then, and steer for it.
      if (!target || rng.next() < 1 / 30 || target.distanceToSquared(p) < 4) {
        const next = v3(p.x + rng.range(-7, 7), p.y + rng.range(-2, 4), p.z + rng.range(-7, 7));
        target = room.solid(Math.round(next.x), Math.floor(next.y), Math.round(next.z)) ? target ?? p.clone() : next;
      }
      const d = target.clone().sub(p);
      v.x += (Math.sign(d.x) * 0.5 - v.x) * 0.1;
      v.y += (Math.sign(d.y) * 0.7 - v.y) * 0.1;
      v.z += (Math.sign(d.z) * 0.5 - v.z) * 0.1;
      p.add(v);
      v.y *= 0.6;
      v.x *= 0.91;
      v.z *= 0.91;
    }
    return path;
  });
  bats.forEach((b) => b && root.add(b));

  // Lightning: once by the crypt, then every 70 ticks somewhere 30 out.
  const strikes = [{ tick: 0, at: v3(0, 0, -1) }];
  for (let tick = 70; tick < LENGTH_TICKS; tick += 70) {
    const a = rng.next() * Math.PI * 2;
    strikes.push({ tick, at: v3(Math.cos(a) * 30, -6, Math.sin(a) * 30) });
  }
  const bolts = strikes.map((s, i) => lightning(s.at, 21 + i));
  bolts.forEach((b) => root.add(b.object));
  root.add(nightSky(), winner, field.object);

  const fog = seeded(99);
  return {
    object: root,
    length: LENGTH_TICKS * TICK,
    still: 6.6,
    view,
    bounds: box(-12, -4, -12, 12, 6, 12),
    update(t, dt) {
      const tick = t * 20;
      const whole = Math.floor(tick);
      bolts.forEach((b, i) => b.update(t, strikes[i].tick * TICK));

      // Fog: 3 spots a tick, 2 cloud particles each.
      const ticksThisFrame = Math.floor(tick) - Math.floor(tick - dt * 20);
      for (let k = 0; k < ticksThisFrame * 3; k++) {
        const a = fog.next() * Math.PI * 2;
        const d = 4 + fog.next() * 15;
        puff(field, "cloud", v3(Math.cos(a) * d, -3.6, Math.sin(a) * d), 2, v3(0.6, 0.05, 0.6), 0.005);
      }

      lanterns.forEach((_, i) => (unlit[i].visible = dark[i].some(([a, b]) => whole >= a && whole < b)));

      graves.forEach((g, i) => {
        const open = whole >= openAt[i];
        mounds[i].visible = !open;
        walls[i].visible = open;
        if (crossed(t, dt, openAt[i] * TICK)) {
          for (const k of holes[i]) {
            const [x, y, z] = k.split(",").map(Number);
            puff(field, "block", v3(x, y + 0.5, z), 12, v3(0.4, 0.4, 0.4), 0.06, "#6b4a2f");
          }
          puff(field, "large_smoke", v3(g.x, g.y - 1, g.z), 10, v3(0.3, 0.4, 0.3), 0.02);
        }
        const z = dead[i];
        const k = tick - openAt[i];
        z.visible = k >= 0;
        if (k < 0) return;
        const f = tracks[i];
        const j = Math.min(f.length - 2, Math.floor(k));
        const a = f[j];
        const b = f[j + 1];
        z.position.copy(a.p).lerp(b.p, k - j);
        z.rotation.y = a.yaw;
        const risen = k >= RISE + 1;
        standPose(z, "leftarm", risen ? -90 : -160, 0, risen ? 0 : -10);
        standPose(z, "rightarm", risen ? -90 : -160, 0, risen ? 0 : 10);
        z.getObjectByName("head")?.rotation.set(a.hx, 0, a.hz, "ZYX");
        // Dirt kicked up every 4 ticks while it climbs.
        if (!risen && crossed(tick, dt * 20, Math.floor(tick / 4) * 4)) puff(field, "block", z.position.clone().add(v3(0, 1, 0)), 6, v3(0.3, 0.2, 0.3), 0.05, "#6b4a2f");
      });

      bats.forEach((bat, j) => {
        if (!bat) return;
        const k = tick - BATS_TICK;
        bat.visible = k >= 0;
        if (k < 0) return;
        const path = flights[j];
        const i = Math.min(path.length - 2, Math.floor(k));
        bat.position.copy(path[i]).lerp(path[i + 1], k - i);
        const dir = path[i + 1].clone().sub(path[i]);
        bat.rotation.y = Math.atan2(dir.x, dir.z);
        const flap = Math.cos((tick + j * 7) * 1.3) * Math.PI * 0.25;
        // Java bat parts; Y turns the other way in the flipped Java frame.
        const set = (n: string, y: number) => {
          const o = bat.getObjectByName(n);
          if (o) o.rotation.y = -y;
        };
        set("right_wing", flap);
        set("left_wing", -flap);
        set("right_wing_tip", flap * 0.5);
        set("left_wing_tip", -flap * 0.5);
      });
      field.update(dt);
    },
  };
};

export default build;
