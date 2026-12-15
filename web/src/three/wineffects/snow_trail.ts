import * as THREE from "three";
import { box, gameView, loadRoom, seeded, stride, v3, type Builder } from "./lib";

// LegacyEngine's WinEffectSnowTrails, on SnowPodium (a floating snowy island). The winner is an NPC
// that an AnimatorEntity teleports round a circle of radius 3 about the base, starting due south of it
// (nearest the viewers) heading east: 25 points π/12 apart, one every 2 ticks, repeating (52-tick laps:
// a 3-tick rest at the start, then 48 ticks of walking). Every tick it sheds snow-shovel particles,
// 20 at +1 spread (0.3, 1, 0.3) and 20 at +0.2 spread (0.6, 0.2, 0.6). The room is set to ice plains and
// every viewer gets downfall weather, so it snows. The viewers stand where WinEffectGadget.teleport()
// puts them. The loop is one lap.

/** The animator's path: AnimationPoint(2i, (3 sin, 0, 3 cos - r)) from base + (0, 0, r). */
function lap() {
  const pts: Array<{ tick: number; pos: THREE.Vector3; dir: THREE.Vector3 }> = [];
  let i = 0;
  for (let rad = 0; rad < Math.PI * 2; rad += Math.PI / 12) {
    i++;
    pts.push({ tick: 2 * i, pos: v3(Math.sin(rad) * 3, 0, Math.cos(rad) * 3), dir: v3(Math.cos(rad), 0, -Math.sin(rad)) });
  }
  const last = pts[pts.length - 1].tick;
  // Ticks 0..last teleport; the tick after finds the queue empty and restarts the animator, whose new
  // task first runs the tick after that.
  const ticks = last + 2;
  const at = (tau: number) => {
    const tc = Math.min(tau, last);
    let k = 0;
    while (k < pts.length - 1 && pts[k].tick < tc) k++;
    const next = pts[k];
    const prev = k === 0 ? { tick: 0, pos: next.pos, dir: next.dir } : pts[k - 1];
    const f = next.tick === prev.tick ? 0 : (tc - prev.tick) / (next.tick - prev.tick);
    return { pos: prev.pos.clone().lerp(next.pos, f), dir: prev.dir.clone().lerp(next.dir, f), moving: tau > 2 && tau < last };
  };
  return { ticks, at };
}

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("snow_podium");
  const winner = await kit.player();
  const field = await kit.particles(["item_snowball", "snowflake"]);
  root.add(room.object, winner, field.object);
  const path = lap();
  const length = path.ticks / 20;
  const rng = seeded(13);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  // Snow-shovel particles live 8 / (0.2..1) ticks and fall at 0.03 a tick².
  const shovel = (at: THREE.Vector3, sx: number, sy: number, sz: number) => {
    for (let i = 0; i < 20; i++) {
      const p = v3(at.x + gauss() * sx, at.y + gauss() * sy, at.z + gauss() * sz);
      field.emit("item_snowball", p, v3(gauss() * 0.2, 0, gauss() * 0.2), 8 / (rng.next() * 0.8 + 0.2) / 20);
    }
  };
  return {
    object: root,
    length,
    still: 1.6,
    view: gameView(),
    bounds: box(-7, -2, -7, 7, 4, 7),
    update(t, dt) {
      const { pos, dir, moving } = path.at(t * 20);
      winner.position.copy(pos);
      winner.rotation.y = Math.atan2(dir.x, dir.z);
      // The client swings a moving player's limbs; it walks about 0.39 blocks a tick.
      stride(winner, moving ? t : 0, 13.3, moving ? 70 : 0);
      const tick = Math.floor(t * 20);
      const prev = Math.floor((t - dt) * 20);
      for (let k = prev + 1; k <= tick; k++) {
        shovel(pos.clone().add(v3(0, 1, 0)), 0.3, 1, 0.3);
        shovel(pos.clone().add(v3(0, 0.2, 0)), 0.6, 0.2, 0.6);
        // Downfall in an ice-plains biome: snow drifting down over the island.
        for (let i = 0; i < 3; i++) {
          field.emit("snowflake", v3(rng.range(-12, 12), rng.range(6, 9), rng.range(-10, 8)), v3(rng.range(-0.3, 0.3), -2.2, rng.range(-0.3, 0.3)), 3.5);
        }
      }
      field.update(dt);
    },
  };
};

export default build;
