import * as THREE from "three";
import { box, gameView, loadRoom, seeded, stride, v3, type Builder } from "./lib";

// LegacyEngine's WinEffectFlames, on FlamesPodium (a floating nether island ringed with nether brick
// slabs). The winner is an NPC that an AnimatorEntity teleports round a circle of radius 3 about the
// base, starting due south of it (nearest the viewers) heading east: 25 points π/12 apart, one every
// 2 ticks, repeating (each lap is 52 ticks: it rests 3 ticks at the start, then 48 ticks of walking).
// Every FASTEST update (125 ms, so every third tick) 50 flame particles burst from its feet at speed
// 0.1. The viewers stand where WinEffectGadget.teleport() puts them. The loop is one lap.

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
  const room = await loadRoom("flames_podium");
  const winner = await kit.player();
  const field = await kit.particles(["flame"]);
  root.add(room.object, winner, field.object);
  const path = lap();
  const length = path.ticks / 20;
  const rng = seeded(9);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const place = (t: number) => {
    const { pos, dir, moving } = path.at(t * 20);
    winner.position.copy(pos);
    winner.rotation.y = Math.atan2(dir.x, dir.z);
    // The client swings a moving player's limbs; it walks about 0.39 blocks a tick.
    stride(winner, moving ? t : 0, 13.3, moving ? 70 : 0);
    return pos;
  };
  return {
    object: root,
    length,
    still: 0.8,
    view: gameView(),
    bounds: box(-7, -2, -7, 7, 3, 7),
    update(t, dt) {
      const pos = place(t);
      const tick = Math.floor(t * 20);
      const prev = Math.floor((t - dt) * 20);
      for (let k = prev + 1; k <= tick; k++) {
        if (((k % path.ticks) + path.ticks) % path.ticks % 3 !== 0) continue;
        // 50 flames from the feet, velocity Gaussian × 0.1 a tick, slowing by 0.96 a tick (≈1.4 blocks out).
        for (let i = 0; i < 50; i++) {
          const life = (8 / (rng.next() * 0.8 + 0.2) + 4) / 20;
          field.emit("flame", pos, v3(gauss(), gauss(), gauss()).multiplyScalar(1.4 / Math.max(0.6, life)), Math.min(life, 1.4));
        }
      }
      field.update(dt);
    },
  };
};

export default build;
