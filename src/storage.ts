import { Storage } from "nsh";
import type { AppPreferences, SavedSession, ServerProfile } from "./types";

const KEY_PROFILES = "fbq.profiles.v1";
const KEY_SESSION = "fbq.session.v1";
const KEY_PREFS = "fbq.prefs.v1";

export const DEFAULT_PROFILES: ServerProfile[] = [];

export const DEFAULT_PREFERENCES: AppPreferences = {
  sortKey: "name",
  sortDir: "asc",
  viewMode: "list",
  showHidden: false,
  themeScheme: "system",
  maxConcurrentDownloads: 2,
};

export async function loadProfiles(): Promise<ServerProfile[]> {
  try {
    const raw = await Storage.getItem(KEY_PROFILES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as ServerProfile[];
    }
  } catch {
    // fallback to empty
  }
  return [];
}

export async function saveProfiles(profiles: ServerProfile[]): Promise<void> {
  await Storage.setItem(KEY_PROFILES, JSON.stringify(profiles));
}

export async function loadSession(): Promise<SavedSession | null> {
  try {
    const raw = await Storage.getItem(KEY_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.url === "string" && typeof parsed.token === "string") {
      return parsed as SavedSession;
    }
  } catch {
    // ignore corrupt session
  }
  return null;
}

export async function saveSession(session: SavedSession | null): Promise<void> {
  if (!session) {
    await Storage.removeItem(KEY_SESSION);
    return;
  }
  await Storage.setItem(KEY_SESSION, JSON.stringify(session));
}

/**
 * Merges stored preference JSON over defaults, ignoring corrupt or non-record JSON values
 * (arrays, strings, numbers, null) so legacy shapes never overwrite keys with garbage.
 */
export function mergePreferences(raw: string | null | undefined): AppPreferences {
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...DEFAULT_PREFERENCES, ...(parsed as Partial<AppPreferences>) };
    }
  } catch {
    // Corrupt JSON falls back to defaults.
  }
  return { ...DEFAULT_PREFERENCES };
}

export async function loadPreferences(): Promise<AppPreferences> {
  try {
    return mergePreferences(await Storage.getItem(KEY_PREFS));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export async function savePreferences(prefs: AppPreferences): Promise<void> {
  await Storage.setItem(KEY_PREFS, JSON.stringify(prefs));
}
