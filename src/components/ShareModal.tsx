import { batch, Clipboard, effect, openUrl, Scroll, signal, Text, View } from "nsh";
import type { FileBrowserClient } from "../api";
import type { ShareLink } from "../types";
import {
  Badge,
  Banner,
  Button,
  Card,
  confirmAction,
  DialogHeader,
  EmptyState,
  Field,
  ModalDialog,
  MOTION,
  SectionHeading,
  SegmentedTabs,
  TextInput,
  type ToastTone,
} from "../ui";
import { fileName } from "../utils";

export interface ShareModalProps {
  open: () => boolean;
  client: () => FileBrowserClient | null;
  source: () => string;
  path: () => string;
  onClose: () => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

type ExpiryId = "never" | "1h" | "24h" | "7d";

interface ExpiryOption {
  value: ExpiryId;
  label: string;
  expires: string;
  unit: "hours" | "days";
}

const EXPIRY_OPTIONS: readonly ExpiryOption[] = [
  { value: "never", label: "永久", expires: "", unit: "hours" },
  { value: "1h", label: "1小时", expires: "1", unit: "hours" },
  { value: "24h", label: "24小时", expires: "24", unit: "hours" },
  { value: "7d", label: "7天", expires: "7", unit: "days" },
];

export function ShareModal(props: ShareModalProps) {
  const shares = signal<ShareLink[]>([]);
  const loading = signal(false);
  const creating = signal(false);
  const deleting = signal(false);
  const error = signal<string | null>(null);
  const selectedExpiry = signal<ExpiryId>("24h");
  const password = signal("");

  let loadSeq = 0;

  const loadShares = async () => {
    const cli = props.client();
    const src = props.source();
    const path = props.path();
    if (!cli || !src || !path) return;
    const seq = ++loadSeq;
    batch(() => {
      loading.set(true);
      error.set(null);
    });
    try {
      const list = await cli.listShares(src, path);
      if (seq !== loadSeq) return;
      shares.set(list);
    } catch (err) {
      if (seq !== loadSeq) return;
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === loadSeq) {
        loading.set(false);
      }
    }
  };

  effect(() => {
    if (props.open()) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        batch(() => {
          password.set("");
          selectedExpiry.set("24h");
          error.set(null);
        });
        void loadShares();
      });
      return () => {
        cancelled = true;
      };
    }
  });

  const handleCreate = async () => {
    const cli = props.client();
    if (!cli || creating()) return;
    const opt = EXPIRY_OPTIONS.find((o) => o.value === selectedExpiry()) || EXPIRY_OPTIONS[0];
    batch(() => {
      creating.set(true);
      error.set(null);
    });
    try {
      const created = await cli.createShare({
        source: props.source(),
        path: props.path(),
        expires: opt.expires,
        unit: opt.unit,
        password: password().trim(),
      });
      batch(() => {
        shares.update((prev) => [created, ...prev]);
        password.set("");
      });
      const url = cli.fullShareUrl(created);
      await Clipboard.writeText(url);
      props.onToast("分享链接已创建并复制", "success");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      creating.set(false);
    }
  };

  const handleDelete = async (hash: string) => {
    const cli = props.client();
    if (!cli || deleting()) return;
    const confirmed = await confirmAction({
      title: `删除「${fileName(props.path())}」的分享链接？`,
      description: "删除后此分享链接将立即失效，需要时可重新创建。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (!confirmed) return;
    batch(() => {
      deleting.set(true);
      error.set(null);
    });
    try {
      await cli.deleteShare(hash);
      shares.update((prev) => prev.filter((s) => s.hash !== hash));
      props.onToast("已删除分享链接");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      deleting.set(false);
    }
  };

  const handleCopy = async (share: ShareLink) => {
    const cli = props.client();
    if (!cli) return;
    const url = cli.fullShareUrl(share);
    await Clipboard.writeText(url);
    props.onToast("已复制分享链接", "success");
  };

  const handleOpen = async (share: ShareLink) => {
    const cli = props.client();
    if (!cli) return;
    const url = cli.fullShareUrl(share);
    await openUrl(url);
  };

  return (
    <ModalDialog
      open={props.open()}
      variant="tall"
      accessibilityLabel="分享链接"
      testID="share-modal"
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
    >
      <DialogHeader
        title="分享"
        subtitle={fileName(props.path())}
        onClose={props.onClose}
      />

      <Scroll
        class="flex-1"
        fadingEdgeLength={MOTION.scrollFadingEdge}
        keyboardShouldPersistTaps="handled"
        contentClass="p-4 gap-4"
      >
        {/* Create new share */}
        <Card surface="subtle" class="gap-3.5">
          <SectionHeading title="创建新链接" />

          <View class="gap-1.5">
            <Text class="text-xs text-muted-foreground">有效期</Text>
            <SegmentedTabs
              accessibilityLabel="分享有效期"
              options={EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              value={selectedExpiry()}
              onChange={(e) => selectedExpiry.set(e.value)}
            />
          </View>

          <Field label="访问密码（可选）">
            <TextInput
              size="sm"
              value={password()}
              placeholder="留空表示无需密码"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => password.set(e.value)}
            />
          </Field>

          <Button
            testID="create-share-btn"
            variant="primary"
            size="md"
            disabled={creating()}
            busy={creating()}
            label={creating() ? "正在创建…" : "创建并复制链接"}
            onPress={() => void handleCreate()}
            class="w-full"
          />
        </Card>

        <If when={Boolean(error())}>
          <Banner tone="destructive" message={error() ?? ""} />
        </If>

        {/* Existing shares */}
        <View class="gap-2.5">
          <SectionHeading
            title={loading() ? "正在加载分享…" : `已有分享 (${shares().length})`}
          />

          <If when={!loading() && shares().length === 0}>
            <Card surface="subtle" padding="none">
              <EmptyState icon="link" title="暂无分享链接" />
            </Card>
          </If>

          <Each of={shares()} key={(s) => s.hash}>
            {(share) => (
              <Card testID={`share-item-${share().hash}`} padding="sm" class="gap-2.5">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="flex-1 line-clamp-1 text-xs font-medium text-foreground">
                    {props.client()?.fullShareUrl(share()) ?? share().hash}
                  </Text>
                  <If when={Boolean(share().hasPassword)}>
                    <Badge label="密码保护" tone="warning" />
                  </If>
                </View>

                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs text-muted-foreground tabular-nums">
                    {share().expire && share().expire! > 0
                      ? `过期: ${new Date(share().expire! * 1000).toLocaleString()}`
                      : "永久有效"}
                  </Text>
                  <View class="flex-row gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      label="复制"
                      onPress={() => void handleCopy(share())}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      label="打开"
                      onPress={() => void handleOpen(share())}
                    />
                    <Button
                      testID={`delete-share-${share().hash}`}
                      variant="danger-soft"
                      size="sm"
                      label="删除"
                      busy={deleting()}
                      disabled={deleting()}
                      onPress={() => void handleDelete(share().hash)}
                    />
                  </View>
                </View>
              </Card>
            )}
          </Each>
        </View>
      </Scroll>
    </ModalDialog>
  );
}
