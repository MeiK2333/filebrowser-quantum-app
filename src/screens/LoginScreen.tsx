import { batch, Keyboard, keyboardFrame, safeArea, Scroll, signal, Text, View } from "nsh";
import { ApiError, FileBrowserClient } from "../api";
import type { LoginSuccessPayload } from "../store";
import type { ServerProfile } from "../types";
import {
  Banner,
  Button,
  Card,
  Field,
  Icon,
  IconButton,
  MOTION,
  SectionHeading,
  SelectableCard,
  Switch,
  TextInput,
} from "../ui";
import { normalizeBaseUrl } from "../utils";

export type { LoginSuccessPayload };

export interface LoginScreenProps {
  /** Saved server profiles from the store. */
  profiles: () => ServerProfile[];
  /** Optional disconnect/session error message to display. */
  initialError?: () => string | null;
  /** Number of incoming shared files waiting to be uploaded after login. */
  pendingSharedCount?: () => number;
  /** Invoked after authentication succeeds. */
  onSuccess: (payload: LoginSuccessPayload) => void;
  /** Persists updated server profile list. */
  onSaveProfiles: (profiles: ServerProfile[]) => Promise<void>;
}

export function LoginScreen(props: LoginScreenProps) {
  const first = props.profiles()[0];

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
    batch(() => {
      selectedId.set(p.id);
      name.set(p.name);
      serverUrl.set(p.url);
      username.set(p.username);
      password.set(p.savePassword ? p.password : "");
      savePassword.set(p.savePassword);
      otp.set("");
      error.set(null);
    });
  };

  const startNewProfile = () => {
    batch(() => {
      selectedId.set("");
      name.set("");
      serverUrl.set("");
      username.set("");
      password.set("");
      otp.set("");
      savePassword.set(true);
      error.set(null);
    });
  };

  const deleteProfile = async (id: string) => {
    const next = props.profiles().filter((p) => p.id !== id);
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
      error.set("请输入服务器地址。");
      return;
    }
    if (!userTrimmed) {
      error.set("请输入用户名。");
      return;
    }

    batch(() => {
      connecting.set(true);
      error.set(null);
    });

    try {
      const client = new FileBrowserClient(normalizedUrl);
      await client.login(userTrimmed, pwd, otp());
      const user = await client.getCurrentUser();

      const currentProfiles = props.profiles();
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

      const existingIdx = currentProfiles.findIndex((p) => p.id === profileId);
      const nextProfiles =
        existingIdx >= 0
          ? currentProfiles.map((p, i) => (i === existingIdx ? savedProfile : p))
          : [savedProfile, ...currentProfiles];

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
          error.set("登录失败：用户名、密码或二步验证码错误。");
        } else {
          error.set(`连接失败（HTTP ${err.status}）：${err.message}`);
        }
      } else {
        error.set(`无法连接到服务器：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      connecting.set(false);
    }
  };

  return (
    <View
      testID="login-screen"
      class="flex-1 bg-background pt-[env(safe-area-inset-top)]"
      style={{ paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) }}
    >
      <Scroll
        class="flex-1"
        fadingEdgeLength={MOTION.scrollFadingEdge}
        keyboardShouldPersistTaps="handled"
        contentClass="px-5 py-6 gap-6"
      >
        {/* Brand Header */}
        <View class="items-center gap-2 pt-2">
          <View class="size-14 items-center justify-center rounded-(--radius-lg) bg-primary">
            <Icon name="folder" size="xl" color="primary-foreground" />
          </View>
          <Text role="header" class="text-2xl font-bold text-foreground">
            FileBrowser Quantum
          </Text>
          <Text class="text-xs text-muted-foreground">
            连接到 FileBrowser Quantum 服务器浏览与管理文件
          </Text>
        </View>

        {/* Incoming Share Notice */}
        <If when={(props.pendingSharedCount?.() ?? 0) > 0}>
          <Banner
            tone="info"
            message={`已收到 ${props.pendingSharedCount?.() ?? 0} 个分享文件，登录服务器后即可选择目标目录上传。`}
          />
        </If>

        {/* Saved Server Profiles */}
        <If when={props.profiles().length > 0}>
          <View class="gap-2.5">
            <SectionHeading
              title="已保存的服务器"
              trailing={
                <Button
                  testID="add-server-btn"
                  variant="secondary"
                  size="sm"
                  leadingIcon="plus"
                  label="添加服务器"
                  onPress={startNewProfile}
                />
              }
            />

            <Scroll
              horizontal
              fadingEdgeLength={MOTION.scrollFadingEdge}
              contentClass="flex-row gap-2.5 py-0.5"
            >
              <Each of={props.profiles()} key={(p) => p.id}>
                {(p) => (
                  <SelectableCard
                    selected={selectedId() === p().id}
                    class="flex-row items-center gap-1 ps-3 pe-1.5 py-1.5"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() => selectProfile(p())}
                      class="px-0 py-0"
                    >
                      <View class="gap-0.5">
                        <Text class="text-xs font-semibold text-foreground">{p().name}</Text>
                        <Text class="text-xs text-muted-foreground">
                          {`${p().username}@${p().url.replace(/^https?:\/\//i, "")}`}
                        </Text>
                      </View>
                    </Button>
                    <IconButton
                      icon="close"
                      size="sm"
                      variant="ghost"
                      accessibilityLabel={`移除服务器 ${p().name}`}
                      onPress={() => void deleteProfile(p().id)}
                    />
                  </SelectableCard>
                )}
              </Each>
            </Scroll>
          </View>
        </If>

        {/* Connection Form */}
        <Card class="gap-4">
          <Field label="备注名称（可选）">
            <TextInput
              testID="login-name-input"
              value={name()}
              placeholder="例如：我的 NAS"
              autoCorrect={false}
              onChange={(e) => name.set(e.value)}
            />
          </Field>

          <Field label="服务器地址">
            <TextInput
              testID="login-url-input"
              value={serverUrl()}
              placeholder="https://files.example.com 或 http://IP:端口"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => serverUrl.set(e.value)}
            />
          </Field>

          <Field label="用户名">
            <TextInput
              testID="login-username-input"
              value={username()}
              placeholder="输入用户名"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              onChange={(e) => username.set(e.value)}
            />
          </Field>

          <Field
            label="密码"
            trailing={
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={showPassword() ? "eyeOff" : "eye"}
                label={showPassword() ? "隐藏" : "显示"}
                onPress={() => showPassword.update((v) => !v)}
              />
            }
          >
            <TextInput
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
            />
          </Field>

          <If when={showOtpField()}>
            <Field label="二步验证码 (TOTP)">
              <TextInput
                testID="login-otp-input"
                value={otp()}
                placeholder="6 位数字验证码"
                keyboardType="numeric"
                autoCapitalize="none"
                autoCorrect={false}
                onChange={(e) => otp.set(e.value)}
                onSubmit={() => void handleConnect()}
              />
            </Field>
          </If>

          <View class="flex-row items-center justify-between gap-2 pt-0.5">
            <Switch
              checked={savePassword()}
              label="记住密码"
              onChange={(e) => savePassword.set(e.checked)}
            />

            <Button
              variant="ghost"
              size="sm"
              label={showOtpField() ? "收起验证码" : "二步验证码"}
              onPress={() => showOtpField.update((v) => !v)}
            />
          </View>

          <If when={Boolean(error())}>
            <Banner testID="login-error" tone="destructive" message={error() ?? ""} />
          </If>

          <Button
            testID="login-connect-btn"
            variant="primary"
            size="lg"
            disabled={connecting()}
            busy={connecting()}
            label={connecting() ? "正在连接…" : "连接并登录"}
            onPress={() => void handleConnect()}
            class="w-full mt-1"
          />
        </Card>
      </Scroll>
    </View>
  );
}
