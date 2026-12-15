import * as THREE from "three";
import { DEG, TICK, billboard, box, crossed, face, loadRoom, pose, puff, seeded, v3, type Builder, type View } from "./lib";

const build: Builder = async (kit) => {
  // LegacyEngine's WinEffectBabyChicken (ChickenPodium): the winner stands in the nest looking at
  // the players, who watch from 5 out and 3 up; teammates are baby chickens on open nest floor
  // around them. At 2 s the winner pops in a cloud, ten eggs fly out and they are a big chicken
  // that runs about the nest (a fresh random point 4 out every goal tick, 3 ticks), flapping and
  // throwing up "BAWK"s, while the babies watch it.
  const root = new THREE.Group();
  const room = await loadRoom("chicken_podium");
  const field = await kit.particles(["poof"]);
  const rng = seeded(21);
  const length = 7;
  const hatchTick = 40;
  const hatch = hatchTick * TICK;
  const endTick = Math.ceil(length * 20) + 1;

  const view: View = { from: v3(0, 3 + 1.62, 5), at: v3(0, 1.62, 0), fov: 70 };

  // The winner, looking at the players' feet.
  const winner = await kit.player();
  // A positive head pitch on these models looks up.
  pose(winner, "head", Math.atan2(3, 5) / DEG);
  root.add(room.object, winner, field.object);

  // Teammate spots: open floor reached from the winner without crossing a wall, 2 to 4 out,
  // nearest the 3 ring first, then nearest the camera.
  const open = (x: number, z: number) => !room.solid(x, 0, z) && room.solid(x, -1, z);
  const spots: THREE.Vector3[] = [];
  {
    const seen = new Set(["0,0"]);
    const frontier = [[0, 0]];
    while (frontier.length) {
      const [x, z] = frontier.shift()!;
      if (Math.hypot(x, z) >= 2) spots.push(v3(x, 0, z));
      for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const nx = x + dx, nz = z + dz;
        if (Math.hypot(nx, nz) > 4 || !open(nx, nz) || seen.has(`${nx},${nz}`)) continue;
        seen.add(`${nx},${nz}`);
        frontier.push([nx, nz]);
      }
    }
    spots.sort((a, b) => Math.abs(a.length() - 3) - Math.abs(b.length() - 3) || b.z - a.z);
  }
  const team = spots.slice(0, 3);
  const babies = await Promise.all(team.map(() => kit.mob("chicken", "baby")));
  const babyTags = await Promise.all(team.map(() => kit.text("Teammate", ["white"])));
  babies.forEach((c, i) => {
    if (!c) return;
    c.position.copy(team[i]);
    face(c, -team[i].x, -team[i].z);
    root.add(c, babyTags[i]);
  });

  // The big chicken, simulated a tick at a time: every 3 ticks a new point 4 out from the base;
  // it turns at most 30° a tick towards it and runs at the navigation's 2.8 × 0.25 speed.
  const hen = (await kit.mob("chicken"))!;
  const henTag = await kit.text("Winner", ["yellow"]);
  root.add(hen, henTag);
  const path: Array<{ x: number; z: number; yaw: number }> = [];
  {
    let x = 0, z = 0, yaw = 0, mx = 0, mz = 0;
    let tx = 0, tz = 0, going = false;
    for (let tick = hatchTick; tick <= endTick; tick++) {
      if ((tick - hatchTick) % 3 === 0) {
        let dx = rng.next() - rng.next(), dz = rng.next() - rng.next();
        const d = Math.hypot(dx, dz) || 1;
        dx /= d;
        dz /= d;
        tx = dx * 4;
        tz = dz * 4;
        going = true;
      }
      if (going) {
        const want = Math.atan2(tx - x, tz - z);
        let turn = want - yaw;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        yaw += Math.max(-30 * DEG, Math.min(30 * DEG, turn));
        mx += Math.sin(yaw) * 0.49;
        mz += Math.cos(yaw) * 0.49;
      }
      if (open(x + mx, z)) x += mx;
      else mx = 0;
      if (open(x, z + mz)) z += mz;
      else mz = 0;
      mx *= 0.546;
      mz *= 0.546;
      if (Math.hypot(tx - x, tz - z) < 0.5) going = false;
      path.push({ x, z, yaw });
    }
  }
  const henAt = (t: number) => {
    const f = Math.max(0, t * 20 - hatchTick);
    const i = Math.min(path.length - 2, Math.floor(f));
    const a = path[i], b = path[i + 1], k = Math.min(1, f - i);
    let dy = b.yaw - a.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    return { pos: v3(a.x + (b.x - a.x) * k, 0, a.z + (b.z - a.z) * k), yaw: a.yaw + dy * k };
  };

  // Ten eggs dropped from where the winner stood: ±0.25 a tick sideways, 0.5 up, as items do
  // (0.04 gravity, 0.98 drag, ground friction, a half bounce).
  const eggs = await Promise.all(Array.from({ length: 10 }, async () => (await kit.item("egg"))!));
  const eggPaths = eggs.map(() => {
    let x = 0, y = 0, z = 0;
    let vx = (rng.next() - rng.next()) * 0.25, vy = 0.5, vz = (rng.next() - rng.next()) * 0.25;
    const out: THREE.Vector3[] = [];
    for (let tick = hatchTick; tick <= endTick; tick++) {
      out.push(v3(x, y, z));
      vy -= 0.04;
      if (!room.solid(x + vx, y, z)) x += vx;
      else vx = 0;
      if (!room.solid(x, y, z + vz)) z += vz;
      else vz = 0;
      let ground = false;
      if (room.solid(x, y + vy, z)) {
        y = Math.floor(y + vy) + 1;
        ground = true;
      } else y += vy;
      const f = ground ? 0.588 : 0.98;
      vx *= f;
      vz *= f;
      vy *= 0.98;
      if (ground) vy *= -0.5;
    }
    return out;
  });
  eggs.forEach((e) => {
    e.scale.setScalar(0.35);
    root.add(e);
  });

  // The "BAWK"s: one each tick on a 1 in 10, and always while fewer than 3 are up; each starts
  // at the chicken's eyes going 0.4 out and 0.6 up, falls 0.1 a tick, and goes once it is below
  // the chicken.
  const bawks: Array<{ t0: number; pts: THREE.Vector3[] }> = [];
  {
    const live: Array<{ p: THREE.Vector3; v: THREE.Vector3; rec: (typeof bawks)[number] }> = [];
    for (let tick = hatchTick + 1; tick <= endTick; tick++) {
      const at = henAt(tick * TICK).pos;
      if (Math.floor(rng.next() * 10) === 0 || live.length < 3) {
        const v = v3(rng.next() - rng.next(), rng.next() - rng.next(), rng.next() - rng.next()).normalize().multiplyScalar(0.4);
        v.y = 0.6;
        const rec = { t0: tick * TICK, pts: [] as THREE.Vector3[] };
        bawks.push(rec);
        live.push({ p: at.clone().add(v3(0, 0.644, 0)), v, rec });
      }
      for (let i = live.length - 1; i >= 0; i--) {
        const h = live[i];
        h.v.y -= 0.1;
        if (h.p.y < at.y) {
          live.splice(i, 1);
          continue;
        }
        h.p.add(h.v);
        h.rec.pts.push(h.p.clone());
      }
    }
  }
  const pool = await Promise.all(Array.from({ length: 10 }, () => kit.text("BAWK", ["white"])));
  pool.forEach((p) => root.add(p));

  return {
    object: root,
    length,
    still: 2.6,
    view,
    bounds: box(-6, -1, -7, 6, 4, 3),
    update(t, dt) {
      const hatched = t >= hatch;
      winner.visible = !hatched;
      hen.visible = henTag.visible = hatched;
      const { pos, yaw } = henAt(t);
      hen.position.copy(pos);
      hen.rotation.y = yaw;
      // Wings beat as if it were airborne: (sin(flap) + 1), the flap 2 radians a tick.
      const wing = Math.sin(t * 40) + 1;
      pose(hen, "wing0", 0, 0, wing / DEG);
      pose(hen, "wing1", 0, 0, -wing / DEG);
      henTag.position.copy(pos).add(v3(0, 1.2, 0));
      billboard(henTag);
      babies.forEach((c, i) => {
        if (!c) return;
        if (hatched) face(c, pos.x - team[i].x, pos.z - team[i].z);
        else face(c, -team[i].x, -team[i].z);
        babyTags[i].position.copy(team[i]).add(v3(0, 0.85, 0));
        billboard(babyTags[i]);
      });
      const f = t * 20 - hatchTick;
      eggs.forEach((e, i) => {
        e.visible = hatched;
        if (!hatched) return;
        const pts = eggPaths[i];
        const j = Math.min(pts.length - 2, Math.floor(f));
        e.position.lerpVectors(pts[j], pts[j + 1], Math.min(1, f - j));
        e.position.y += 0.1 + Math.sin(t * 2 + i) * 0.1 + 0.12;
        e.rotation.y = t * 1 + i;
      });
      let n = 0;
      for (const b of bawks) {
        const k = (t - b.t0) * 20;
        if (k < 0 || k >= b.pts.length - 1 || n >= pool.length) continue;
        const j = Math.floor(k);
        const p = pool[n++];
        p.visible = true;
        p.position.lerpVectors(b.pts[j], b.pts[j + 1], k - j);
        billboard(p);
      }
      for (; n < pool.length; n++) pool[n].visible = false;
      if (crossed(t, dt, hatch)) {
        puff(field, "poof", v3(0, 1, 0), 200, v3(0.3, 0.6, 0.3), 0.07);
        puff(field, "poof", v3(0, 0.3, 0), 200, v3(0.7, 0.1, 0.7), 0.07);
      }
      field.update(dt);
    },
  };
};

export default build;
