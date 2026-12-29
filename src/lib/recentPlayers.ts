// Remembers, on this device only, who played most recently.
import { useMemo, useSyncExternalStore } from "react";

const STORAGE_KEY = "vrx_recent_players";
const MAX_REMEMBERED = 20;

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage blocked, e.g. by privacy settings
  }
}

function parseIds(raw: string | null): string[] {
  try {
    const ids = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Call when a player starts a game. */
export function rememberPlayer(userId: string) {
  const ids = [userId, ...parseIds(readRaw()).filter((id) => id !== userId)];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(0, MAX_REMEMBERED)));
  } catch {
    // Only a convenience: carry on without it
  }
}

// "storage" fires when another tab changes it; this tab navigates away after writing
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** Puts this device's recent players first (latest first); the rest keep their order. */
export function useRecentFirst<T extends { _id: string }>(users: T[] | undefined) {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  return useMemo(() => {
    const ids = parseIds(raw);
    const rank = (user: T) => {
      const i = ids.indexOf(user._id);
      return i === -1 ? ids.length : i;
    };
    const sorted = users && [...users].sort((a, b) => rank(a) - rank(b));
    const lastPlayedId = sorted?.[0] && ids.includes(sorted[0]._id) ? sorted[0]._id : null;
    return { users: sorted, lastPlayedId };
  }, [users, raw]);
}
