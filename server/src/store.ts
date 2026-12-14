// Small JSON files on the data volume: owner counts and the uuid -> name map.
// Both are rebuildable from the API, so losing them only costs a slow first load.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.env.DATA_DIR ?? "./.data";
mkdirSync(DIR, { recursive: true });

export function load<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(join(DIR, name), "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function save(name: string, value: unknown): void {
  const path = join(DIR, name);
  writeFileSync(path + ".tmp", JSON.stringify(value));
  renameSync(path + ".tmp", path);
}

// Short-lived response cache that also collapses concurrent identical requests.
export class Memo<T> {
  private entries = new Map<string, { at: number; value: Promise<T> }>();

  constructor(
    private ttlMs: number,
    private max = 2000,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.entries.set(key, { at: Date.now(), value });
    value.catch(() => this.entries.delete(key));
    if (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return value;
  }
}
