import { Fragment, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Stage } from "../components/Stage";
import { Still } from "../components/Still";
import {
  api,
  CATEGORY_SINGULAR,
  date,
  time,
  fmt,
  NotFound,
  ordinal,
  RARITY,
  RECORDS_BEGIN,
  type Catalog,
  type OwnersPage,
  type Position,
} from "../catalog";
import { useMe } from "../me";

export function CosmeticPage({ catalog }: { catalog: Catalog }) {
  const { id = "" } = useParams();
  const item = catalog.cosmetics.find((c) => c.id === id);

  useEffect(() => {
    document.title = item
      ? `${item.name}, Mineplex cosmetics`
      : "Not found, Mineplex cosmetics";
  }, [item]);

  if (!item) {
    return (
      <main className="sheet notice">
        <h1>That cosmetic isn't in the catalogue</h1>
        <p>It may be unreleased, seasonal, or not shown by Mineplex.</p>
        <Suggestions catalog={catalog} id={id} />
        <p>
          <Link to="/">Browse all {fmt(catalog.cosmetics.length)} cosmetics</Link>
        </p>
      </main>
    );
  }

  const rarity = RARITY[item.rarity] ?? RARITY.COMMON;
  const owners = catalog.ownerCounts[item.id];
  const description = item.visual?.description?.filter((l) => l.trim()) ?? [];

  return (
    <main
      className="sheet entry"
      style={{ "--rarity": rarity.ink } as React.CSSProperties}
    >
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">Catalogue</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/#${item.category.toLowerCase()}`}>
          {catalog.categories.find((c) => c.key === item.category)?.label}
        </Link>
      </nav>

      <div className="entry-grid">
        <div className="entry-main">
          <figure className="entry-figure">
            <div className="mount large">
              <Stage item={item} />
            </div>
          </figure>
          <Neighbours catalog={catalog} item={item} />
        </div>

        <div className="entry-text">
          <p className="entry-kind">
            <span className="rarity">{rarity.label}</span>{" "}
            {CATEGORY_SINGULAR[item.category]?.toLowerCase() ?? ""}
          </p>
          <h1>{item.name}</h1>
          {description.length > 0 && (
            <p className="lore">{description.map((l) => l.trim()).join(" ")}</p>
          )}

          <dl className="facts">
            <div>
              <dt>Owners</dt>
              <dd>
                {owners === undefined ? (
                  "Counting…"
                ) : (
                  <a className="plain" href="#owners">{fmt(owners)}</a>
                )}
              </dd>
            </div>
            <div>
              <dt>How to get it</dt>
              <dd>
                {item.defaultUnlocked
                  ? "Everyone has it"
                  : (item.source ?? "Treasure chests")}
              </dd>
            </div>
            {item.consumable && (
              <div>
                <dt>Uses</dt>
                <dd>Consumable, each use spends one</dd>
              </div>
            )}
          </dl>

          <RankLookup id={item.id} />
          <OwnersLedger id={item.id} total={owners} />
        </div>
      </div>
    </main>
  );
}

/** Cosmetics whose id or name shares words with the address that wasn't found. */
function Suggestions({ catalog, id }: { catalog: Catalog; id: string }) {
  const words = id.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const scored = catalog.cosmetics
    .map((c) => {
      const hay = `${c.id} ${c.name}`.toLowerCase();
      return { c, score: words.filter((w) => hay.includes(w)).length };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((s) => s.c);
  const picks = scored.length > 0 ? scored : catalog.cosmetics.slice(0, 6);
  return (
    <section className="neighbours" aria-labelledby="suggest-h">
      <h2 id="suggest-h">{scored.length > 0 ? "Close matches" : "Start here"}</h2>
      <ul>
        {picks.map((c) => (
          <li key={c.id} style={{ "--rarity": (RARITY[c.rarity] ?? RARITY.COMMON).ink } as React.CSSProperties}>
            <Link to={`/c/${c.id}`}>
              <span className="mount">
                <Still item={c} />
              </span>
              <span className="space-name">{c.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The cosmetics either side of this one in its set, so browsing doesn't mean going back. */
function Neighbours({
  catalog,
  item,
}: {
  catalog: Catalog;
  item: Catalog["cosmetics"][number];
}) {
  const set = catalog.cosmetics.filter((c) => c.category === item.category);
  if (set.length < 2) return null;
  const at = set.findIndex((c) => c.id === item.id);
  const count = Math.min(12, set.length - 1);
  const picks = Array.from(
    { length: count },
    (_, k) => set[(at + 1 + k) % set.length],
  );
  const label =
    catalog.categories.find((c) => c.key === item.category)?.label ??
    "this set";
  return (
    <section className="neighbours" aria-labelledby="neighbours-h">
      <h2 id="neighbours-h">
        More {label.toLowerCase()}{" "}
        <Link to={`/#${item.category.toLowerCase()}`}>All {fmt(set.length)}</Link>
      </h2>
      <ul>
        {picks.map((c) => (
          <li
            key={c.id}
            style={
              {
                "--rarity": (RARITY[c.rarity] ?? RARITY.COMMON).ink,
              } as React.CSSProperties
            }
          >
            <Link to={`/c/${c.id}`}>
              <span className="mount">
                <Still item={c} />
              </span>
              <span className="space-name">{c.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RankLookup({ id }: { id: string }) {
  const me = useMe();
  const [name, setName] = useState(me ?? "");
  const [asked, setAsked] = useState<string | null>(me);
  const [result, setResult] = useState<Position | "missing" | "error" | null>(
    null,
  );

  useEffect(() => {
    if (!asked) return;
    let live = true;
    setResult(null);
    api
      .position(asked, id)
      .then((r) => live && setResult(r))
      .catch(
        (e) => live && setResult(e instanceof NotFound ? "missing" : "error"),
      );
    return () => {
      live = false;
    };
  }, [asked, id]);

  return (
    <form
      className="lookup"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) setAsked(name.trim());
      }}
    >
      <label htmlFor="rank-name">When did a player get it?</label>
      <div className="lookup-row">
        <input
          id="rank-name"
          aria-label="Player name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Player name"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit">Check</button>
      </div>
      <p className="lookup-result" aria-live="polite">
        {asked && result === null && "Checking…"}
        {result === "missing" && `There's no player called ${asked}.`}
        {result === "error" &&
          "The Mineplex API didn't answer. Try again in a minute."}
        {result &&
          typeof result === "object" &&
          !result.owned &&
          `${asked} doesn't own this yet.`}
        {result && typeof result === "object" && result.owned && (
          <>
            <Link to={`/p/${asked}`}>{asked}</Link> was the{" "}
            <strong>{ordinal(result.rank!)}</strong> player to get it, on{" "}
            {date(result.at!)}.
          </>
        )}
      </p>
    </form>
  );
}

function OwnersLedger({ id, total }: { id: string; total?: number }) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [data, setData] = useState<OwnersPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    api
      .owners(id, page)
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1;
  const go = (p: number) => {
    setParams(p === 1 ? {} : { page: String(p) }, { replace: true });
    document.getElementById("owners")?.scrollIntoView({ block: "start" });
  };

  return (
    <section className="ledger" id="owners" aria-labelledby="owners-h">
      <h2 id="owners-h">Earliest on record</h2>
      <p className="ledger-sub">
        {total === 0
          ? "Nobody owns this yet."
          : data?.firstDay
            ? `Records begin ${date(`${RECORDS_BEGIN}T12:00:00Z`)}, and ${fmt(data.firstDay)} of ${fmt(data.total)} owners had it by the end of that first day.`
            : `Records begin ${date(`${RECORDS_BEGIN}T12:00:00Z`)}.`}
      </p>
      {failed && (
        <p className="empty">
          The owner list didn't load. The Mineplex API may be busy; reload to
          try again.
        </p>
      )}
      {data && data.entries.length > 0 && (
        <>
          <table className={expanded ? undefined : "clipped"}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Player</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e, i) => (
                <Fragment key={e.rank}>
                {date(e.acquiredAt) !== (i > 0 ? date(data.entries[i - 1].acquiredAt) : "") && (
                  <tr className="day">
                    <th scope="colgroup" colSpan={3}>{date(e.acquiredAt)}</th>
                  </tr>
                )}
                <tr className={i >= 10 ? "extra" : undefined}>
                  <td className="num">{fmt(e.rank)}</td>
                  <td>
                    {e.name ? (
                      <Link to={`/p/${e.name}`}>{e.name}</Link>
                    ) : (
                      <span className="muted">Unknown player</span>
                    )}
                  </td>
                  <td className="when">{time(e.acquiredAt)}</td>
                </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
          {!expanded && data.entries.length > 10 && (
            <button type="button" className="quiet ledger-more" onClick={() => setExpanded(true)}>
              Show all {data.entries.length} on this page
            </button>
          )}
          {pages > 1 && (
            <nav className="pager" aria-label="Owner pages">
              <button
                type="button"
                className="quiet"
                onClick={() => go(page - 1)}
                disabled={page <= 1}
              >
                Older
              </button>
              <span>
                Page {fmt(page)} of {fmt(pages)}
              </span>
              <button
                type="button"
                className="quiet"
                onClick={() => go(page + 1)}
                disabled={page >= pages}
              >
                Newer
              </button>
              <button
                type="button"
                onClick={() => go(pages)}
                disabled={page >= pages}
                className="quiet"
              >
                Newest
              </button>
            </nav>
          )}
        </>
      )}
      {!data && !failed && (
        <div className="ledger-skeleton" aria-hidden="true" />
      )}
    </section>
  );
}
