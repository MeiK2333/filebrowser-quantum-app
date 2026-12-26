import { Keyboard, Scroll, signal, Text, View } from "nsh";
import { Button, Input, Switch } from "nsh/base";
import { ApiError, FileBrowserClient } from "../api";
import type { ServerProfile, UserInfo } from "../types";
import { normalizeBaseUrl } from "../utils";

export interface LoginSuccessPayload {
  profile: ServerProfile;
  client: FileBrowserClient;
  user: UserInfo;
  profiles: ServerProfile[];
}

export interface LoginScreenProps {
  initialProfiles: () => ServerProfile[];
  initialError?: () => string | null;
  onSuccess: (payload: LoginSuccessPayload) => void;
  onSaveProfiles: (profiles: ServerProfile[]) => Promise<void>;
}

export function LoginScreen(props: LoginScreenProps) {
  const profiles = signal<ServerProfile[]>(props.initialProfiles());
  const first = profiles()[0];

  const selectedId = signal<string>(first?.id ?? "");
  const name = signal<string>(first?.name ?? "");
  const serverUrl = signal<string>(first?.url ?? "");
  const username = signal<string>(first?.username ?? "");
  const password = signal<string>(first?.savePassword ? first.password : "");
  const otp = signal<string>("");
  const showPassword = signal<boolean>(false);
  const savePassword = signal<boolean>(first?.savePassword ?? true);
  const showOtpField = signal<boolean>(false);
  const connecting = signal<boolean>(false);
  const error = signal<string | null>(props.initialError?.() ?? null);

  const selectProfile = (p: ServerProfile) => {
    selectedId.set(p.id);
    name.set(p.name);
    serverUrl.set(p.url);
    username.set(p.username);
    password.set(p.savePassword ? p.password : "");
    savePassword.set(p.savePassword);
    otp.set("");
    error.set(null);
  };

  const startNewProfile = () => {
    selectedId.set("");
    name.set("");
    serverUrl.set("");
    username.set("");
    password.set("");
    otp.set("");
    savePassword.set(true);
    error.set(null);
  };

  const deleteProfile = async (id: string) => {
    const next = profiles().filter((p) => p.id !== id);
    profiles.set(next);
    await props.onSaveProfiles(next);
    if (selectedId() === id) {
      if (next.length > 0) {
        selectProfile(next[0]);
      } else {
        startNewProfile();
      }
    }
  };

  const handleConnect = async () => {
    Keyboard.dismiss();
    const normalizedUrl = normalizeBaseUrl(serverUrl());
    const userTrimmed = username().trim();
    const pwd = password();

    if (!normalizedUrl) {
      error.set("请输入 FileBrowser Quantum 服务器地址");
      return;
    }
    if (!userTrimmed) {
      error.set("请输入用户名");
      return;
    }

    connecting.set(true);
    error.set(null);

    try {
      const client = new FileBrowserClient(normalizedUrl);
      await client.login(userTrimmed, pwd, otp());
      const user = await client.getCurrentUser();

      const profileId =
        selectedId() || `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const savedProfile: ServerProfile = {
        id: profileId,
        name: name().trim() || normalizedUrl.replace(/^https?:\/\//i, ""),
        url: normalizedUrl,
        username: userTrimmed,
        password: savePassword() ? pwd : "",
        savePassword: savePassword(),
      };

      const existingIdx = profiles().findIndex((p) => p.id === profileId);
      const nextProfiles =
        existingIdx >= 0
          ? profiles().map((p, i) => (i === existingIdx ? savedProfile : p))
          : [savedProfile, ...profiles()];

      profiles.set(nextProfiles);
      await props.onSaveProfiles(nextProfiles);

      props.onSuccess({
        profile: savedProfile,
        client,
        user,
        profiles: nextProfiles,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          error.set("登录失败：用户名、密码或二步验证码错误");
        } else {
          error.set(`连接失败 (HTTP ${err.status})：${err.message}`);
        }
      } else {
        error.set(
          `无法连接到服务器：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      connecting.set(false);
    }
  };

  return (
    <View
      testID="login-screen"
      class="flex-1 bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      <Scroll
        class="flex-1"
        keyboardShouldPersistTaps="handled"
        contentClass="px-5 py-6 gap-5"
      >
        {/* Hero Brand Header */}
        <View class="items-center gap-2 pt-2">
          <View class="h-14 w-14 items-center justify-center rounded-2xl bg-primary">
            <Text class="text-xl font-bold text-primary-foreground">FQ</Text>
          </View>
          <Text class="text-2xl font-bold text-foreground">FileBrowser Quantum</Text>
          <Text class="text-xs text-muted-foreground">
            连接到任意 FileBrowser Quantum 服务器管理文件
          </Text>
        </View>

        {/* Saved Server Profiles */}
        <If when={profiles().length > 0}>
          <View class="gap-2">
            <View class="flex-row items-center justify-between">
              <Text class="text-xs font-semibold text-muted-foreground">已保存的服务器</Text>
              <Button
                testID="add-server-btn"
                onPress={startNewProfile}
                class="rounded-lg bg-secondary px-2.5 py-1 active:bg-secondary/80"
              >
                <Text class="text-xs font-medium text-secondary-foreground">+ 添加服务器</Text>
              </Button>
            </View>

            <Scroll horizontal contentClass="flex-row gap-2.5 py-0.5">
              <Each of={profiles()} key={(p) => p.id}>
                {(p) => (
                  <View
                    class={
                      selectedId() === p().id
                        ? "rounded-xl border border-primary bg-primary/10 px-3 py-2 flex-row items-center gap-2"
                        : "rounded-xl border border-border bg-card px-3 py-2 flex-row items-center gap-2"
                    }
                  >
                    <Button onPress={() => selectProfile(p())} class="gap-0.5">
                      <Text class="text-xs font-semibold text-foreground">{p().name}</Text>
                      <Text class="text-[11px] text-muted-foreground">
                        {`${p().username}@${p().url.replace(/^https?:\/\//i, "")}`}
                      </Text>
                    </Button>
                    <Button
                      onPress={() => void deleteProfile(p().id)}
                      class="ml-1 rounded-md px-1.5 py-0.5 active:bg-destructive/20"
                    >
                      <Text class="text-xs text-muted-foreground">×</Text>
                    </Button>
                  </View>
                )}
              </Each>
            </Scroll>
          </View>
        </If>

        {/* Connection Form Card */}
        <View class="rounded-2xl border border-border bg-card p-4 gap-3.5">
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">备注名称（可选）</Text>
            <Input
              testID="login-name-input"
              value={name()}
              placeholder="例如：我的 NAS / 家用服务器"
              autoCorrect={false}
              onChange={(e) => name.set(e.value)}
              class="h-11 rounded-xl border border-input bg-background px-3.5 text-sm text-foreground"
            />
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">服务器地址 (URL)</Text>
            <Input
              testID="login-url-input"
              value={serverUrl()}
              placeholder="https://files.example.com 或 http://IP:端口"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => serverUrl.set(e.value)}
              class="h-11 rounded-xl border border-input bg-background px-3.5 text-sm text-foreground"
            />
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">用户名</Text>
            <Input
              testID="login-username-input"
              value={username()}
              placeholder="输入用户名"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              onChange={(e) => username.set(e.value)}
              class="h-11 rounded-xl border border-input bg-background px-3.5 text-sm text-foreground"
            />
          </View>

          <View class="gap-1.5">
            <View class="flex-row items-center justify-between">
              <Text class="text-xs font-medium text-muted-foreground">密码</Text>
              <Button onPress={() => showPassword.update((v) => !v)} class="px-1">
                <Text class="text-xs text-primary">{showPassword() ? "隐藏" : "显示"}</Text>
              </Button>
            </View>
            <Input
              testID="login-password-input"
              value={password()}
              placeholder="输入密码"
              masked={!showPassword()}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              returnKeyType="go"
              onChange={(e) => password.set(e.value)}
              onSubmit={() => void handleConnect()}
              class="h-11 rounded-xl border border-input bg-background px-3.5 text-sm text-foreground"
            />
          </View>

          {/* Optional 2FA OTP */}
          <If when={showOtpField()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">二步验证码 (TOTP)</Text>
              <Input
                testID="login-otp-input"
                value={otp()}
                placeholder="6 位数字验证码"
                keyboardType="numeric"
                autoCapitalize="none"
                autoCorrect={false}
                onChange={(e) => otp.set(e.value)}
                onSubmit={() => void handleConnect()}
                class="h-11 rounded-xl border border-input bg-background px-3.5 text-sm text-foreground"
              />
            </View>
          </If>

          <View class="flex-row items-center justify-between pt-0.5">
            <View class="flex-row items-center gap-2">
              <Switch
                checked={savePassword()}
                onChange={(e) => savePassword.set(e.checked)}
                trackClass="h-6 w-11 rounded-full bg-muted p-0.5 checked:bg-primary"
                thumbClass="h-5 w-5 rounded-full bg-background checked:translate-x-5"
              />
              <Text class="text-xs text-muted-foreground">记住密码</Text>
            </View>

            <Button onPress={() => showOtpField.update((v) => !v)} class="px-1.5 py-1">
              <Text class="text-xs text-primary">
                {showOtpField() ? "收起 2FA" : "需要 2FA 验证码?"}
              </Text>
            </Button>
          </View>

          <If when={Boolean(error())}>
            <View
              testID="login-error"
              class="rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5"
            >
              <Text class="text-xs text-destructive">{error() ?? ""}</Text>
            </View>
          </If>

          <Button
            testID="login-connect-btn"
            disabled={connecting()}
            busy={connecting()}
            onPress={() => void handleConnect()}
            class="h-12 items-center justify-center rounded-xl bg-primary active:bg-primary/90 disabled:opacity-50 mt-1"
          >
            <Text class="text-base font-semibold text-primary-foreground">
              {connecting() ? "正在连接…" : "连接并登录"}
            </Text>
          </Button>
        </View>
      </Scroll>
    </View>
  );
}
