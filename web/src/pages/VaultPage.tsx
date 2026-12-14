import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Album, groupByCategory } from "../components/Album";
import { applyFilters, Filters, initialFilters } from "../components/Filters";
import { PlayerSearch } from "../components/PlayerSearch";
import { Still } from "../components/Still";
import { ago, api, date, dateTime, fmt, NotFound, RARITY, RECORDS_BEGIN, type Catalog, type ChestPage, type Player } from "../catalog";
import { setMe, useMe } from "../me";

const CHEST_NAMES: Record<string, string> = {
  OLD: "Old chest",
  ANCIENT: "Ancient chest",
  MYTHICAL: "Mythical chest",
  ILLUMINATED: "Illuminated chest",
  OMEGA: "Omega chest",
  MINESTRIKE: "Minestrike chest",
};
const chestName = (t: string) => CHEST_NAMES[t] ?? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, " ") + " chest";

export function VaultPage({ catalog }: { catalog: Catalog }) {
  const { name = "" } = useParams();
  const me = useMe();
  const [player, setPlayer] = useState<Player | null>(null);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [ownedChoice, setOwnedOnly] = useState<boolean | null>(null);
  const [params] = useSearchParams();
  const tab = params.get("view") === "chests" ? "chests" : "album";

  useEffect(() => {
    let live = true;
    setPlayer(null);
    setError(null);
    api
      .player(name)
      .then((p) => live && setPlayer(p))
      .catch((e) => live && setError(e instanceof NotFound ? "missing" : "failed"));
    return () => {
      live = false;
    };
  }, [name]);

  useEffect(() => {
    document.title = `${player?.name ?? name}'s vault, Mineplex cosmetics`;
  }, [player, name]);

  const owned = useMemo(() => new Map((player?.owned ?? []).map((o) => [o.id, o])), [player]);
  // Start on what the player owns, unless they own nothing yet.
  const ownedOnly = ownedChoice ?? owned.size > 0;
  const items = useMemo(() => applyFilters(catalog, filters), [catalog, filters]);
  const byId = useMemo(() => new Map(catalog.cosmetics.map((c) => [c.id, c])), [catalog]);

  if (error) {
    return (
      <main className="sheet notice">
        <h1>{error === "missing" ? `No player called ${name}` : "This vault didn't load"}</h1>
        <p>
          {error === "missing"
            ? "Check the spelling. Names are matched exactly, and players who changed their name show up under the new one."
            : "The Mineplex API didn't answer in time. Reload the page to try again."}
        </p>
        {error === "missing" && <PlayerSearch key={name} id="retry-search" initial={name} autoFocus className="player-search retry" />}
        <p>
          <Link to="/">Browse the catalogue instead</Link>
        </p>
      </main>
    );
  }

  if (!player) {
    return (
      <main className="sheet" aria-busy="true">
        <div className="vault-head skeleton" />
      </main>
    );
  }

  const total = catalog.cosmetics.length;
  const latest = [...player.owned].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  const contents = groupByCategory(catalog, catalog.cosmetics);
  const isMe = me?.toLowerCase() === player.name.toLowerCase();

  return (
    <main className="sheet">
      <header className="vault-head">
        <div className="vault-id">
          <div className="vault-name">
            <span className="mount portrait">
              <Still item={portrait(player)} />
            </span>
            <h1>{player.name}</h1>
          </div>
          <p className="vault-facts">
            {player.rank && <span className="rank">{player.rank}</span>}
            {player.firstLogin && (
              <span>
                {player.firstLogin.slice(0, 10) <= RECORDS_BEGIN ? "On record since" : "First joined"} {date(player.firstLogin)}
              </span>
            )}
            {player.lastSeen && <span>Last seen {ago(player.lastSeen)}</span>}
          </p>
          <p className="vault-total">
            <strong>{fmt(player.owned.length)}</strong> of {fmt(total)} cosmetics{" "}
            <span className="pct">{Math.round((player.owned.length / total) * 100)}%</span>
          </p>
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${(player.owned.length / total) * 100}%` }} />
          </div>
          {player.owned.some((o) => o.at.slice(0, 10) === RECORDS_BEGIN) && (
            <p className="records-note">Mineplex's records begin on {date(`${RECORDS_BEGIN}T12:00:00Z`)}.</p>
          )}
          <button
            type="button"
            className="quiet"
            title={isMe ? "Remove the My vault link from the header" : "Adds a My vault link to the header"}
            onClick={() => setMe(isMe ? null : player.name)}
          >
            {isMe ? "This isn't me" : "This is me"}
          </button>
          {latest.length > 0 && (
            <section className="latest" aria-labelledby="latest-h">
              <h2 id="latest-h">Latest additions</h2>
              <ul>
                {latest.map((o) => {
                  const item = byId.get(o.id);
                  if (!item) return null;
                  return (
                    <li key={o.id} style={{ "--rarity": RARITY[item.rarity]?.ink } as React.CSSProperties}>
                      <Link to={`/c/${item.id}`}>
                        <span className="mount small">
                          <Still item={item} />
                        </span>
                        <span className="latest-text">
                          <span className="space-name">{item.name}</span>
                          <span className="space-meta">{ago(o.at)}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>

        <nav className="contents" aria-label="Album contents">
          <h2 className="visually-hidden">Contents</h2>
          <ol>
            {contents.map((g) => {
              const have = g.items.filter((i) => owned.has(i.id)).length;
              return (
                <li key={g.key}>
                  <Link to={`/p/${encodeURIComponent(player.name)}#${g.key.toLowerCase()}`}>
                    <span>{g.label}</span>
                    <span className="dots" aria-hidden="true" />
                    <span className="num">
                      {have}/{g.items.length}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      <nav className="tabs" aria-label="Vault views">
        <Link to={`/p/${encodeURIComponent(player.name)}`} replace aria-current={tab === "album" ? "page" : undefined}>
          Album
        </Link>
        <Link to={`/p/${encodeURIComponent(player.name)}?view=chests`} replace aria-current={tab === "chests" ? "page" : undefined}>
          Chest openings
        </Link>
      </nav>

      {tab === "album" ? (
        <>
          <Filters value={filters} onChange={setFilters} shown={ownedOnly ? items.filter((i) => owned.has(i.id)).length : items.length} total={catalog.cosmetics.length}>
            <label className="toggle">
              <input type="checkbox" checked={ownedOnly} onChange={(e) => setOwnedOnly(e.target.checked)} />
              <span>Only what {isMe ? "I own" : `${player.name} owns`}</span>
            </label>
          </Filters>
          <Album catalog={catalog} items={items} owned={owned} ownedOnly={ownedOnly} />
        </>
      ) : (
        <Chests name={player.name} byId={byId} />
      )}
    </main>
  );
}

/** A stand-in cosmetic so the still renderer can draw the player in their own skin. */
function portrait(player: Player): Catalog["cosmetics"][number] {
  return {
    id: `player:${player.uuid}`,
    name: player.name,
    category: "GADGET_MORPH",
    rarity: "COMMON",
    consumable: false,
    source: null,
    defaultUnlocked: false,
    visual: player.skin ? { skin: player.skin } : {},
  };
}

function summary(rewards: Array<{ duplicate: boolean }>): string {
  const fresh = rewards.filter((r) => !r.duplicate).length;
  const dupes = rewards.length - fresh;
  return [fresh && `${fresh} new`, dupes && `${dupes} ${dupes === 1 ? "duplicate" : "duplicates"}`].filter(Boolean).join(", ");
}

function Chests({ name, byId }: { name: string; byId: Map<string, Catalog["cosmetics"][number]> }) {
  // Keyed by page number so a repeated request (React's dev double effect) can't list a page twice.
  const [pages, setPages] = useState<Record<number, ChestPage>>({});
  const [state, setState] = useState<"loading" | "idle" | "end" | "failed">("loading");

  const load = (page: number) => {
    setState("loading");
    api
      .chests(name, page)
      .then((p) => {
        setPages((prev) => ({ ...prev, [page]: p }));
        setState(p.entries.length < 20 ? "end" : "idle");
      })
      .catch(() => setState("failed"));
  };

  useEffect(() => {
    setPages({});
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const loaded = Object.keys(pages).map(Number).sort((a, b) => a - b);
  const entries = loaded.flatMap((n) => pages[n].entries);
  return (
    <section className="chests" aria-label="Chest openings">
      {entries.length > 0 && (
        <p className="chests-count">
          {state === "end" ? `${entries.length} ${entries.length === 1 ? "opening" : "openings"}` : `Latest ${entries.length} openings`}, newest first
        </p>
      )}
      {entries.length === 0 && state === "end" && <p className="empty">{name} hasn't opened any treasure chests yet.</p>}
      <ol>
        {entries.map((e) => (
          <li key={`${e.at}-${e.type}`}>
            <div className="chest-when">
              <strong>{chestName(e.type)}</strong>
              <span>{dateTime(e.at)}</span>
              <span>{summary(e.rewards)}</span>
            </div>
            <ul className="chest-rewards">
              {e.rewards.map((r, j) => {
                const item = byId.get(r.id);
                if (!item) return null;
                return (
                  <li key={j} style={{ "--rarity": RARITY[item.rarity]?.ink } as React.CSSProperties}>
                    <Link to={`/c/${item.id}`}>
                      <span className="mount small">
                        <Still item={item} />
                      </span>
                      <span className="space-name">{item.name}</span>
                      <span className="space-meta">
                        <span className="rarity">{RARITY[item.rarity]?.label}</span>{" "}
                        {r.duplicate ? <span>duplicate</span> : <span className="fresh">New</span>}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
      {state === "idle" && (
        <button type="button" onClick={() => load(loaded.length + 1)}>
          Show older openings
        </button>
      )}
      {state === "loading" && <p className="muted">Loading chest openings…</p>}
      {state === "failed" && <p className="empty">Chest openings didn't load. Reload to try again.</p>}
    </section>
  );
}
