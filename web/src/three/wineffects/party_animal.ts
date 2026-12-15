import * as THREE from "three";
import { Fireworks, billboard, box, face, gameView, loadRoom, seeded, v3, type Builder } from "./lib";

// LegacyEngine's WinEffectPartyAnimal, on CakePodium (a giant iced cake with strawberries on top).
// The winner is an NPC standing still on the base (no gravity, so it never counts as grounded and
// never hops). Twenty pigs, sheep, chickens and cows stand on a circle of radius 6 round it
// (UtilShapes.getPointsInCircle, from due east turning towards south), each a block higher if its
// point is inside a block, facing the winner, vegetated; the first ones carry the other players'
// names in yellow. Every FASTER update (250 ms, every fifth tick) each animal on the ground has a 30%
// chance to hop (velocity 0.3 + randomLegacy(0.2, 0.5) up), and half of those also launch a power-2
// firework of a random colour (any type; drawn as a ball) from where they stand. The viewers stand where
// WinEffectGadget.teleport() puts them. The loop is 6 s of the 12, made seamless.

const ANIMALS = 20;
const KINDS = ["pig", "sheep", "chicken", "cow"];
const LOOP = 120; // ticks
const FASTER = 5;
const NAMES = ["Kai", "Noor", "Efe", "Zuri", "Sunny"];

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("cake_podium");
  const winner = await kit.player();
  const field = await kit.particles(["spark", "flash"]);
  const fireworks = new Fireworks(field);
  root.add(room.object, winner, field.object);
  const rng = seeded(41);

  const spots = Array.from({ length: ANIMALS }, (_, i) => {
    const a = ((2 * Math.PI) / ANIMALS) * i;
    const p = v3(6 * Math.cos(a), 0, 6 * Math.sin(a));
    if (room.state(p.x, 0, p.z) !== "minecraft:air") p.y += 1;
    p.y = room.floorAt(p.x, p.z, p.y, 4);
    return p;
  });
  const kinds = spots.map(() => rng.pick(KINDS));
  const animals = await Promise.all(kinds.map((k) => kit.mob(k)));
  const tags = await Promise.all(NAMES.map((n) => kit.text(n, ["yellow"])));
  animals.forEach((a, i) => {
    if (!a) return;
    a.position.copy(spots[i]);
    face(a, -spots[i].x, -spots[i].z);
    root.add(a);
  });
  const tagged = tags.map((tag, i) => {
    root.add(tag);
    const a = animals[i];
    return { tag, i, top: a ? new THREE.Box3().setFromObject(a).max.y - spots[i].y + 0.35 : 1.2 };
  });

  // Hops run tick by tick (move, then motY -= 0.08, × 0.98; a falling chicken also × 0.6). The random
  // draws repeat every loop, and the run goes round until each animal's start matches its end.
  const draws = spots.map(() => Array.from({ length: LOOP / FASTER }, () => ({ r: rng.next(), vy: 0.3 + (-Math.floor(rng.next() * 20) + Math.floor(rng.next() * 50)) / 100, color: new THREE.Color(Math.floor(rng.next() * 256) / 255, Math.floor(rng.next() * 256) / 255, Math.floor(rng.next() * 256) / 255).getStyle(), life: 30 + Math.floor(rng.next() * 6) + Math.floor(rng.next() * 7) })));
  const heights: number[][] = [];
  const launches: Array<{ tick: number; at: THREE.Vector3; color: string; life: number }> = [];
  spots.forEach((s, i) => {
    let y = 0;
    let vy = 0;
    let grounded = true;
    const chicken = kinds[i] === "chicken";
    let run: number[] = [];
    for (let lap = 0; lap < 6; lap++) {
      const startY = y;
      const startV = vy;
      run = [];
      const fired: typeof launches = [];
      for (let k = 0; k < LOOP; k++) {
        if (k % FASTER === 0) {
          const d = draws[i][k / FASTER];
          if (d.r <= 0.3 && grounded) {
            vy = d.vy;
            if (d.r < 0.15) fired.push({ tick: k, at: s.clone().add(v3(0, y, 0)), color: d.color, life: d.life });
          }
        }
        run.push(y);
        y += vy;
        grounded = false;
        if (y <= 0) {
          y = 0;
          vy = 0;
          grounded = true;
        } else {
          vy = (vy - 0.08) * 0.98;
          if (chicken && vy < 0) vy *= 0.6;
        }
      }
      if (lap >= 2 && Math.abs(y - startY) < 1e-9 && Math.abs(vy - startV) < 1e-9) {
        launches.push(...fired);
        break;
      }
      if (lap === 5) launches.push(...fired);
    }
    heights.push(run);
  });

  // Rockets climb 0.05 + 0.04 a tick more each tick until their lifetime is up, then burst. Ones
  // launched late in the loop are also launched a loop earlier, so they burst after the wrap.
  const length = LOOP / 20;
  for (const l of launches) {
    const n = l.life;
    const height = 0.05 * n + 0.02 * n * (n + 1);
    for (const shift of [0, -LOOP]) {
      if (shift && l.tick + n < LOOP) continue;
      fireworks.launch((l.tick + shift) / 20, l.at, l.color, height, n / 20);
    }
  }
  return {
    object: root,
    length,
    still: 2.6,
    view: gameView(),
    bounds: box(-8, -1, -8, 8, 8, 8),
    update(t, dt) {
      const f = t * 20;
      const k = Math.floor(f);
      animals.forEach((a, i) => {
        if (!a) return;
        const h = heights[i];
        const y0 = h[k % LOOP];
        const y1 = h[(k + 1) % LOOP];
        a.position.y = spots[i].y + y0 + (y1 - y0) * (f - k);
      });
      for (const { tag, i, top } of tagged) {
        tag.position.copy(animals[i]?.position ?? spots[i]).add(v3(0, top, 0));
        billboard(tag);
      }
      fireworks.update(t, dt);
      field.update(dt);
    },
  };
};

export default build;
