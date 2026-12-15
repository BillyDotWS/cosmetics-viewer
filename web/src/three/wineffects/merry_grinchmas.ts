import * as THREE from "three";
import { TICK, box, lightning, loadRoom, npc, seeded, swing, v3, type Builder, type View } from "./lib";
import { eachTick, spray } from "./elite";

// LegacyEngine WinEffectMerryGrinchmas: pastes GrinchRoom (a snowy Whoville at midnight, snowing) and
// stands the winner on the hill at base+(0.5, -7, 23.5), the viewers at base+(0.5, -3, 1.5) looking at
// them, and up to 16 losers on the rooftops below, everyone facing the viewers. A red and green dust
// swirl closes in on the winner for 120 ticks (green glow from 80), then lightning: the winner is gone
// and the Grinch (a player with the Grinch skin) stands there, cackling. 20 ticks later he throws a
// present at the nearest loser every 4 ticks; each flies 8 ticks in a 2.5 high arc and blows up,
// taking the loser with it.

const GRINCH = "http://textures.minecraft.net/texture/ad154daddb3365bdd26f64d2fdb1bd6cd2557b2912c501514b579ed3d9bb16c0";
const PRESENT = "http://textures.minecraft.net/texture/e6c4ded057c28b15465dc436af822a3de68782e6c3828c32aaaa8f4b9239ec";

// The game's offsets are from the base block's corner; here the base block's centre is the origin.
const at = (x: number, y: number, z: number) => v3(x - 0.5, y, z - 0.5);
const SPOT = at(0.5, -7, 23.5);
const CAMERA = at(0.5, -3, 1.5);
const LOSERS = [
  [20.5, -14, 23.5], [21.5, -13, 34.5], [13.5, -15, 15.5], [16.5, -15, 26.5],
  [-9.5, -14, 18.5], [19.5, -15, 22.5], [23.5, -13, 36.5], [13.5, -16, 18.5],
  [9.5, -15, 13.5], [21.5, -13, 38.5], [-11.5, -14, 17.5], [14.5, -15, 28.5],
  [-8.5, -17, 17.5], [-9.5, -12, 20.5], [22.5, -14, 21.5], [-10.5, -17, 15.5],
].map(([x, y, z]) => at(x, y, z));

const GLOW = 80;
const STRIKE = 120;
const BARRAGE = STRIKE + 20;
const EVERY = 4;
const FLIGHT = 8;
const RED = "#d7263d";
const GREEN = "#3bb54a";
const GRINCH_GREEN = "#7ac142";

const build: Builder = async (kit) => {
  const root = new THREE.Group();
  const room = await loadRoom("grinch_room");
  const winner = await kit.player();
  const grinch = await kit.player(GRINCH).catch(() => kit.player());
  const losers = await Promise.all(LOSERS.map((_, i) => npc(kit, i)));
  const field = await kit.particles(["dust", "witch", "explosion", "cloud", "happy_villager", "firework", "snowflake"]);
  const bolt = lightning(SPOT, 8);
  root.add(room.object, winner, grinch, bolt.object, field.object);

  const yawTo = (p: THREE.Vector3) => Math.atan2(CAMERA.x - p.x, CAMERA.z - p.z);
  for (const m of [winner, grinch]) {
    m.position.copy(SPOT);
    m.rotation.y = yawTo(SPOT);
  }
  losers.forEach((l, i) => {
    l.position.copy(LOSERS[i]);
    l.rotation.y = yawTo(LOSERS[i]);
    root.add(l);
  });

  // nextLoser(): the nearest one not yet targeted.
  const order = LOSERS.map((p, i) => ({ i, d: p.distanceToSquared(SPOT) })).sort((a, b) => a.d - b.d).map((o) => o.i);
  const from = SPOT.clone().add(v3(0, 3.2, 0));
  const gifts = await Promise.all(
    order.map(async (target, k) => {
      const obj = await kit.skull(PRESENT).catch(() => kit.block("red_wool"));
      const holder = new THREE.Group();
      obj.scale.setScalar(0.62); // a small armour stand's helmet
      obj.position.y = -0.155;
      holder.add(obj);
      root.add(holder);
      return { holder, target, thrown: BARRAGE + k * EVERY, to: LOSERS[target].clone().add(v3(0, 1, 0)) };
    }),
  );
  const giftAt = (g: (typeof gifts)[number], step: number) => {
    const p = step / FLIGHT;
    return from.clone().lerp(g.to, p).add(v3(0, Math.sin(Math.PI * p) * 2.5, 0));
  };
  const last = gifts[gifts.length - 1].thrown + FLIGHT - 1;

  // The camera: the viewers' eye, looking from their feet at the winner's chest.
  const eye = CAMERA.clone().add(v3(0, 1.62, 0));
  const dir = SPOT.clone().add(v3(0, 1.2, 0)).sub(CAMERA);
  const view: View = { from: eye, at: eye.clone().add(dir), fov: 70 };

  const length = (last + 10) * TICK;
  return {
    object: root,
    length,
    still: 7.6,
    view,
    bounds: box(-14, -18, 2, 26, 6, 40),
    update(t, dt) {
      const f = t * 20;
      winner.visible = f < STRIKE;
      grinch.visible = f >= STRIKE;
      bolt.update(t, STRIKE * TICK);
      const throws = gifts.filter((g) => g.thrown <= f);
      swing(grinch, t, throws.length ? throws[throws.length - 1].thrown * TICK : -1);

      gifts.forEach((g) => {
        const step = f - g.thrown + 1; // flyGifts moves it to step 1 the tick it is thrown
        g.holder.visible = step >= 1 && step < FLIGHT;
        if (g.holder.visible) {
          g.holder.position.copy(giftAt(g, step));
          g.holder.rotation.y = yawTo(g.holder.position);
        }
        losers[g.target].visible = f < g.thrown + FLIGHT - 1;
      });

      eachTick(t, dt, (tick) => {
        const rng = seeded(1000 + tick);
        if (tick < STRIKE) {
          const progress = tick / STRIKE;
          const r = 1.6 - progress;
          const speed = 0.25 + progress * 0.35;
          for (let strand = 0; strand < 2; strand++) {
            for (let step = 0; step < 4; step++) {
              const a = tick * speed + strand * Math.PI + step * 0.35;
              const h = (tick * 0.06 + step * 0.55) % 2.4;
              field.emit("dust", SPOT.clone().add(v3(Math.cos(a) * r, h, Math.sin(a) * r)), v3(), 0.8, strand === 0 ? RED : GREEN);
            }
          }
          if (tick % 6 === 0) spray(field, rng, "witch", SPOT.clone().add(v3(0, 1, 0)), 4, v3(0.8, 0.8, 0.8));
        }
        if (tick >= GLOW && tick < STRIKE) {
          for (let i = 0; i < 14; i++) {
            field.emit("dust", SPOT.clone().add(v3(rng.range(-0.25, 0.25), 1 + rng.range(-0.6, 0.6), rng.range(-0.25, 0.25))), v3(), 0.8, GRINCH_GREEN);
          }
        }
        if (tick === STRIKE) {
          spray(field, rng, "explosion", SPOT.clone().add(v3(0, 1, 0)), 2, v3(0.3, 0.3, 0.3), 0, undefined, 0.4);
          spray(field, rng, "cloud", SPOT.clone().add(v3(0, 0.5, 0)), 40, v3(1.2, 0.5, 1.2), 0.05);
        }
        if (tick > STRIKE && tick % 10 === 0) spray(field, rng, "happy_villager", SPOT.clone().add(v3(0, 1.2, 0)), 6, v3(0.6, 0.8, 0.6));
        for (const g of gifts) {
          if (tick !== g.thrown + FLIGHT - 1) continue;
          spray(field, rng, "explosion", g.to, 3, v3(0.3, 0.3, 0.3), 0, undefined, 0.4);
          spray(field, rng, "firework", g.to, 20, v3(0.4, 0.4, 0.4), 0.08);
          for (let i = 0; i < 20; i++) {
            field.emit("dust", g.to.clone().add(v3(rng.range(-0.6, 0.6), rng.range(-0.6, 0.6), rng.range(-0.6, 0.6))), v3(), 0.8, i % 2 === 0 ? RED : GREEN);
          }
        }
        // setPlayerWeather(DOWNFALL) over the Ice Plains biome the room is set to: snowfall.
        for (let i = 0; i < 6; i++) {
          const p = v3(rng.range(-16, 16), rng.range(-6, 8), rng.range(4, 34));
          field.emit("snowflake", p, v3(rng.range(-0.3, 0.3), -2.2, rng.range(-0.3, 0.3)), 4);
        }
      });
      field.update(dt);
    },
  };
};

export default build;
