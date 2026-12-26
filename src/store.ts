import { batch, setColorScheme, signal } from "nsh";
import { FileBrowserClient } from "./api";
import {
  DEFAULT_PREFERENCES,
  DEFAULT_PROFILES,
  loadPreferences,
  loadProfiles,
  loadSession,
  savePreferences,
  saveProfiles,
  saveSession,
} from "./storage";
import type { AppPreferences, ServerProfile, UserInfo } from "./types";
import { showToast } from "./ui";

export interface ActiveConnection {
  profile: ServerProfile;
  client: FileBrowserClient;
  user: UserInfo;
  initialSource?: string;
  initialPath?: string;
}

export interface LoginSuccessPayload {
  profile: ServerProfile;
  client: FileBrowserClient;
  user: UserInfo;
  profiles: ServerProfile[];
}

const _ready = signal(false);
const _profiles = signal<ServerProfile[]>([...DEFAULT_PROFILES]);
const _preferences = signal<AppPreferences>({ ...DEFAULT_PREFERENCES });
const _connection = signal<ActiveConnection | null>(null);
const _loginError = signal<string | null>(null);

let bootstrapRunId = 0;

/** Whether initial persisted state hydration has completed. */
export const isAppReady = () => _ready();

/** Saved server connection profiles. */
export const savedProfiles = () => _profiles();

/** Current user interface and browsing preferences. */
export const appPreferences = () => _preferences();

/** Active authenticated server connection, or `null` when signed out. */
export const activeConnection = () => _connection();

/** Banner error shown on the login screen after an unexpected disconnect. */
export const loginBannerError = () => _loginError();

/**
 * Hydrates persisted profiles, preferences, and any saved session.
 * Returns a cancellation function that invalidates stale bootstrap completions.
 */
export function bootstrapApp(): () => void {
  const runId = ++bootstrapRunId;
  let cancelled = false;

  void (async () => {
    const [loadedProfiles, loadedPrefs, savedSession] = await Promise.all([
      loadProfiles(),
      loadPreferences(),
      loadSession(),
    ]);
    if (cancelled || runId !== bootstrapRunId) return;

    batch(() => {
      _profiles.set(loadedProfiles);
      _preferences.set(loadedPrefs);
    });
    setColorScheme(loadedPrefs.themeScheme);

    if (savedSession && savedSession.token && savedSession.url) {
      try {
        const client = new FileBrowserClient(savedSession.url, savedSession.token);
        const user = await client.getCurrentUser();
        if (cancelled || runId !== bootstrapRunId) return;

        const matchedProfile =
          loadedProfiles.find((p) => p.id === savedSession.profileId) ?? {
            id: savedSession.profileId || "restored",
            name: savedSession.url.replace(/^https?:\/\//i, ""),
            url: savedSession.url,
            username: savedSession.username,
            password: "",
            savePassword: false,
          };
        _connection.set({
          profile: matchedProfile,
          client,
          user,
          initialSource: savedSession.lastSource,
          initialPath: savedSession.lastPath,
        });
      } catch {
        // Session expired or server unreachable; clear persisted token and show login
        await saveSession(null);
      }
    }

    if (!cancelled && runId === bootstrapRunId) {
      _ready.set(true);
    }
  })();

  return () => {
    cancelled = true;
  };
}

/** Updates and persists the list of saved server profiles. */
export async function persistProfiles(next: ServerProfile[]): Promise<void> {
  _profiles.set(next);
  await saveProfiles(next);
}

/** Activates a newly authenticated session and persists credentials/profile metadata. */
export function completeLogin(payload: LoginSuccessPayload): void {
  batch(() => {
    _profiles.set(payload.profiles);
    _loginError.set(null);
    _connection.set({
      profile: payload.profile,
      client: payload.client,
      user: payload.user,
    });
  });
  void saveSession({
    profileId: payload.profile.id,
    url: payload.profile.url,
    username: payload.profile.username,
    token: payload.client.token,
  });
  showToast(`已连接到 ${payload.profile.name}`, "success");
}

/** Clears the active session and returns to the login screen. */
export function disconnectSession(reason?: string): void {
  batch(() => {
    _connection.set(null);
    _loginError.set(reason ?? null);
  });
  void saveSession(null);
}

/** Patches and persists user preferences, syncing theme scheme natively when changed. */
export function updatePreferences(patch: Partial<AppPreferences>): void {
  const next: AppPreferences = { ..._preferences(), ...patch };
  _preferences.set(next);
  if (patch.themeScheme) {
    setColorScheme(patch.themeScheme);
  }
  void savePreferences(next);
}

/** Persists the most recently visited source and directory path for session restore. */
export function recordLocation(source: string, path: string): void {
  const conn = _connection();
  if (!conn) return;
  void saveSession({
    profileId: conn.profile.id,
    url: conn.profile.url,
    username: conn.profile.username,
    token: conn.client.token,
    lastSource: source,
    lastPath: path,
  });
}
