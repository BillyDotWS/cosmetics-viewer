import * as THREE from "three";
import { TICK, box, crossed, gameView, pose, seeded, v3, type Builder } from "./lib";
import { blastDust, deathPuff, dying, lerpTrack, rankStage, spray } from "./elite";

// LegacyEngine WinEffectRankLegend (Mythic): the NPC (with gravity) faces away from the viewers. On the
// first FASTEST update (every 3 ticks) a wither spawns 20 above; every update it is teleported one step
// further round a 100-step circle of radius 15 at the NPC's height, facing the NPC, and every 5th step
// before 45 it launches a wither skull at it (aimed at the NPC's feet). On step 45 every block within 5
// of the NPC is thrown and the NPC killed. The wither keeps circling until the effect ends.

const R = 15;
const STEP = 3;
const EYE = 3.5 * 0.85;

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const BLAST = 45 * STEP;
  const stage = await rankStage({
    room: "win_rank_mythic",
    ticks: 200,
    bodies: [{ from: 0, at: v3(), hw: 0.25, h: 1.975 }],
    blast: (tick) => tick === BLAST,
  });
  const winner = await kit.player();
  const wither = (await kit.mob("wither"))!;
  const field = await kit.particles(["explosion", "smoke", "poof"]);
  root.add(stage.object, winner, wither, field.object);

  const orbit = (step: number) => {
    const a = (step * 2 * Math.PI) / 100;
    return v3(-R * Math.cos(a), step <= 1 ? 20 : 0, -R * Math.sin(a));
  };
  const witherAt = (t: number) => {
    const f = t * 20;
    const call = Math.floor(f / STEP);
    if (call < 1) return orbit(1);
    return orbit(call).lerp(orbit(call + 1), (f - call * STEP) / STEP);
  };

  // The skulls: EntityWitherSkull from the wither's eye along its look (plus the 0.4 gaussian the
  // fireball adds), accelerating 0.1 a tick with drag 0.95, until it hits the NPC (box grown by 0.3) or a block.
  const rng = seeded(21);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const skulls = await Promise.all(
    [5, 10, 15, 20, 25, 30, 35, 40].map(async (step) => {
      const obj = (await kit.mob("wither_skull"))!;
      root.add(obj);
      const from = orbit(step).add(v3(0, EYE, 0));
      const d = from.clone().negate().normalize().multiplyScalar(10).add(v3(gauss(), gauss(), gauss()).multiplyScalar(0.4));
      const acc = d.normalize().multiplyScalar(0.1);
      const p = from.clone();
      const vel = v3();
      const track = [p.clone()];
      let hit: THREE.Vector3 | null = null;
      for (let k = 0; k < 60 && !hit; k++) {
        for (let s = 1; s <= 8; s++) {
          const q = p.clone().addScaledVector(vel, s / 8);
          const inNpc = Math.abs(q.x) < 0.55 && Math.abs(q.z) < 0.55 && q.y > -0.3 && q.y < 2.275;
          if (inNpc || stage.room.solid(Math.round(q.x), Math.floor(q.y), Math.round(q.z))) {
            hit = q;
            break;
          }
        }
        p.add(vel);
        vel.add(acc).multiplyScalar(0.95);
        track.push(hit ?? p.clone());
      }
      return { obj, t0: step * STEP * TICK, track, hit: hit ?? p, yaw: Math.atan2(acc.x, acc.z) };
    }),
  );

  const boom = BLAST * TICK;
  const yaw = Math.PI;
  return {
    object: root,
    length: 9,
    still: 5.45,
    view: gameView(),
    bounds: box(-17, -12, -17, 17, 22, 17),
    update(t, dt) {
      stage.update(t);
      winner.position.copy(lerpTrack(stage.bodies[0].at, t));
      dying(winner, t, boom, yaw);
      pose(winner, "head", 16.7);
      if (crossed(t, dt, boom + 1)) deathPuff(field, winner.position, 9);
      if (crossed(t, dt, boom)) blastDust(field, stage, 10);

      wither.visible = t >= STEP * TICK;
      const w = witherAt(t);
      wither.position.copy(w);
      wither.rotation.y = Math.atan2(-w.x, -w.z);

      skulls.forEach((s, i) => {
        const f = (t - s.t0) * 20;
        const end = s.track.length - 1;
        s.obj.visible = f >= 0 && f < end;
        if (s.obj.visible) {
          const j = Math.floor(f);
          s.obj.position.copy(s.track[j]).lerp(s.track[Math.min(end, j + 1)], f - j);
          s.obj.rotation.y = s.yaw;
        }
        if (crossed(t, dt, s.t0 + end * TICK)) {
          // A power-1 explosion: the large explode particle and a little smoke.
          field.emit("explosion", s.hit.clone(), v3(), 0.4);
          spray(field, seeded(30 + i), "smoke", s.hit, 6, v3(0.4, 0.4, 0.4), 0.03);
        }
      });
      field.update(dt);
    },
  };
};

export default build;
