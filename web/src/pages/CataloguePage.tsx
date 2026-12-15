import { useMemo, useState } from "react";
import { Album, groupByCategory } from "../components/Album";
import { applyFilters, Filters, initialFilters } from "../components/Filters";
import { ago, fmt, type Catalog } from "../catalog";

export function CataloguePage({ catalog }: { catalog: Catalog }) {
  const [filters, setFilters] = useState(initialFilters);
  const items = useMemo(() => applyFilters(catalog, filters), [catalog, filters]);
  // While searching or filtering, the results come first.
  const searching = filters.query.trim() !== "" || filters.rarities.size > 0;
  const sets = useMemo(() => groupByCategory(catalog, catalog.cosmetics), [catalog]);

  return (
    <main className="sheet">
      {!searching && (
      <div className="hero">
        <div className="intro">
          <h1>The cosmetics catalogue</h1>
          <p>
            All {fmt(catalog.cosmetics.length)} Mineplex cosmetics in 3D, with their owners in the order they got them
            <span className="wide-only">. Look up a player to see their collection</span>.
            {catalog.countsUpdatedAt && <> Owner counts from {ago(catalog.countsUpdatedAt)}.</>}
          </p>
        </div>
      </div>
      )}
      {!searching && (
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
      )}
      <Filters value={filters} onChange={setFilters} shown={items.length} total={catalog.cosmetics.length} />
      <Album catalog={catalog} items={items} flat={searching} />
    </main>
  );
}
