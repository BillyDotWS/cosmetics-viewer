import { useSyncExternalStore } from "react";

// "Your vault" is just a name remembered on this device. There are no accounts.
const KEY = "cosmetics.me";
const listeners = new Set<() => void>();

export function setMe(name: string | null) {
  if (name) localStorage.setItem(KEY, name);
  else localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

export function useMe(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => localStorage.getItem(KEY),
  );
}
