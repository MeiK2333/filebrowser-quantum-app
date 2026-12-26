import { effect, mount, Text, View } from "nsh";
import { BrowserScreen } from "./src/screens/BrowserScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import {
  activeConnection,
  appPreferences,
  bootstrapApp,
  clearPendingSharedFiles,
  completeLogin,
  connectionEpoch,
  disconnectSession,
  isAppReady,
  loginBannerError,
  pendingSharedFiles,
  persistProfiles,
  recordLocation,
  removePendingSharedFile,
  savedProfiles,
  subscribeIncomingSharedFiles,
  updatePreferences,
} from "./src/store";
import { Icon, showToast, Toaster } from "./src/ui";

function App() {
  effect(() => bootstrapApp());
  effect(() => subscribeIncomingSharedFiles());

  return (
    <View class="flex-1 bg-background">
      <If
        when={isAppReady()}
        else={
          <View class="flex-1 items-center justify-center bg-background gap-3">
            <View class="size-14 items-center justify-center rounded-(--radius-lg) bg-primary">
              <Icon name="folder" size="xl" color="primary-foreground" />
            </View>
            <Text class="text-sm text-muted-foreground">正在初始化…</Text>
          </View>
        }
      >
        <If
          when={activeConnection()}
          else={
            <LoginScreen
              profiles={savedProfiles}
              initialError={loginBannerError}
              pendingSharedCount={() => pendingSharedFiles().length}
              onSuccess={completeLogin}
              onSaveProfiles={persistProfiles}
            />
          }
        >
          {(conn) => (
            <Each of={[connectionEpoch()]} key={(epoch) => epoch}>
              {() => (
                <BrowserScreen
                  profile={() => conn().profile}
                  client={() => conn().client}
                  user={() => conn().user}
                  profiles={savedProfiles}
                  preferences={appPreferences}
                  initialSource={conn().initialSource}
                  initialPath={conn().initialPath}
                  pendingSharedFiles={pendingSharedFiles}
                  onRemoveSharedFile={removePendingSharedFile}
                  onClearSharedFiles={clearPendingSharedFiles}
                  onSaveProfiles={persistProfiles}
                  onLoginSuccess={completeLogin}
                  onUpdatePreferences={updatePreferences}
                  onLocationChange={recordLocation}
                  onDisconnect={disconnectSession}
                  onToast={showToast}
                />
              )}
            </Each>
          )}
        </If>
      </If>

      <Toaster />
    </View>
  );
}

mount(App);
