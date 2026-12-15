import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { api, ApiError, type AcquisitionPage, type PlayerMeta } from "./mineplex.js";
import { load, Memo, save } from "./store.js";

interface CatalogItem {
  id: string;
  name: string;
  category: string;
  rarity: string;
}

const catalogPath = process.env.CATALOG_PATH ?? "../data/catalog.json";
const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as { cosmetics: CatalogItem[] };
const known = new Map(catalog.cosmetics.map((c) => [c.id, c]));

// Owner counts: one request per cosmetic, refreshed in the background.

const COUNTS_EVERY_MS = 30 * 60_000;
let counts = load<{ updatedAt: string | null; counts: Record<string, number> }>("counts.json", {
  updatedAt: null,
  counts: {},
});

async function refreshCounts(): Promise<void> {
  const next: Record<string, number> = { ...counts.counts };
  let failed = 0;
  for (const item of catalog.cosmetics) {
    try {
      next[item.id] = (await api.acquisitions(item.id, 1, 1)).totalEntries;
    } catch {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  counts = { updatedAt: new Date().toISOString(), counts: next };
  save("counts.json", counts);
  console.log(`owner counts refreshed (${catalog.cosmetics.length - failed} ok, ${failed} failed)`);
}

function scheduleCounts(): void {
  const age = counts.updatedAt ? Date.now() - Date.parse(counts.updatedAt) : Infinity;
  const wait = Math.max(0, COUNTS_EVERY_MS - age);
  setTimeout(() => {
    refreshCounts()
      .catch((e) => console.error("owner count refresh failed", e))
      .finally(scheduleCounts);
  }, wait);
}

// Player names: acquisition lists only carry UUIDs.

const NAME_TTL_MS = 3 * 24 * 3600_000;
const names = load<Record<string, [string, number]>>("names.json", {});
let namesDirty = false;
setInterval(() => {
  if (namesDirty) {
    namesDirty = false;
    save("names.json", names);
  }
}, 30_000).unref();

const playerMemo = new Memo<PlayerMeta>(5 * 60_000);

function player(nameOrUuid: string): Promise<PlayerMeta> {
  return playerMemo.get(nameOrUuid.toLowerCase(), async () => {
    const meta = await api.player(nameOrUuid);
    names[meta.identifier] = [meta.name, Date.now()];
    namesDirty = true;
    return meta;
  });
}

async function nameOf(uuid: string): Promise<string | null> {
  const hit = names[uuid];
  if (hit && Date.now() - hit[1] < NAME_TTL_MS) return hit[0];
  try {
    return (await player(uuid)).name;
  } catch {
    return hit?.[0] ?? null;
  }
}



const app = new Hono();

const acquisitionMemo = new Memo<AcquisitionPage>(10 * 60_000);
const inventoryMemo = new Memo<Awaited<ReturnType<typeof api.inventory>>>(2 * 60_000);

app.onError((err, c) => {
  if (err instanceof ApiError) {
    const status = err.status === 404 || err.status === 400 ? 404 : 502;
    return c.json({ error: status === 404 ? "not_found" : "upstream", message: err.message }, status);
  }
  console.error(err);
  return c.json({ error: "internal" }, 500);
});

app.use("/api/*", async (c, next) => {
  await next();
  if (c.res.status === 200 && !c.res.headers.has("Cache-Control")) {
    c.header("Cache-Control", "public, max-age=60");
  }
});

app.get("/api/catalog", (c) => {
  c.header("Cache-Control", "public, max-age=300");
  return c.json({ ...catalog, ownerCounts: counts.counts, countsUpdatedAt: counts.updatedAt });
});

// How many owners are dated on the first day of records, found by binary search over the
// acquisition order (one entry per request). It never changes, so it is kept for a day.
const RECORDS_NEXT_DAY = "2026-06-13";
const firstDayMemo = new Memo<number>(24 * 3600_000, 1000);
const firstDayDone = new Map<string, number>();
async function firstDay(id: string, total: number): Promise<number | null> {
  if (firstDayDone.has(id)) return firstDayDone.get(id)!;
  const counting = firstDayMemo
    .get(id, async () => {
      let lo = 0;
      let hi = total;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const at = (await api.acquisitions(id, mid + 1, 1)).entries[0]?.acquiredAt ?? "9999";
        if (at < RECORDS_NEXT_DAY) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    })
    .then((n) => {
      firstDayDone.set(id, n);
      return n;
    })
    .catch(() => null);
  // Wait a moment so the first visit usually gets the count; otherwise it arrives next time.
  return Promise.race([counting, new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
}

app.get("/api/cosmetics/:id/owners", async (c) => {
  const id = c.req.param("id");
  if (!known.has(id)) return c.json({ error: "not_found" }, 404);
  const page = Math.max(1, Number(c.req.query("page")) || 1);
  const perPage = 25;
  const data = await acquisitionMemo.get(`${id}:${page}`, () => api.acquisitions(id, page, perPage));
  const entries = await Promise.all(
    data.entries.map(async (e) => ({
      rank: e.rank,
      acquiredAt: e.acquiredAt,
      uuid: e.playerIdentifier,
      name: await nameOf(e.playerIdentifier),
    })),
  );
  return c.json({ page, perPage, total: data.totalEntries, firstDay: await firstDay(id, data.totalEntries), entries });
});

// Skin texture hashes from Mojang's public profile service, for drawing the player on their vault.
// Bedrock players and lookups that fail simply get no skin; the page draws the default one.
const skinHashes = new Memo<string | null>(6 * 3600_000, 2000);
function skinHash(uuid: string): Promise<string | null> {
  return skinHashes.get(uuid, async () => {
    try {
      const res = await fetch(`https://sessionserver.mojang.com/session/minecraft/profile/${uuid.replace(/-/g, "")}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return null;
      const profile = (await res.json()) as { properties?: { name: string; value: string }[] };
      const textures = profile.properties?.find((p) => p.name === "textures")?.value;
      if (!textures) return null;
      const url: string | undefined = JSON.parse(Buffer.from(textures, "base64").toString("utf8")).textures?.SKIN?.url;
      return url?.split("/").pop() ?? null;
    } catch {
      return null;
    }
  });
}

app.get("/api/players/:name", async (c) => {
  const meta = await player(c.req.param("name"));
  const [owned, skin] = await Promise.all([
    inventoryMemo.get(meta.identifier, () => api.inventory(meta.identifier)),
    meta.platform === "BEDROCK" ? Promise.resolve(null) : skinHash(meta.identifier),
  ]);
  const visible = owned.filter((o) => known.has(o.identifier));
  return c.json({
    uuid: meta.identifier,
    name: meta.name,
    rank: meta.primaryGroup ?? null,
    platform: meta.platform ?? null,
    firstLogin: meta.firstLogin ?? null,
    lastSeen: meta.lastLogout ?? null,
    skin,
    owned: visible.map((o) => ({
      id: o.identifier,
      at: o.timeFirstEarned,
      equipped: o.currentlyActive,
      amount: o.amount ?? null,
    })),
  });
});

app.get("/api/players/:name/position/:id", async (c) => {
  const id = c.req.param("id");
  if (!known.has(id)) return c.json({ error: "not_found" }, 404);
  const meta = await player(c.req.param("name"));
  try {
    const pos = await api.position(id, meta.identifier);
    return c.json({ owned: true, rank: pos.rank, at: pos.acquiredAt, total: pos.totalEntries });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return c.json({ owned: false });
    throw err;
  }
});

app.get("/api/players/:name/chests", async (c) => {
  const meta = await player(c.req.param("name"));
  const page = Math.max(1, Number(c.req.query("page")) || 1);
  const data = await api.chestOpens(meta.identifier, page, 20);
  return c.json({
    page,
    entries: data.entries.map((e) => ({
      type: e.treasureType,
      at: e.openedAt,
      rewards: e.rewards
        .filter((r) => known.has(r.cosmeticIdentifier))
        .map((r) => ({ id: r.cosmeticIdentifier, duplicate: r.duplicate })),
    })),
  });
});

// Skull and skin textures. textures.minecraft.net sends no CORS headers, so WebGL cannot
// read them directly. Hashes are content addresses, so a cached copy never goes stale.
const skins = new Memo<ArrayBuffer>(24 * 3600_000, 500);
app.get("/api/skin/:hash", async (c) => {
  const hash = c.req.param("hash");
  if (!/^[0-9a-f]{20,80}$/.test(hash)) return c.json({ error: "not_found" }, 404);
  const png = await skins.get(hash, async () => {
    const res = await fetch(`https://textures.minecraft.net/texture/${hash}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ApiError(res.status, "skin fetch failed");
    return res.arrayBuffer();
  });
  return c.body(png, 200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" });
});

app.get("/healthz", (c) => c.text("ok"));

// The built web app.

const webRoot = process.env.WEB_ROOT ?? "../web/dist";
app.use("/assets/*", async (c, next) => {
  await next();
  if (c.res.status === 200) c.header("Cache-Control", "public, max-age=31536000, immutable");
});
// Game models and textures keep their names across builds: revalidate them (a cheap 304), or
// browsers guess a lifetime from Last-Modified and keep showing a model after it is fixed.
app.use("/mc/*", async (c, next) => {
  await next();
  if (c.res.status === 200) c.header("Cache-Control", "no-cache");
});
app.use("/models/*", async (c, next) => {
  await next();
  if (c.res.status === 200) c.header("Cache-Control", "no-cache");
});
app.use("/*", serveStatic({ root: webRoot }));
const shell = () => readFileSync(`${webRoot}/index.html`, "utf8");
app.get("*", (c) => c.html(shell()));

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port }, () => console.log(`listening on :${port}`));
scheduleCounts();
