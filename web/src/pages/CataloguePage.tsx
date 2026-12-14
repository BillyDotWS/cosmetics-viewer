import { useMemo, useState } from "react";
import { Album } from "../components/Album";
import { applyFilters, Filters, initialFilters } from "../components/Filters";
import { ago, fmt, type Catalog } from "../catalog";

export function CataloguePage({ catalog }: { catalog: Catalog }) {
  const [filters, setFilters] = useState(initialFilters);
  const items = useMemo(() => applyFilters(catalog, filters), [catalog, filters]);

  return (
    <main className="sheet">
      <div className="intro">
        <h1>Every cosmetic on Mineplex, and how many players own it.</h1>
        <p>
          {fmt(catalog.cosmetics.length)} cosmetics you can earn today. Open one to turn it around in 3D and see who had it
          first<span className="wide-only">, or look up a player to see their collection</span>.
          {catalog.countsUpdatedAt && <> Owner counts from {ago(catalog.countsUpdatedAt)}.</>}
        </p>
      </div>
      <Filters value={filters} onChange={setFilters} shown={items.length} total={catalog.cosmetics.length} />
      <Album catalog={catalog} items={items} />
    </main>
  );
}
