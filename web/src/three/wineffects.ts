/**
 * Win effects as short looping scenes, after LegacyEngine's and Flint's classes. Each effect is
 * its own module under ./wineffects, loaded when it is first shown.
 */
import type { Kit, WinScene } from "./wineffects/lib";

export type { Kit, WinScene } from "./wineffects/lib";

const EFFECTS: Record<string, () => Promise<{ default: (kit: Kit) => Promise<WinScene> }>> = {
  wineffect_rise_of_the_dead: () => import("./wineffects/rise_of_the_dead"),
  wineffect_castle_triumph: () => import("./wineffects/castle_triumph"),
  wineffect_podium: () => import("./wineffects/podium"),
  wineffect_mineplex_logo: () => import("./wineffects/mineplex_logo"),
  wineffect_mr_punchman: () => import("./wineffects/mr_punchman"),
  wineffect_flames: () => import("./wineffects/flames"),
  wineffect_snow_trail: () => import("./wineffects/snow_trail"),
  wineffect_hype_train: () => import("./wineffects/hype_train"),
  wineffect_baby_chicken: () => import("./wineffects/baby_chicken"),
  wineffect_lightning_strike: () => import("./wineffects/lightning_strike"),
  wineffect_rise_of_the_elder_guardian: () => import("./wineffects/rise_of_the_elder_guardian"),
  wineffect_lava_trap: () => import("./wineffects/lava_trap"),
  wineffect_earthquake: () => import("./wineffects/earthquake"),
  wineffect_party_animal: () => import("./wineffects/party_animal"),
  wineffect_merry_grinchmas: () => import("./wineffects/merry_grinchmas"),
  wineffect_ejected: () => import("./wineffects/ejected"),
  wineffect_elite: () => import("./wineffects/elite"),
  wineffect_divine: () => import("./wineffects/divine"),
  wineffect_mythic: () => import("./wineffects/mythic"),
  wineffect_celestial: () => import("./wineffects/celestial"),
};

export async function winScene(id: string, kit: Kit): Promise<WinScene | null> {
  const load = EFFECTS[id];
  return load ? (await load()).default(kit) : null;
}
