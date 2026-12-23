"use client";

import { useSyncExternalStore } from "react";

const KEY = "pickens:activePlayerId";

type Listener = () => void;
const listeners = new Set<Listener>();
let cached: string | null | undefined; // undefined = not read from localStorage yet

function getSnapshot(): string | null {
  if (cached === undefined) {
    cached = localStorage.getItem(KEY);
  }
  return cached;
}

function getServerSnapshot(): string | null {
  return null;
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setPlayerId(id: string) {
  localStorage.setItem(KEY, id);
  cached = id;
  for (const listener of listeners) listener();
}

/**
 * Trust-based "who's picking" selector, persisted per-browser -- not auth, anyone can switch
 * it. Backed by a single module-level store (via useSyncExternalStore) rather than each call
 * site's own useState, so every component on the page stays in sync: switching "Acting as" in
 * PlayerSelector immediately updates WeekBoard's own notion of playerId too, without needing a
 * reload. (Before this, each component had its own copy that only read localStorage once on
 * mount, so a switch elsewhere on the same page silently went unnoticed until a reload.)
 */
export function useActivePlayer() {
  const playerId = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { playerId, setPlayerId };
}
