import { useSyncExternalStore } from "react";

/**
 * The distance (km) under the pointer, shared by the map and the profile.
 * An external store instead of React state, so a mouse move re-renders only
 * the cursor layers that subscribe, not the whole course page.
 */
export interface HoverStore {
  get: () => number | null;
  set: (km: number | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createHoverStore(): HoverStore {
  let value: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (km) => {
      if (km === value) return;
      value = km;
      listeners.forEach((listener) => {
        listener();
      });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useHoverKm(store: HoverStore): number | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
