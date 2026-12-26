import { LocalFiles } from "fbq-downloader";
import { batch, setColorScheme, signal } from "nsh";
import { Application } from "nsh/desktop";
import { FileBrowserClient } from "./api";
import { applyMaxConcurrentDownloads, refreshDownloads } from "./downloads";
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
import { fileName, inferMimeType } from "./utils";

export interface IncomingSharedFile {
  path: string;
  name: string;
  size: number | null;
  mimeType: string;
}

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
const _connectionEpoch = signal(0);
const _loginError = signal<string | null>(null);
const _pendingSharedFiles = signal<IncomingSharedFile[]>([]);

let bootstrapRunId = 0;

/** Whether initial persisted state hydration has completed. */
export const isAppReady = () => _ready();

/** Saved server connection profiles. */
export const savedProfiles = () => _profiles();

/** Current user interface and browsing preferences. */
export const appPreferences = () => _preferences();

/** Active authenticated server connection, or `null` when signed out. */
export const activeConnection = () => _connection();

/** Monotonic counter bumped on each fresh login/switch so browser views remount cleanly. */
export const connectionEpoch = () => _connectionEpoch();

/** Banner error shown on the login screen after an unexpected disconnect. */
export const loginBannerError = () => _loginError();

/** Files shared into the app from external apps (Gallery, Telegram, etc.) awaiting upload. */
export const pendingSharedFiles = () => _pendingSharedFiles();

/**
 * Adds incoming shared file paths to the pending upload queue (deduplicating by path)
 * and resolves their file sizes via the native helper.
 */
export function enqueueSharedFiles(paths: string[]): void {
  const existing = _pendingSharedFiles();
  const seen = new Set(existing.map((f) => f.path));
  const additions: IncomingSharedFile[] = [];

  for (const rawPath of paths) {
    const cleaned = rawPath.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    const name = fileName(cleaned);
    let size: number | null = null;
    try {
      const st = LocalFiles.statFile(cleaned);
      if (st && st.exists && st.isFile && Number.isFinite(st.size)) {
        size = st.size;
      }
    } catch {
      // Ignore stat failures; uploadFile will report any I/O error
    }
    additions.push({
      path: cleaned,
      name: name && name !== "/" ? name : "shared_file",
      size,
      mimeType: inferMimeType(name),
    });
  }

  if (additions.length === 0) return;
  _pendingSharedFiles.set([...existing, ...additions]);
}

/** Removes a single file from the pending shared-upload queue. */
export function removePendingSharedFile(path: string): void {
  _pendingSharedFiles.update((list) => list.filter((item) => item.path !== path));
}

/** Clears all pending shared files from the upload queue. */
export function clearPendingSharedFiles(): void {
  _pendingSharedFiles.set([]);
}

/**
 * Subscribes to system share/open-file events (`Application.on("openFiles")`).
 * Returns the unsubscribe cleanup function.
 */
export function subscribeIncomingSharedFiles(): () => void {
  return Application.on("openFiles", (event) => {
    if (event && Array.isArray(event.paths) && event.paths.length > 0) {
      enqueueSharedFiles(event.paths);
    }
  });
}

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
    applyMaxConcurrentDownloads(loadedPrefs.maxConcurrentDownloads);
    refreshDownloads();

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
  const conn = _connection();
  const updatedActive = conn ? next.find((p) => p.id === conn.profile.id) : undefined;
  batch(() => {
    _profiles.set(next);
    if (conn && updatedActive) {
      _connection.set({ ...conn, profile: updatedActive });
    }
  });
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
    _connectionEpoch.update((n) => n + 1);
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
  if (patch.maxConcurrentDownloads !== undefined) {
    applyMaxConcurrentDownloads(patch.maxConcurrentDownloads);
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
