import * as THREE from "three";
import { DEG, TICK, box, crossed, gameView, pose, seeded, v3, type Builder } from "./lib";
import { blastDust, deathPuff, dying, rankStage, spray } from "./elite";

// LegacyEngine WinEffectRankHero (Divine): the NPC (no gravity) faces away from the viewers. On the
// first FASTEST update (every 3 ticks) an ender dragon spawns 20 above; from then on it is teleported
// to a point of a 100-step circle of radius 15 at the NPC's height each update, facing the NPC, for
// 49 steps (half a lap, west through north to east). Steps 50 to 62 it is given the base as its target
// and flies at it; on step 62 every non-air block within 5 of base+1 is thrown and the NPC killed.
// The dragon keeps flying on its own AI until the effect ends at 12 s.

const R = 15;
const STEP = 3; // ticks per FASTEST update

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const BLAST = 63 * STEP;
  const stage = await rankStage({ room: "win_rank_divine", ticks: 240, cy: 1, blast: (tick) => tick === BLAST });
  const winner = await kit.player();
  const dragon = (await kit.mob("ender_dragon"))!;
  const field = await kit.particles(["poof", "smoke"]);
  root.add(stage.object, winner, dragon, field.object);

  // Where the dragon is on each tick: the teleports (interpolated by the client over 3 ticks), then its flight.
  const orbit = (step: number) => {
    const a = (step * 2 * Math.PI) / 100;
    return v3(-R * Math.cos(a), 0, -R * Math.sin(a));
  };
  const track: THREE.Vector3[] = [];
  const heading: number[] = [];
  for (let tick = 0; tick <= 150; tick++) {
    const call = Math.floor(tick / STEP);
    const k = (tick % STEP) / STEP;
    const at = (c: number) => (c <= 1 ? v3(-R, 20, 0) : orbit(Math.min(49, c - 1)));
    track.push(call < 1 ? v3(-R, 20, 0) : at(call).lerp(at(call + 1), call >= 50 ? 0 : k));
    const p = track[tick];
    heading.push(Math.atan2(-p.x, -p.z)); // head toward the NPC
  }
  // The dive (an approximation of the 1.8 dragon's flight: thrust along its heading, a limited turn
  // rate, drag 0.8 to 0.95 by how well it is lined up). After step 62 its AI picks a new target.
  {
    const p = track[150].clone();
    const vel = v3();
    let h = heading[150];
    for (let tick = 151; tick <= 240; tick++) {
      const target = tick <= BLAST ? v3(0, 0, 0) : v3(-45, 14, -30);
      const to = target.clone().sub(p);
      let diff = Math.atan2(to.x, to.z) - h;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      h += Math.max(-6 * DEG, Math.min(6 * DEG, diff));
      const align = Math.max(0, Math.cos(diff));
      vel.add(v3(Math.sin(h), 0, Math.cos(h)).multiplyScalar(0.06 * (0.3 + 0.7 * align)));
      const horiz = Math.hypot(to.x, to.z) || 1;
      vel.y += Math.max(-0.6, Math.min(0.6, to.y / horiz)) * 0.1;
      p.add(vel);
      vel.multiplyScalar(0.8 + 0.15 * align);
      track.push(p.clone());
      heading.push(h);
    }
  }
  const dragonAt = (t: number) => {
    const f = Math.min(track.length - 1, t * 20);
    const i = Math.floor(f);
    const j = Math.min(track.length - 1, i + 1);
    return { pos: track[i].clone().lerp(track[j], f - i), yaw: heading[i] };
  };

  const boom = BLAST * TICK;
  const yaw = Math.PI; // facing away from the viewers (north), looking down at them
  return {
    object: root,
    length: 12,
    still: 8.75,
    view: gameView(),
    bounds: box(-17, -12, -17, 17, 22, 17),
    update(t, dt) {
      stage.update(t);
      winner.position.set(0, 0, 0);
      dying(winner, t, boom, yaw);
      pose(winner, "head", 16.7);
      if (crossed(t, dt, boom + 1)) deathPuff(field, winner.position, 6);
      if (crossed(t, dt, boom)) {
        blastDust(field, stage, 7);
        spray(field, seeded(8), "poof", v3(0, 0.5, 0), 20, v3(2, 1, 2), 0.05);
      }

      dragon.visible = t >= STEP * TICK;
      const d = dragonAt(t);
      dragon.position.copy(d.pos);
      dragon.rotation.set(0, d.yaw, 0);
      const flap = Math.sin(t * 7) * 35;
      pose(dragon, "wing", 0, 0, flap);
      pose(dragon, "wing1", 0, 0, -flap);
      pose(dragon, "wingtip", 0, 0, flap * 0.6);
      pose(dragon, "wingtip1", 0, 0, -flap * 0.6);
      field.update(dt);
    },
  };
};

export default build;
