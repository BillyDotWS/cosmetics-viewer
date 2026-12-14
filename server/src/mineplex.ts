// Thin client for the Mineplex Public API (https://api.mineplex.com).
// Every call carries the server's key; the browser never sees it.

const BASE = process.env.MINEPLEX_API_URL ?? "https://api.mineplex.com";
const KEY = process.env.MINEPLEX_API_KEY ?? "";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// The API is shared with the game network, so keep our footprint small.
const MAX_IN_FLIGHT = 6;
let inFlight = 0;
const waiting: Array<() => void> = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => waiting.push(resolve));
  inFlight++;
  try {
    return await work();
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

async function get<T>(path: string): Promise<T> {
  return slot(async () => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(BASE + path, {
        headers: { "X-API-Key": KEY, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status >= 500 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      let message = res.statusText;
      try {
        const body = (await res.json()) as { details?: { message?: string } };
        message = body.details?.message ?? message;
      } catch {
        // body was not JSON
      }
      throw new ApiError(res.status, message);
    }
  });
}

export interface PlayerMeta {
  identifier: string;
  name: string;
  permissionGroups?: string[];
  primaryGroup?: string;
  platform?: string;
  firstLogin?: string;
  lastLogout?: string;
}

export interface OwnedCosmetic {
  identifier: string;
  timeFirstEarned: string;
  amount?: number | null;
  lastUsed?: string;
  currentlyActive: boolean;
}

interface InventoryPage {
  totalEntries: number;
  cosmetics: OwnedCosmetic[];
}

export interface AcquisitionPage {
  cosmeticIdentifier: string;
  page: number;
  perPage: number;
  totalEntries: number;
  entries: Array<{ rank: number; playerIdentifier: string; acquiredAt: string }>;
}

export interface AcquisitionPosition {
  rank: number;
  acquiredAt: string;
  totalEntries: number;
}

export interface ChestOpenPage {
  entries: Array<{
    identifier: string;
    treasureType: string;
    openedAt: string;
    rewards: Array<{ cosmeticIdentifier: string; cosmeticName: string; rarity: string; duplicate: boolean }>;
  }>;
  totalEntries?: number;
}

const enc = encodeURIComponent;

export const api = {
  player: (nameOrUuid: string) => get<PlayerMeta>(`/v1/players/${enc(nameOrUuid)}`),

  async inventory(uuid: string): Promise<OwnedCosmetic[]> {
    const perPage = 200;
    const first = await get<InventoryPage>(`/v1/cosmetics/players/${enc(uuid)}?page=1&perPage=${perPage}`);
    const pages = Math.ceil(first.totalEntries / perPage);
    const rest = await Promise.all(
      Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
        get<InventoryPage>(`/v1/cosmetics/players/${enc(uuid)}?page=${i + 2}&perPage=${perPage}`),
      ),
    );
    return [first, ...rest].flatMap((p) => p.cosmetics);
  },

  acquisitions: (cosmeticId: string, page: number, perPage: number) =>
    get<AcquisitionPage>(`/v1/cosmetics/${enc(cosmeticId)}/acquisition-order?page=${page}&perPage=${perPage}`),

  position: (cosmeticId: string, uuid: string) =>
    get<AcquisitionPosition>(`/v1/cosmetics/${enc(cosmeticId)}/acquisition-order/players/${enc(uuid)}/position`),

  chestOpens: (uuid: string, page: number, perPage: number) =>
    get<ChestOpenPage>(`/v1/cosmetics/players/${enc(uuid)}/chest-opens?page=${page}&perPage=${perPage}`),
};
