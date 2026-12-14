import { RARITY, RARITY_ORDER, type Catalog, type Cosmetic } from "../catalog";

export interface FilterState {
  query: string;
  rarities: Set<string>;
  sort: "album" | "most" | "fewest" | "name";
}

export const initialFilters = (): FilterState => ({ query: "", rarities: new Set(), sort: "album" });

export function applyFilters(catalog: Catalog, f: FilterState): Cosmetic[] {
  const q = f.query.trim().toLowerCase();
  const list = catalog.cosmetics.filter(
    (c) => (!q || c.name.toLowerCase().includes(q)) && (f.rarities.size === 0 || f.rarities.has(c.rarity)),
  );
  const count = (c: Cosmetic) => catalog.ownerCounts[c.id] ?? 0;
  if (f.sort === "most") return [...list].sort((a, b) => count(b) - count(a));
  if (f.sort === "fewest") return [...list].sort((a, b) => count(a) - count(b));
  if (f.sort === "name") return [...list].sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

interface FiltersProps {
  value: FilterState;
  onChange: (f: FilterState) => void;
  /** How many cosmetics the current filters leave, out of how many. */
  shown: number;
  total: number;
  children?: React.ReactNode;
}

export function Filters({ value, onChange, shown, total, children }: FiltersProps) {
  const toggle = (key: string) => {
    const next = new Set(value.rarities);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange({ ...value, rarities: next });
  };
  return (
    <div className="filters" role="search">
      <label className="field">
        <span className="visually-hidden">Search cosmetics</span>
        <input
          type="search"
          aria-label="Search cosmetics"
          placeholder="Search cosmetics"
          value={value.query}
          onChange={(e) => onChange({ ...value, query: e.target.value })}
        />
      </label>
      <fieldset className="rarities">
        <legend className="visually-hidden">Rarity</legend>
        {RARITY_ORDER.filter((r) => r !== "TRACKS").map((key) => (
          <button
            type="button"
            key={key}
            className="chip"
            aria-pressed={value.rarities.has(key)}
            style={{ "--rarity": RARITY[key].ink } as React.CSSProperties}
            onClick={() => toggle(key)}
          >
            {RARITY[key].label}
          </button>
        ))}
      </fieldset>
      <label className="field sort">
        <span>Sort</span>
        <select aria-label="Sort" value={value.sort} onChange={(e) => onChange({ ...value, sort: e.target.value as FilterState["sort"] })}>
          <option value="album">Default order</option>
          <option value="most">Most owners</option>
          <option value="fewest">Fewest owners</option>
          <option value="name">Name</option>
        </select>
      </label>
      {children}
      <p className="filter-count" aria-live="polite">
        {shown === total ? `Showing all ${total}` : `Showing ${shown} of ${total}`}
      </p>
    </div>
  );
}
