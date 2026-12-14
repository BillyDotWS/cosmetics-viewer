import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Album, groupByCategory } from "../components/Album";
import { applyFilters, Filters, initialFilters } from "../components/Filters";
import { Still } from "../components/Still";
import { ago, api, date, dateTime, fmt, NotFound, RARITY, type Catalog, type ChestPage, type Player } from "../catalog";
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
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [tab, setTab] = useState<"album" | "chests">("album");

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
  const items = useMemo(() => applyFilters(catalog, filters), [catalog, filters]);
  const byId = useMemo(() => new Map(catalog.cosmetics.map((c) => [c.id, c])), [catalog]);

  if (error) {
    return (
      <main className="sheet narrow">
        <h1>{error === "missing" ? `No player called ${name}` : "This vault didn't load"}</h1>
        <p>
          {error === "missing"
            ? "Check the spelling. Names are matched exactly, and players who changed their name show up under the new one."
            : "The Mineplex API didn't answer in time. Reload the page to try again."}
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
          <h1>{player.name}</h1>
          <p className="vault-facts">
            {player.rank && <span className="rank">{player.rank}</span>}
            {player.firstLogin && <span>Playing since {date(player.firstLogin)}</span>}
            {player.lastSeen && <span>Last seen {ago(player.lastSeen)}</span>}
          </p>
          <p className="vault-total">
            <strong>{fmt(player.owned.length)}</strong> of {fmt(total)} cosmetics
          </p>
          <button type="button" className={isMe ? "quiet" : ""} onClick={() => setMe(isMe ? null : player.name)}>
            {isMe ? "Forget this vault" : "This is my vault"}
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
                  <a href={`#${g.key.toLowerCase()}`}>
                    <span>{g.label}</span>
                    <span className="dots" aria-hidden="true" />
                    <span className="num">
                      {have}/{g.items.length}
                    </span>
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      <div className="tabs" role="tablist" aria-label="Vault views">
        <button role="tab" aria-selected={tab === "album"} onClick={() => setTab("album")}>
          Album
        </button>
        <button role="tab" aria-selected={tab === "chests"} onClick={() => setTab("chests")}>
          Chest openings
        </button>
      </div>

      {tab === "album" ? (
        <>
          <Filters value={filters} onChange={setFilters}>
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

function Chests({ name, byId }: { name: string; byId: Map<string, Catalog["cosmetics"][number]> }) {
  const [pages, setPages] = useState<ChestPage[]>([]);
  const [state, setState] = useState<"loading" | "idle" | "end" | "failed">("loading");

  const load = (page: number) => {
    setState("loading");
    api
      .chests(name, page)
      .then((p) => {
        setPages((prev) => [...prev, p]);
        setState(p.entries.length < 20 ? "end" : "idle");
      })
      .catch(() => setState("failed"));
  };

  useEffect(() => {
    setPages([]);
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const entries = pages.flatMap((p) => p.entries);
  return (
    <section className="chests" aria-label="Chest openings">
      {entries.length === 0 && state === "end" && <p className="empty">{name} hasn't opened any treasure chests yet.</p>}
      <ol>
        {entries.map((e) => (
          <li key={`${e.at}-${e.type}`}>
            <div className="chest-when">
              <strong>{chestName(e.type)}</strong>
              <span>{dateTime(e.at)}</span>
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
                      <span className="space-meta">{r.duplicate ? "Duplicate" : "New"}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
      {state === "idle" && (
        <button type="button" onClick={() => load(pages.length + 1)}>
          Show older openings
        </button>
      )}
      {state === "loading" && <p className="muted">Loading chest openings…</p>}
      {state === "failed" && <p className="empty">Chest openings didn't load. Reload to try again.</p>}
    </section>
  );
}
