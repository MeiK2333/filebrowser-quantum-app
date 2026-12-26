import { Clipboard, effect, openUrl, Scroll, signal, Text, View } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import type { FileBrowserClient } from "../api";
import type { ShareLink } from "../types";
import { fileName } from "../utils";

export interface ShareModalProps {
  open: () => boolean;
  client: () => FileBrowserClient | null;
  source: () => string;
  path: () => string;
  onClose: () => void;
  onToast: (message: string) => void;
}

type ExpiryOption = {
  id: string;
  label: string;
  expires: string;
  unit: "hours" | "days";
};

const EXPIRY_OPTIONS: ExpiryOption[] = [
  { id: "never", label: "永久", expires: "", unit: "hours" },
  { id: "1h", label: "1小时", expires: "1", unit: "hours" },
  { id: "24h", label: "24小时", expires: "24", unit: "hours" },
  { id: "7d", label: "7天", expires: "7", unit: "days" },
];

export function ShareModal(props: ShareModalProps) {
  const shares = signal<ShareLink[]>([]);
  const loading = signal(false);
  const creating = signal(false);
  const error = signal<string | null>(null);
  const selectedExpiry = signal<string>("24h");
  const password = signal("");

  const loadShares = async () => {
    const cli = props.client();
    if (!cli || !props.source() || !props.path()) return;
    loading.set(true);
    error.set(null);
    try {
      const list = await cli.listShares(props.source(), props.path());
      shares.set(list);
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      loading.set(false);
    }
  };

  effect(() => {
    if (props.open()) {
      password.set("");
      selectedExpiry.set("24h");
      void loadShares();
    }
  });

  const handleCreate = async () => {
    const cli = props.client();
    if (!cli || creating()) return;
    const opt = EXPIRY_OPTIONS.find((o) => o.id === selectedExpiry()) || EXPIRY_OPTIONS[0];
    creating.set(true);
    error.set(null);
    try {
      const created = await cli.createShare({
        source: props.source(),
        path: props.path(),
        expires: opt.expires,
        unit: opt.unit,
        password: password().trim(),
      });
      shares.update((prev) => [created, ...prev]);
      password.set("");
      const url = cli.fullShareUrl(created);
      await Clipboard.writeText(url);
      props.onToast("分享链接已创建并复制到剪贴板");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      creating.set(false);
    }
  };

  const handleDelete = async (hash: string) => {
    const cli = props.client();
    if (!cli) return;
    try {
      await cli.deleteShare(hash);
      shares.update((prev) => prev.filter((s) => s.hash !== hash));
      props.onToast("已删除分享链接");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopy = async (share: ShareLink) => {
    const cli = props.client();
    if (!cli) return;
    const url = cli.fullShareUrl(share);
    await Clipboard.writeText(url);
    props.onToast("已复制分享链接");
  };

  const handleOpen = async (share: ShareLink) => {
    const cli = props.client();
    if (!cli) return;
    const url = cli.fullShareUrl(share);
    await openUrl(url);
  };

  return (
    <Dialog
      open={props.open()}
      animation="slide"
      backdropClass="bg-black/55 items-center justify-center px-4 py-8"
      class="w-full max-w-[420px] max-h-[560px] rounded-2xl border border-border bg-card overflow-hidden"
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      accessibilityLabel="分享链接"
      testID="share-modal"
    >
      <View class="flex-row items-center justify-between border-b border-border px-4 py-3.5">
        <View class="flex-1 pr-2">
          <Text class="text-base font-semibold text-card-foreground">分享管理</Text>
          <Text class="line-clamp-1 text-xs text-muted-foreground">
            {fileName(props.path())}
          </Text>
        </View>
        <Button onPress={props.onClose} class="rounded-lg px-2.5 py-1 active:bg-muted">
          <Text class="text-sm text-muted-foreground">关闭</Text>
        </Button>
      </View>

      <Scroll class="flex-1" contentClass="p-4 gap-4">
        {/* Create new share */}
        <View class="rounded-xl border border-border bg-muted/25 p-3.5 gap-3">
          <Text class="text-sm font-semibold text-foreground">创建新分享链接</Text>

          <View class="gap-1.5">
            <Text class="text-xs text-muted-foreground">有效期</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={EXPIRY_OPTIONS} key={(o) => o.id}>
                {(opt) => (
                  <Button
                    onPress={() => selectedExpiry.set(opt().id)}
                    class={
                      selectedExpiry() === opt().id
                        ? "rounded-lg bg-primary px-3 py-1.5"
                        : "rounded-lg border border-border bg-background px-3 py-1.5"
                    }
                  >
                    <Text
                      class={
                        selectedExpiry() === opt().id
                          ? "text-xs font-medium text-primary-foreground"
                          : "text-xs font-medium text-foreground"
                      }
                    >
                      {opt().label}
                    </Text>
                  </Button>
                )}
              </Each>
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs text-muted-foreground">访问密码（可选）</Text>
            <Input
              value={password()}
              placeholder="留空表示无需密码"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => password.set(e.value)}
              class="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
            />
          </View>

          <Button
            testID="create-share-btn"
            disabled={creating()}
            busy={creating()}
            onPress={() => void handleCreate()}
            class="h-10 items-center justify-center rounded-xl bg-primary active:bg-primary/90 disabled:opacity-50"
          >
            <Text class="text-sm font-medium text-primary-foreground">
              {creating() ? "正在创建…" : "创建并复制链接"}
            </Text>
          </Button>
        </View>

        <If when={Boolean(error())}>
          <View class="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-xs text-destructive">{error() ?? ""}</Text>
          </View>
        </If>

        {/* Existing shares */}
        <View class="gap-2">
          <Text class="text-xs font-semibold text-muted-foreground">
            {loading() ? "正在加载已有分享…" : `已有分享 (${shares().length})`}
          </Text>

          <If when={!loading() && shares().length === 0}>
            <View class="items-center rounded-xl border border-dashed border-border py-6">
              <Text class="text-xs text-muted-foreground">暂无分享链接</Text>
            </View>
          </If>

          <Each of={shares()} key={(s) => s.hash}>
            {(share) => (
              <View class="rounded-xl border border-border bg-background p-3 gap-2">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="flex-1 line-clamp-1 text-xs font-medium text-foreground">
                    {props.client()?.fullShareUrl(share()) ?? share().hash}
                  </Text>
                  <If when={Boolean(share().hasPassword)}>
                    <View class="rounded bg-amber-500/15 px-1.5 py-0.5">
                      <Text class="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        密码保护
                      </Text>
                    </View>
                  </If>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] text-muted-foreground">
                    {share().expire && share().expire! > 0
                      ? `过期: ${new Date(share().expire! * 1000).toLocaleString()}`
                      : "永久有效"}
                  </Text>
                  <View class="flex-row gap-2">
                    <Button
                      onPress={() => void handleCopy(share())}
                      class="rounded-lg bg-secondary px-2.5 py-1 active:bg-secondary/80"
                    >
                      <Text class="text-xs font-medium text-secondary-foreground">复制</Text>
                    </Button>
                    <Button
                      onPress={() => void handleOpen(share())}
                      class="rounded-lg bg-secondary px-2.5 py-1 active:bg-secondary/80"
                    >
                      <Text class="text-xs font-medium text-secondary-foreground">打开</Text>
                    </Button>
                    <Button
                      onPress={() => void handleDelete(share().hash)}
                      class="rounded-lg bg-destructive/15 px-2.5 py-1 active:bg-destructive/25"
                    >
                      <Text class="text-xs font-medium text-destructive">删除</Text>
                    </Button>
                  </View>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </Dialog>
  );
}
