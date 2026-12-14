import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Album, groupByCategory } from "../components/Album";
import { applyFilters, Filters, initialFilters } from "../components/Filters";
import { Still } from "../components/Still";
import { ago, fmt, RARITY, type Catalog } from "../catalog";

export function CataloguePage({ catalog }: { catalog: Catalog }) {
  const [filters, setFilters] = useState(initialFilters);
  const items = useMemo(() => applyFilters(catalog, filters), [catalog, filters]);
  const sets = useMemo(() => groupByCategory(catalog, catalog.cosmetics), [catalog]);

  // The least-owned morph drawn from a player skin: a full figure makes the best showpiece.
  const rarest = useMemo(() => {
    const owned = catalog.cosmetics.filter((c) => c.category === "GADGET_MORPH" && !!c.visual?.skin && (catalog.ownerCounts[c.id] ?? 0) > 0);
    return owned.sort((a, b) => catalog.ownerCounts[a.id] - catalog.ownerCounts[b.id])[0];
  }, [catalog]);

  return (
    <main className="sheet">
      <div className="hero">
        <div className="intro">
          <h1>Every cosmetic on Mineplex, and how many players own it.</h1>
          <p>
            {fmt(catalog.cosmetics.length)} cosmetics you can earn today. Open one to turn it around in 3D and see who had it
            first<span className="wide-only">, or look up a player to see their collection</span>.
            {catalog.countsUpdatedAt && <> Owner counts from {ago(catalog.countsUpdatedAt)}.</>}
          </p>
        </div>
        {rarest && (
          <Link to={`/c/${rarest.id}`} className="showpiece" style={{ "--rarity": (RARITY[rarest.rarity] ?? RARITY.COMMON).ink } as React.CSSProperties}>
            <span className="mount">
              <Still item={rarest} />
            </span>
            <span className="showpiece-text">
              <span className="showpiece-label">Featured morph</span>
              <span className="space-name">{rarest.name}</span>
              <span className="space-meta">
                <span className="rarity">{(RARITY[rarest.rarity] ?? RARITY.COMMON).label}</span>
                <span>
                  {fmt(catalog.ownerCounts[rarest.id])} {catalog.ownerCounts[rarest.id] === 1 ? "owner" : "owners"}
                </span>
              </span>
            </span>
          </Link>
        )}
      </div>
      <nav className="jump" aria-label="Sets in the album">
        <ol>
          {sets.map((g) => (
            <li key={g.key}>
              <a href={`#${g.key.toLowerCase()}`}>
                {g.label} <span>{g.items.length}</span>
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <Filters value={filters} onChange={setFilters} shown={items.length} total={catalog.cosmetics.length} />
      <Album catalog={catalog} items={items} />
    </main>
  );
}
