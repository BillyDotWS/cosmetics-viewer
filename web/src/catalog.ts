export interface Visual {
  icon?: string;
  description?: string[];
  skull?: string;
  skullFrames?: string[];
  banner?: { base?: string; patterns?: Array<{ pattern: string; color: string }> };
  entity?: string;
  variant?: string;
  skin?: string;
  block?: string;
  particles?: string[];
  shape?: string;
  dust?: string[];
  armor?: { slot: string; material?: string; color?: string; set?: string };
  title?: { text: string; colors?: string[]; frames?: string[] };
  image?: Array<Array<string | null>>;
  items?: string[];
  /** Mineplex's own Blockbench model, served from /models/<name>.json. */
  model?: string;
}

export interface Cosmetic {
  id: string;
  name: string;
  category: string;
  rarity: string;
  consumable: boolean;
  source: string | null;
  defaultUnlocked: boolean;
  visual?: Visual;
}

export interface Catalog {
  categories: Array<{ key: string; label: string }>;
  rarities: Array<{ key: string; label: string }>;
  cosmetics: Cosmetic[];
  ownerCounts: Record<string, number>;
  countsUpdatedAt: string | null;
}

export interface OwnedEntry {
  id: string;
  at: string;
  equipped: boolean;
  amount: number | null;
}

export interface Player {
  uuid: string;
  name: string;
  rank: string | null;
  platform: string | null;
  firstLogin: string | null;
  lastSeen: string | null;
  /** Texture hash of the player's Java skin, when Mojang has one. */
  skin: string | null;
  owned: OwnedEntry[];
}

export interface OwnersPage {
  page: number;
  perPage: number;
  total: number;
  /** Owners dated on the first day of records; null while the server is still counting. */
  firstDay: number | null;
  entries: Array<{ rank: number; acquiredAt: string; uuid: string; name: string | null }>;
}

export interface Position {
  owned: boolean;
  rank?: number;
  at?: string;
  total?: number;
}

export interface ChestPage {
  page: number;
  entries: Array<{ type: string; at: string; rewards: Array<{ id: string; duplicate: boolean }> }>;
}

export class NotFound extends Error {}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (res.status === 404) throw new NotFound(path);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json() as Promise<T>;
}

let catalogPromise: Promise<Catalog> | null = null;
export const api = {
  catalog: () => (catalogPromise ??= get<Catalog>("/api/catalog")),
  owners: (id: string, page: number) => get<OwnersPage>(`/api/cosmetics/${encodeURIComponent(id)}/owners?page=${page}`),
  player: (name: string) => get<Player>(`/api/players/${encodeURIComponent(name)}`),
  position: (name: string, id: string) => get<Position>(`/api/players/${encodeURIComponent(name)}/position/${encodeURIComponent(id)}`),
  chests: (name: string, page = 1) => get<ChestPage>(`/api/players/${encodeURIComponent(name)}/chests?page=${page}`),
};

// The game's rarity chat colours, darkened where needed to read on white paper.
export const RARITY: Record<string, { label: string; ink: string; game: string }> = {
  TRACKS: { label: "Tracks", ink: "#5f6a66", game: "#ffffff" },
  COMMON: { label: "Common", ink: "#4b5551", game: "#ffffff" },
  UNCOMMON: { label: "Uncommon", ink: "#087274", game: "#55ffff" },
  RARE: { label: "Rare", ink: "#a13cae", game: "#ff55ff" },
  LEGENDARY: { label: "Legendary", ink: "#a64800", game: "#ffaa00" },
  SPECIAL: { label: "Special", ink: "#6e6400", game: "#ffff55" },
};

export const RARITY_ORDER = ["COMMON", "UNCOMMON", "RARE", "LEGENDARY", "SPECIAL", "TRACKS"];

const nf = new Intl.NumberFormat("en-GB");
export const fmt = (n: number) => nf.format(n);

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return fmt(n) + (s[(v - 20) % 10] || s[v] || s[0]);
}

const df = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dtf = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const date = (iso: string) => df.format(new Date(iso));
/** The day Mineplex's acquisition records begin: nothing in the API is dated earlier. */
export const RECORDS_BEGIN = "2026-06-12";

export const dateTime = (iso: string) => dtf.format(new Date(iso)).replace(", ", " at ");

const tf = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
export const time = (iso: string) => tf.format(new Date(iso));

export function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** Singular name for a category, used in "a Mount", "this Morph". */
export const CATEGORY_SINGULAR: Record<string, string> = {
  GADGET_ITEM: "Gadget",
  GADGET_MORPH: "Morph",
  GADGET_PARTICLE: "Particle",
  GADGET_MUSIC_DISC: "Music disc",
  GADGET_COSTUME: "Costume piece",
  GADGET_DOUBLE_JUMP: "Leap effect",
  GADGET_ARROW_TRAIL: "Arrow trail",
  GADGET_DEATH: "Death effect",
  GADGET_HAT: "Hat",
  GADGET_TAUNT: "Taunt",
  GADGET_WIN_EFFECT: "Win effect",
  GADGET_BALLOON: "Balloon",
  GADGET_KIT_SELECTOR: "Kit selector",
  GADGET_FLAG: "Flag",
  GADGET_MOUNT: "Mount",
  GADGET_COMPANION: "Companion",
  GADGET_WEAPON_NAME: "Weapon name",
  GADGET_LEVEL_PREFIX: "Level prefix",
  GADGET_DIVINE_SYMBOL: "Divine symbol",
  GADGET_MISC: "Miscellaneous",
  TITLE: "Title",
  PET: "Pet",
};

/** Category display order in the album: the things people show off first. */
export const CATEGORY_ORDER = [
  "GADGET_MOUNT", "PET", "GADGET_COMPANION", "GADGET_MORPH", "GADGET_PARTICLE", "GADGET_HAT", "GADGET_COSTUME",
  "GADGET_BALLOON", "GADGET_ITEM", "GADGET_WIN_EFFECT", "GADGET_DEATH", "GADGET_DOUBLE_JUMP",
  "GADGET_ARROW_TRAIL", "GADGET_TAUNT", "GADGET_FLAG", "GADGET_MUSIC_DISC", "GADGET_KIT_SELECTOR",
  "GADGET_WEAPON_NAME", "GADGET_LEVEL_PREFIX", "GADGET_DIVINE_SYMBOL", "TITLE", "GADGET_MISC",
];
