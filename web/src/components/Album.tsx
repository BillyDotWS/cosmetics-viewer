import { Link } from "react-router-dom";
import { CATEGORY_ORDER, date, fmt, RARITY, type Catalog, type Cosmetic, type OwnedEntry } from "../catalog";
import { Still } from "./Still";

export interface AlbumProps {
  catalog: Catalog;
  items: Cosmetic[];
  /** Present in a vault: what this player owns. Absent in the catalogue, where every space is filled. */
  owned?: Map<string, OwnedEntry>;
  /** In a vault, show only the spaces the player has filled. */
  ownedOnly?: boolean;
  /** Search results: one grid, not a section per set. */
  flat?: boolean;
}

export function groupByCategory(catalog: Catalog, items: Cosmetic[]) {
  const labels = new Map(catalog.categories.map((c) => [c.key, c.label]));
  const order = [...CATEGORY_ORDER, ...catalog.categories.map((c) => c.key).filter((k) => !CATEGORY_ORDER.includes(k))];
  return order
    .map((key) => ({ key, label: labels.get(key) ?? key, items: items.filter((i) => i.category === key) }))
    .filter((g) => g.items.length > 0);
}

export function Album({ catalog, items, owned, ownedOnly, flat }: AlbumProps) {
  const groups = flat
    ? items.length > 0
      ? [{ key: "RESULTS", label: items.length === 1 ? "1 match" : `${fmt(items.length)} matches`, items }]
      : []
    : groupByCategory(catalog, items);
  if (groups.length === 0) {
    return <p className="empty">No cosmetics match. Clear the search or pick another rarity.</p>;
  }
  return (
    <div className={owned ? "album vault-album" : "album"}>
      {groups.map((group) => {
        const have = owned ? group.items.filter((i) => owned.has(i.id)).length : null;
        const shown = ownedOnly && owned ? group.items.filter((i) => owned.has(i.id)) : group.items;
        if (shown.length === 0) return null;
        return (
          <section className="page" key={group.key} id={group.key.toLowerCase()} aria-labelledby={`h-${group.key}`}>
            <header className="page-head">
              <h2 id={`h-${group.key}`}>{group.label}</h2>
              {!flat && (
                <p className="page-count">{have === null ? group.items.length : `${have} of ${group.items.length}`}</p>
              )}
            </header>
            <ul className="spaces">
              {shown.map((item, i) => (
                <Space key={item.id} index={i} item={item} count={catalog.ownerCounts[item.id]} entry={owned?.get(item.id)} vault={!!owned} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

interface SpaceProps {
  item: Cosmetic;
  index: number;
  count?: number;
  entry?: OwnedEntry;
  vault: boolean;
}

function Space({ item, index, count, entry, vault }: SpaceProps) {
  const rarity = RARITY[item.rarity] ?? RARITY.COMMON;
  const filled = !vault || !!entry;
  return (
    <li className={filled ? "space filled" : "space blank"} style={{ "--rarity": rarity.ink, "--i": index } as React.CSSProperties}>
      <Link to={`/c/${item.id}`} className="space-link">
        <span className="mount">
          <Still item={item} />
          {entry?.equipped && <span className="equipped">Equipped</span>}
        </span>
        <span className="space-name">{item.name}</span>
        <span className="space-meta">
          <span className="rarity">{rarity.label}</span>
          {vault ? (
            entry ? <span>{date(entry.at)}</span> : <span>Not yet</span>
          ) : (
            count !== undefined && <span>{count === 0 ? "Nobody yet" : `${fmt(count)} ${count === 1 ? "owner" : "owners"}`}</span>
          )}
        </span>
      </Link>
    </li>
  );
}
