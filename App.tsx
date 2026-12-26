import { cleanup, mount, setColorScheme, signal, Text, View } from "nsh";
import { FileBrowserClient } from "./src/api";
import { BrowserScreen } from "./src/screens/BrowserScreen";
import { LoginScreen, type LoginSuccessPayload } from "./src/screens/LoginScreen";
import {
  DEFAULT_PREFERENCES,
  DEFAULT_PROFILES,
  loadPreferences,
  loadProfiles,
  loadSession,
  savePreferences,
  saveProfiles,
  saveSession,
} from "./src/storage";
import type { AppPreferences, ServerProfile, UserInfo } from "./src/types";

interface ActiveConnection {
  profile: ServerProfile;
  client: FileBrowserClient;
  user: UserInfo;
  initialSource?: string;
  initialPath?: string;
}

function App() {
  const ready = signal(false);
  const profiles = signal<ServerProfile[]>([...DEFAULT_PROFILES]);
  const preferences = signal<AppPreferences>({ ...DEFAULT_PREFERENCES });
  const connection = signal<ActiveConnection | null>(null);
  const loginBannerError = signal<string | null>(null);
  const toastMessage = signal<string | null>(null);

  let toastTimer: number | undefined;

  const showToast = (msg: string) => {
    toastMessage.set(msg);
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastMessage.set(null);
      toastTimer = undefined;
    }, 2800);
  };

  cleanup(() => {
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
    }
  });

  // Bootstrap persisted profiles, preferences, and active session
  void (async () => {
    const [loadedProfiles, loadedPrefs, savedSession] = await Promise.all([
      loadProfiles(),
      loadPreferences(),
      loadSession(),
    ]);
    profiles.set(loadedProfiles);
    preferences.set(loadedPrefs);
    setColorScheme(loadedPrefs.themeScheme);

    if (savedSession && savedSession.token && savedSession.url) {
      try {
        const client = new FileBrowserClient(savedSession.url, savedSession.token);
        const user = await client.getCurrentUser();
        const matchedProfile =
          loadedProfiles.find((p) => p.id === savedSession.profileId) ?? {
            id: savedSession.profileId || "restored",
            name: savedSession.url.replace(/^https?:\/\//i, ""),
            url: savedSession.url,
            username: savedSession.username,
            password: "",
            savePassword: false,
          };
        connection.set({
          profile: matchedProfile,
          client,
          user,
          initialSource: savedSession.lastSource,
          initialPath: savedSession.lastPath,
        });
      } catch {
        // Session expired or server unreachable; show login screen
        await saveSession(null);
      }
    }
    ready.set(true);
  })();

  const handleLoginSuccess = (payload: LoginSuccessPayload) => {
    profiles.set(payload.profiles);
    loginBannerError.set(null);
    connection.set({
      profile: payload.profile,
      client: payload.client,
      user: payload.user,
    });
    void saveSession({
      profileId: payload.profile.id,
      url: payload.profile.url,
      username: payload.profile.username,
      token: payload.client.token,
    });
    showToast(`已连接到 ${payload.profile.name}`);
  };

  const handleDisconnect = (reason?: string) => {
    connection.set(null);
    loginBannerError.set(reason ?? null);
    void saveSession(null);
  };

  const handleUpdatePreferences = (patch: Partial<AppPreferences>) => {
    const next: AppPreferences = { ...preferences(), ...patch };
    preferences.set(next);
    if (patch.themeScheme) {
      setColorScheme(patch.themeScheme);
    }
    void savePreferences(next);
  };

  const handleLocationChange = (source: string, path: string) => {
    const conn = connection();
    if (!conn) return;
    void saveSession({
      profileId: conn.profile.id,
      url: conn.profile.url,
      username: conn.profile.username,
      token: conn.client.token,
      lastSource: source,
      lastPath: path,
    });
  };

  return (
    <View class="flex-1 bg-background">
      <If
        when={ready()}
        else={
          <View class="flex-1 items-center justify-center bg-background gap-3">
            <View class="h-14 w-14 items-center justify-center rounded-2xl bg-primary">
              <Text class="text-xl font-bold text-primary-foreground">FQ</Text>
            </View>
            <Text class="text-sm text-muted-foreground">正在初始化…</Text>
          </View>
        }
      >
        <If
          when={connection()}
          else={
            <LoginScreen
              initialProfiles={profiles}
              initialError={loginBannerError}
              onSuccess={handleLoginSuccess}
              onSaveProfiles={saveProfiles}
            />
          }
        >
          {(conn) => (
            <BrowserScreen
              profile={() => conn().profile}
              client={() => conn().client}
              user={() => conn().user}
              preferences={preferences}
              initialSource={conn().initialSource}
              initialPath={conn().initialPath}
              onUpdatePreferences={handleUpdatePreferences}
              onLocationChange={handleLocationChange}
              onDisconnect={handleDisconnect}
              onToast={showToast}
            />
          )}
        </If>
      </If>

      {/* Floating Toast Notification */}
      <If when={Boolean(toastMessage())}>
        <View
          class="pointer-events-none absolute left-5 right-5 bottom-20 items-center"
        >
          <View
            testID="app-toast"
            class="rounded-full bg-foreground/90 px-4 py-2.5"
          >
            <Text class="text-xs font-medium text-background">{toastMessage() ?? ""}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

mount(App);
