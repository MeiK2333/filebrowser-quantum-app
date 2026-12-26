import { batch, Keyboard, safeArea, Scroll, signal, Text, View } from "nsh";
import { ApiError, FileBrowserClient } from "../api";
import type { LoginSuccessPayload } from "../store";
import type { AppPreferences, ServerProfile, ThemeScheme, UserInfo } from "../types";
import {
  Badge,
  Banner,
  Button,
  Card,
  confirmAction,
  DialogHeader,
  Field,
  Icon,
  IconButton,
  ModalDialog,
  MOTION,
  SectionHeading,
  SegmentedTabs,
  Select,
  showToast,
  Switch,
  TextInput,
  type TabOption,
} from "../ui";
import { normalizeBaseUrl } from "../utils";

const THEME_OPTIONS: readonly TabOption<ThemeScheme>[] = [
  { value: "system", label: "跟随系统", testID: "theme-system" },
  { value: "light", label: "浅色", testID: "theme-light" },
  { value: "dark", label: "深色", testID: "theme-dark" },
];

const CONCURRENT_DOWNLOAD_OPTIONS = Array.from({ length: 10 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));

function isCurrentProfile(p: ServerProfile, current: ServerProfile): boolean {
  return p.id === current.id || (p.url === current.url && p.username === current.username);
}

function loginErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.status === 401
      ? "登录失败：用户名、密码或二步验证码错误。"
      : `连接失败（HTTP ${err.status}）：${err.message}`;
  }
  return `无法连接到服务器：${err instanceof Error ? err.message : String(err)}`;
}

export interface SettingsViewProps {
  profile: () => ServerProfile;
  user: () => UserInfo;
  profiles: () => ServerProfile[];
  preferences: () => AppPreferences;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onSaveProfiles: (profiles: ServerProfile[]) => Promise<void>;
  onSwitchAccount: (payload: LoginSuccessPayload) => void;
  onDisconnect: () => void;
}

export function SettingsView(props: SettingsViewProps) {
  const dialogOpen = signal(false);
  const editingId = signal<string | null>(null);
  const connectMode = signal(false);
  const fName = signal("");
  const fUrl = signal("");
  const fUsername = signal("");
  const fPassword = signal("");
  const fOtp = signal("");
  const fSavePassword = signal(true);
  const showPassword = signal(false);
  const dialogBusy = signal(false);
  const dialogError = signal<string | null>(null);
  const connectingId = signal<string | null>(null);

  const isBusy = () => dialogBusy() || connectingId() !== null;
  const dialogTitle = () =>
    connectMode() ? "连接账号" : editingId() ? "编辑账号" : "新增账号";
  const concurrentValue = () =>
    String(Math.max(1, Math.min(10, Math.round(props.preferences().maxConcurrentDownloads || 2))));

  const openAddDialog = () => {
    batch(() => {
      editingId.set(null);
      connectMode.set(false);
      fName.set("");
      fUrl.set("");
      fUsername.set("");
      fPassword.set("");
      fOtp.set("");
      fSavePassword.set(true);
      showPassword.set(false);
      dialogError.set(null);
      dialogOpen.set(true);
    });
  };

  const openProfileDialog = (p: ServerProfile, forConnect: boolean) => {
    batch(() => {
      editingId.set(p.id);
      connectMode.set(forConnect);
      fName.set(p.name);
      fUrl.set(p.url);
      fUsername.set(p.username);
      fPassword.set(p.savePassword ? p.password : "");
      fOtp.set("");
      fSavePassword.set(forConnect ? true : p.savePassword);
      showPassword.set(false);
      dialogError.set(null);
      dialogOpen.set(true);
    });
  };

  const closeDialog = () => {
    if (!dialogBusy()) dialogOpen.set(false);
  };

  const loginAndSwitch = async (input: {
    id: string | null;
    name: string;
    url: string;
    username: string;
    password: string;
    savePassword: boolean;
    otp: string;
  }): Promise<void> => {
    const client = new FileBrowserClient(input.url);
    await client.login(input.username, input.password, input.otp);
    const user = await client.getCurrentUser();
    const savedProfile: ServerProfile = {
      id: input.id ?? `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim() || input.url.replace(/^https?:\/\//i, ""),
      url: input.url,
      username: input.username,
      password: input.savePassword ? input.password : "",
      savePassword: input.savePassword,
    };
    const list = props.profiles();
    const nextProfiles = list.some((p) => p.id === savedProfile.id)
      ? list.map((p) => (p.id === savedProfile.id ? savedProfile : p))
      : [savedProfile, ...list];

    await props.onSaveProfiles(nextProfiles);
    props.onSwitchAccount({ profile: savedProfile, client, user, profiles: nextProfiles });
  };

  const handleDialogSubmit = async () => {
    Keyboard.dismiss();
    if (dialogBusy()) return;

    const url = normalizeBaseUrl(fUrl());
    const username = fUsername().trim();
    const password = fPassword();
    if (!url) {
      dialogError.set("请输入服务器地址。");
      return;
    }
    if (!username) {
      dialogError.set("请输入用户名。");
      return;
    }
    if (!connectMode()) {
      const isDuplicate = props.profiles().some(
        (p) =>
          p.id !== editingId() &&
          normalizeBaseUrl(p.url) === url &&
          p.username.trim() === username,
      );
      if (isDuplicate) {
        dialogError.set("已存在相同服务器地址和用户名的账号。");
        return;
      }
    }
    if (!password) {
      dialogError.set(connectMode() ? "请输入密码以连接。" : "请输入密码以验证账号。");
      return;
    }

    batch(() => {
      dialogBusy.set(true);
      dialogError.set(null);
    });
    try {
      if (connectMode()) {
        await loginAndSwitch({
          id: editingId(),
          name: fName(),
          url,
          username,
          password,
          savePassword: fSavePassword(),
          otp: fOtp(),
        });
      } else {
        const client = new FileBrowserClient(url);
        try {
          await client.login(username, password, fOtp());
        } catch (err) {
          dialogError.set(loginErrorMessage(err));
          return;
        }
        const savedProfile: ServerProfile = {
          id: editingId() ?? `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: fName().trim() || url.replace(/^https?:\/\//i, ""),
          url,
          username,
          password: fSavePassword() ? password : "",
          savePassword: fSavePassword(),
        };
        const list = props.profiles();
        const next = list.some((p) => p.id === savedProfile.id)
          ? list.map((p) => (p.id === savedProfile.id ? savedProfile : p))
          : [savedProfile, ...list];
        await props.onSaveProfiles(next);
        showToast("已验证并保存账号", "success");
      }
      dialogOpen.set(false);
    } catch (err) {
      dialogError.set(
        connectMode()
          ? loginErrorMessage(err)
          : `保存失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      dialogBusy.set(false);
    }
  };

  const handleConnectRow = async (p: ServerProfile) => {
    if (!p.savePassword || !p.password) {
      openProfileDialog(p, true);
      return;
    }
    connectingId.set(p.id);
    try {
      await loginAndSwitch({
        id: p.id,
        name: p.name,
        url: p.url,
        username: p.username,
        password: p.password,
        savePassword: true,
        otp: "",
      });
    } catch (err) {
      showToast(loginErrorMessage(err), "error");
    } finally {
      connectingId.set(null);
    }
  };

  const handleDeleteRow = async (p: ServerProfile) => {
    const active = isCurrentProfile(p, props.profile());
    const ok = await confirmAction({
      title: `删除账号「${p.name}」？`,
      description: active
        ? "将从已保存账号中移除，当前已建立的连接不会断开。"
        : `${p.username} · ${p.url}`,
      confirmLabel: "删除",
      destructive: true,
    });
    if (!ok) return;
    await props.onSaveProfiles(props.profiles().filter((item) => item.id !== p.id));
  };

  return (
    <View testID="settings-view" class="flex-1 bg-background min-h-0">
      <Scroll
        testID="settings-scroll"
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class="flex-1"
        keyboardShouldPersistTaps="handled"
        contentClass="p-4 gap-6 pb-6"
      >
        {/* 1. Account */}
        <View class="gap-2.5">
          <SectionHeading
            title="账号"
            trailing={
              <Button
                testID="account-add-btn"
                variant="secondary"
                size="sm"
                leadingIcon="plus"
                label="新增账号"
                disabled={isBusy()}
                onPress={openAddDialog}
              />
            }
          />

          <Card padding="md" class="gap-3">
            <View class="flex-row items-center gap-3">
              <View class="size-11 items-center justify-center rounded-(--radius) bg-primary/15">
                <Icon name="server" size="md" color="primary" />
              </View>
              <View class="flex-1 min-w-0 gap-0.5">
                <View class="flex-row items-center gap-2">
                  <Text class="line-clamp-1 flex-1 text-base font-semibold text-foreground">
                    {props.profile().name}
                  </Text>
                  <Badge label="当前连接" tone="primary" />
                </View>
                <Text class="line-clamp-1 text-xs text-muted-foreground">
                  {props.profile().url}
                </Text>
                <Text class="line-clamp-1 text-xs text-muted-foreground">
                  {`用户：${props.user().username}`}
                </Text>
              </View>
            </View>
            <Button
              testID="logout-btn"
              variant="danger-soft"
              size="sm"
              leadingIcon="logOut"
              label="断开连接"
              disabled={isBusy()}
              onPress={props.onDisconnect}
            />
          </Card>

          <If
            when={props.profiles().length > 0}
            else={
              <Text class="px-1 py-1 text-xs text-muted-foreground">
                暂无已保存的账号，点击「新增账号」添加。
              </Text>
            }
          >
            <View class="gap-2">
              <Each of={props.profiles()} key={(p) => p.id}>
                {(p) => {
                  const current = () => isCurrentProfile(p(), props.profile());
                  return (
                    <Card padding="sm" class="flex-row items-center gap-2">
                      <View class="flex-1 min-w-0 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <Text class="line-clamp-1 text-sm font-medium text-foreground">
                            {p().name}
                          </Text>
                          <If when={current()}>
                            <Badge label="当前" tone="primary" />
                          </If>
                        </View>
                        <Text class="line-clamp-1 text-xs text-muted-foreground">
                          {`${p().username} · ${p().url}`}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1">
                        <If when={!current()}>
                          <Button
                            testID={`account-connect-${p().id}`}
                            variant="outline"
                            size="sm"
                            label="连接"
                            accessibilityLabel={`连接账号 ${p().name}`}
                            disabled={isBusy()}
                            busy={connectingId() === p().id}
                            onPress={() => void handleConnectRow(p())}
                          />
                        </If>
                        <IconButton
                          testID={`account-edit-${p().id}`}
                          icon="edit"
                          size="sm"
                          variant="ghost"
                          accessibilityLabel={`编辑账号 ${p().name}`}
                          disabled={isBusy()}
                          onPress={() => openProfileDialog(p(), false)}
                        />
                        <IconButton
                          testID={`account-delete-${p().id}`}
                          icon="trash"
                          size="sm"
                          variant="ghost"
                          accessibilityLabel={`删除账号 ${p().name}`}
                          disabled={isBusy()}
                          onPress={() => void handleDeleteRow(p())}
                        />
                      </View>
                    </Card>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>

        {/* 2. Download */}
        <View class="gap-2.5">
          <SectionHeading title="下载" />
          <Card padding="md">
            <View class="flex-row items-center justify-between gap-3">
              <Text class="text-sm text-foreground">同时下载任务数</Text>
              <Select
                testID="concurrent-downloads-select"
                accessibilityLabel="同时下载任务数"
                options={CONCURRENT_DOWNLOAD_OPTIONS}
                value={concurrentValue()}
                onChange={(value) =>
                  props.onUpdatePreferences({ maxConcurrentDownloads: Number(value) })
                }
                class="w-24"
              />
            </View>
          </Card>
        </View>

        {/* 3. General */}
        <View class="gap-2.5">
          <SectionHeading title="常规" />
          <Card padding="md" class="gap-2.5">
            <Text class="text-sm text-foreground">外观</Text>
            <SegmentedTabs
              accessibilityLabel="外观模式"
              options={THEME_OPTIONS}
              value={props.preferences().themeScheme}
              onChange={(e) => props.onUpdatePreferences({ themeScheme: e.value })}
            />
          </Card>
        </View>
      </Scroll>

      {/* ACCOUNT ADD / EDIT / CONNECT DIALOG */}
      <ModalDialog
        open={dialogOpen()}
        variant="modal"
        accessibilityLabel={dialogTitle()}
        closeOnBackdropPress={!dialogBusy()}
        closeOnEscape={!dialogBusy()}
        testID="account-dialog"
        onOpenChange={(e) => {
          if (!e.open) closeDialog();
        }}
      >
        <DialogHeader
          title={dialogTitle()}
          onClose={closeDialog}
          closeTestID="account-dialog-close"
        />
        <Scroll
          class="max-h-96 min-h-0 shrink"
          keyboardShouldPersistTaps="handled"
          contentClass="p-4 gap-3.5"
        >
          <Field label="备注名称（可选）">
            <TextInput
              testID="account-name-input"
              value={fName()}
              placeholder="例如：我的 NAS"
              autoCorrect={false}
              onChange={(e) => fName.set(e.value)}
            />
          </Field>
          <Field label="服务器地址">
            <TextInput
              testID="account-url-input"
              value={fUrl()}
              placeholder="https://files.example.com 或 http://IP:端口"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => fUrl.set(e.value)}
            />
          </Field>
          <Field label="用户名">
            <TextInput
              testID="account-username-input"
              value={fUsername()}
              placeholder="输入用户名"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              onChange={(e) => fUsername.set(e.value)}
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
              testID="account-password-input"
              value={fPassword()}
              placeholder={connectMode() ? "输入密码以连接" : "输入密码"}
              masked={!showPassword()}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              onChange={(e) => fPassword.set(e.value)}
              onSubmit={() => void handleDialogSubmit()}
            />
          </Field>
          <Field label="二步验证码（可选）">
            <TextInput
              testID="account-otp-input"
              value={fOtp()}
              placeholder="6 位数字验证码"
              keyboardType="numeric"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => fOtp.set(e.value)}
            />
          </Field>
          <Switch
            checked={fSavePassword()}
            label="记住密码"
            onChange={(e) => fSavePassword.set(e.checked)}
          />
        </Scroll>
        <View
          class="shrink-0 gap-2.5 border-t border-border px-4 pt-3"
          style={{ paddingBottom: Math.max(12, safeArea().bottom) }}
        >
          <If when={Boolean(dialogError())}>
            <Banner
              testID="account-dialog-error"
              tone="destructive"
              message={dialogError() ?? ""}
            />
          </If>
          <View class="flex-row justify-end gap-2">
            <Button
              testID="account-dialog-cancel"
              variant="outline"
              label="取消"
              disabled={dialogBusy()}
              onPress={closeDialog}
            />
            <Button
              testID="account-dialog-confirm"
              variant="primary"
              label={
                dialogBusy()
                  ? connectMode()
                    ? "正在连接…"
                    : "验证中…"
                  : connectMode()
                    ? "登录并切换"
                    : "保存"
              }
              disabled={dialogBusy()}
              busy={dialogBusy()}
              onPress={() => void handleDialogSubmit()}
            />
          </View>
        </View>
      </ModalDialog>
    </View>
  );
}
