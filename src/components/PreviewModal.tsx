import {
  AudioPlayer,
  cleanup,
  effect,
  Image,
  openUrl,
  Scroll,
  signal,
  Text,
  Video,
  View,
} from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import type { FileBrowserClient } from "../api";
import type { ResourceItem } from "../types";
import {
  formatBytes,
  formatDate,
  formatDuration,
  getCategoryVisual,
  getFileCategory,
  joinPath,
} from "../utils";

export interface PreviewTarget {
  source: string;
  dirPath: string;
  item: ResourceItem;
  siblings: ResourceItem[];
}

export interface PreviewModalProps {
  target: () => PreviewTarget | null;
  client: () => FileBrowserClient | null;
  canModify: () => boolean;
  onClose: () => void;
  onSaved: () => void;
  onToast: (message: string) => void;
  onShare: (source: string, path: string) => void;
  onSwitchItem: (nextItem: ResourceItem) => void;
}

export function PreviewModal(props: PreviewModalProps) {
  const loading = signal(false);
  const saving = signal(false);
  const error = signal<string | null>(null);
  const textContent = signal("");
  const originalText = signal("");
  const imageError = signal<string | null>(null);
  const mediaError = signal<string | null>(null);

  // Audio player state
  const audioPlaying = signal(false);
  const audioTime = signal(0);
  const audioDuration = signal(0);
  let activePlayer: AudioPlayer | null = null;

  const disposeAudio = () => {
    if (activePlayer) {
      try {
        activePlayer.pause();
        activePlayer.dispose();
      } catch {
        // ignore
      }
      activePlayer = null;
    }
    audioPlaying.set(false);
    audioTime.set(0);
    audioDuration.set(0);
  };

  cleanup(() => disposeAudio());

  const fullPath = () => {
    const t = props.target();
    if (!t) return "";
    return t.item.path ? t.item.path : joinPath(t.dirPath, t.item.name);
  };

  const category = () => {
    const t = props.target();
    return t ? getFileCategory(t.item) : "other";
  };

  const imageSiblings = () => {
    const t = props.target();
    if (!t) return [];
    return t.siblings.filter((s) => getFileCategory(s) === "image");
  };

  const currentImageIdx = () => {
    const t = props.target();
    if (!t) return -1;
    return imageSiblings().findIndex((s) => s.name === t.item.name);
  };

  effect(() => {
    const t = props.target();
    const cli = props.client();
    disposeAudio();
    error.set(null);
    imageError.set(null);
    mediaError.set(null);
    textContent.set("");
    originalText.set("");

    if (!t || !cli) return;

    const cat = getFileCategory(t.item);
    const path = t.item.path ? t.item.path : joinPath(t.dirPath, t.item.name);

    if (cat === "text") {
      if (t.item.size > 2 * 1024 * 1024) {
        error.set("文件大于 2 MB，请直接下载查看");
        return;
      }
      loading.set(true);
      void cli
        .getTextContent(t.source, path)
        .then(({ text }) => {
          textContent.set(text);
          originalText.set(text);
        })
        .catch((err) => {
          error.set(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          loading.set(false);
        });
    } else if (cat === "audio") {
      try {
        const url = cli.streamUrl(t.source, path, t.item.viewToken);
        const player = new AudioPlayer(url);
        activePlayer = player;
        player.on("load", (e) => {
          if (Number.isFinite(e.duration)) audioDuration.set(e.duration);
        });
        player.on("progress", (e) => {
          audioTime.set(e.currentTime);
          if (Number.isFinite(e.duration)) audioDuration.set(e.duration);
        });
        player.on("end", () => {
          audioPlaying.set(false);
        });
        player.on("error", (e) => {
          mediaError.set(e.message || "音频播放失败");
          audioPlaying.set(false);
        });
      } catch (err) {
        mediaError.set(err instanceof Error ? err.message : String(err));
      }
    }
  });

  const handleSaveText = async () => {
    const t = props.target();
    const cli = props.client();
    if (!t || !cli || saving()) return;
    saving.set(true);
    error.set(null);
    try {
      await cli.updateFileContent(t.source, fullPath(), textContent());
      originalText.set(textContent());
      props.onToast("文件已保存");
      props.onSaved();
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      saving.set(false);
    }
  };

  const handleDownload = async () => {
    const t = props.target();
    const cli = props.client();
    if (!t || !cli) return;
    const url = cli.downloadUrl(t.source, [fullPath()], false);
    const res = await openUrl(url);
    if (!res.opened) {
      props.onToast("无法调用系统浏览器下载");
    }
  };

  const toggleAudio = async () => {
    if (!activePlayer) return;
    if (audioPlaying()) {
      activePlayer.pause();
      audioPlaying.set(false);
    } else {
      try {
        await activePlayer.play();
        audioPlaying.set(true);
      } catch (err) {
        mediaError.set(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const seekAudio = (delta: number) => {
    if (!activePlayer) return;
    const targetSec = Math.max(0, audioTime() + delta);
    activePlayer.seek(targetSec);
    audioTime.set(targetSec);
  };

  const stepImage = (delta: number) => {
    const imgs = imageSiblings();
    const idx = currentImageIdx();
    if (imgs.length <= 1 || idx < 0) return;
    const nextIdx = (idx + delta + imgs.length) % imgs.length;
    props.onSwitchItem(imgs[nextIdx]);
  };

  const isDirty = () => category() === "text" && textContent() !== originalText();

  return (
    <Dialog
      open={props.target() !== null}
      animation="slide"
      backdropClass="bg-background"
      class="flex-1 w-full h-full bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      onOpenChange={(e) => {
        if (!e.open) {
          disposeAudio();
          props.onClose();
        }
      }}
      accessibilityLabel="文件预览"
      testID="preview-modal"
    >
      <If when={props.target()}>
        {(target) => {
          const item = () => target().item;
          const cat = () => getFileCategory(item());
          const visual = () => getCategoryVisual(cat(), item().name);
          const cli = () => props.client();

          return (
            <View class="flex-1">
              {/* Top App Bar */}
              <View class="flex-row items-center gap-2 border-b border-border px-3 py-2.5 bg-card">
                <Button
                  testID="preview-close-btn"
                  onPress={() => {
                    disposeAudio();
                    props.onClose();
                  }}
                  class="h-9 items-center justify-center rounded-lg px-2.5 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">{"< 返回"}</Text>
                </Button>

                <View class="flex-1">
                  <Text class="line-clamp-1 text-sm font-semibold text-foreground">
                    {item().name}
                  </Text>
                  <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                    {`${formatBytes(item().size)} · ${item().type || "file"}`}
                  </Text>
                </View>

                <If when={cat() === "text" && props.canModify()}>
                  <Button
                    testID="preview-save-btn"
                    disabled={saving() || !isDirty()}
                    busy={saving()}
                    onPress={() => void handleSaveText()}
                    class="h-9 items-center justify-center rounded-lg bg-primary px-3 active:bg-primary/90 disabled:opacity-45"
                  >
                    <Text class="text-xs font-semibold text-primary-foreground">
                      {saving() ? "保存中…" : isDirty() ? "保存" : "已保存"}
                    </Text>
                  </Button>
                </If>

                <Button
                  onPress={() => void handleDownload()}
                  class="h-9 items-center justify-center rounded-lg bg-secondary px-2.5 active:bg-secondary/80"
                >
                  <Text class="text-xs font-medium text-secondary-foreground">下载</Text>
                </Button>
              </View>

              {/* Content area */}
              <View class="flex-1">
                {/* IMAGE VIEWER */}
                <If when={cat() === "image"}>
                  <View class="flex-1 bg-black items-center justify-center">
                    <If when={Boolean(cli()) && !imageError()}>
                      <Image
                        src={cli()!.viewUrl(target().source, fullPath(), item().viewToken)}
                        class="w-full flex-1 object-contain"
                        onError={(e) => imageError.set(e.message || "图片加载失败")}
                      />
                    </If>
                    <If when={Boolean(imageError())}>
                      <View class="p-6 items-center gap-2">
                        <Text class="text-sm text-red-400">{imageError() ?? ""}</Text>
                        <Button
                          onPress={() => imageError.set(null)}
                          class="rounded-lg bg-white/15 px-4 py-2"
                        >
                          <Text class="text-xs text-white">重试</Text>
                        </Button>
                      </View>
                    </If>

                    <If when={imageSiblings().length > 1}>
                      <View class="w-full flex-row items-center justify-between border-t border-white/10 bg-black/80 px-4 py-3">
                        <Button
                          onPress={() => stepImage(-1)}
                          class="rounded-xl bg-white/15 px-4 py-2 active:bg-white/25"
                        >
                          <Text class="text-sm font-medium text-white">上一张</Text>
                        </Button>
                        <Text class="text-xs text-white/80">
                          {`${currentImageIdx() + 1} / ${imageSiblings().length}`}
                        </Text>
                        <Button
                          onPress={() => stepImage(1)}
                          class="rounded-xl bg-white/15 px-4 py-2 active:bg-white/25"
                        >
                          <Text class="text-sm font-medium text-white">下一张</Text>
                        </Button>
                      </View>
                    </If>
                  </View>
                </If>

                {/* TEXT / CODE EDITOR */}
                <If when={cat() === "text"}>
                  <View class="flex-1">
                    <If when={loading()}>
                      <View class="flex-1 items-center justify-center">
                        <Text class="text-sm text-muted-foreground">正在读取文件内容…</Text>
                      </View>
                    </If>
                    <If when={!loading() && Boolean(error())}>
                      <View class="p-5 gap-3">
                        <Text class="text-sm text-destructive">{error() ?? ""}</Text>
                      </View>
                    </If>
                    <If when={!loading() && !error()}>
                      <Input
                        testID="text-editor-input"
                        value={textContent()}
                        multiline={true}
                        readonly={!props.canModify()}
                        autoCapitalize="none"
                        autoCorrect={false}
                        onChange={(e) => textContent.set(e.value)}
                        class="flex-1 bg-background p-4 text-sm text-foreground font-mono"
                      />
                    </If>
                  </View>
                </If>

                {/* VIDEO PLAYER */}
                <If when={cat() === "video"}>
                  <View class="flex-1 bg-black items-center justify-center">
                    <If when={Boolean(cli()) && !mediaError()}>
                      <Video
                        src={cli()!.streamUrl(target().source, fullPath(), item().viewToken)}
                        controls={true}
                        class="w-full flex-1"
                        onError={(e) => mediaError.set(e.message || "视频播放失败")}
                      />
                    </If>
                    <If when={Boolean(mediaError())}>
                      <View class="p-6 items-center gap-3">
                        <Text class="text-sm text-red-400">{mediaError() ?? ""}</Text>
                        <Button
                          onPress={() => void handleDownload()}
                          class="rounded-xl bg-primary px-4 py-2"
                        >
                          <Text class="text-sm text-primary-foreground">使用外部播放器/下载</Text>
                        </Button>
                      </View>
                    </If>
                  </View>
                </If>

                {/* AUDIO PLAYER */}
                <If when={cat() === "audio"}>
                  <View class="flex-1 items-center justify-center p-6 gap-5">
                    <View class="h-24 w-24 items-center justify-center rounded-3xl bg-pink-500/15">
                      <Text class="text-2xl font-bold text-pink-600 dark:text-pink-400">AUD</Text>
                    </View>
                    <View class="items-center gap-1">
                      <Text class="text-base font-semibold text-foreground">{item().name}</Text>
                      <Text class="text-xs text-muted-foreground">
                        {`${formatDuration(audioTime())} / ${formatDuration(audioDuration())}`}
                      </Text>
                    </View>
                    <If when={Boolean(mediaError())}>
                      <Text class="text-xs text-destructive">{mediaError() ?? ""}</Text>
                    </If>
                    <View class="flex-row items-center gap-3">
                      <Button
                        onPress={() => seekAudio(-10)}
                        class="h-11 rounded-xl bg-secondary px-4 items-center justify-center active:bg-secondary/80"
                      >
                        <Text class="text-sm font-medium text-secondary-foreground">-10s</Text>
                      </Button>
                      <Button
                        onPress={() => void toggleAudio()}
                        class="h-12 rounded-2xl bg-primary px-7 items-center justify-center active:bg-primary/90"
                      >
                        <Text class="text-base font-semibold text-primary-foreground">
                          {audioPlaying() ? "暂停" : "播放"}
                        </Text>
                      </Button>
                      <Button
                        onPress={() => seekAudio(10)}
                        class="h-11 rounded-xl bg-secondary px-4 items-center justify-center active:bg-secondary/80"
                      >
                        <Text class="text-sm font-medium text-secondary-foreground">+10s</Text>
                      </Button>
                    </View>
                  </View>
                </If>

                {/* OTHER / PDF / ARCHIVE */}
                <If when={cat() === "other" || cat() === "pdf" || cat() === "archive"}>
                  <Scroll class="flex-1" contentClass="p-6 items-center gap-5">
                    <View
                      class={`h-24 w-24 items-center justify-center rounded-3xl ${visual().bgClass}`}
                    >
                      <Text class={`text-2xl font-bold ${visual().textClass}`}>{visual().tag}</Text>
                    </View>

                    <View class="items-center gap-1">
                      <Text class="text-base font-semibold text-foreground">{item().name}</Text>
                      <Text class="text-xs text-muted-foreground">{fullPath()}</Text>
                    </View>

                    <View class="w-full rounded-2xl border border-border bg-card p-4 gap-2.5">
                      <View class="flex-row justify-between">
                        <Text class="text-xs text-muted-foreground">文件大小</Text>
                        <Text class="text-xs font-medium text-foreground">
                          {formatBytes(item().size)}
                        </Text>
                      </View>
                      <View class="flex-row justify-between">
                        <Text class="text-xs text-muted-foreground">MIME 类型</Text>
                        <Text class="text-xs font-medium text-foreground">
                          {item().type || "未知"}
                        </Text>
                      </View>
                      <If when={Boolean(item().modified)}>
                        <View class="flex-row justify-between">
                          <Text class="text-xs text-muted-foreground">修改时间</Text>
                          <Text class="text-xs font-medium text-foreground">
                            {formatDate(item().modified)}
                          </Text>
                        </View>
                      </If>
                    </View>

                    <View class="w-full flex-row gap-3">
                      <Button
                        onPress={() => void handleDownload()}
                        class="flex-1 h-11 items-center justify-center rounded-xl bg-primary active:bg-primary/90"
                      >
                        <Text class="text-sm font-semibold text-primary-foreground">
                          下载文件
                        </Text>
                      </Button>
                      <Button
                        onPress={() => props.onShare(target().source, fullPath())}
                        class="flex-1 h-11 items-center justify-center rounded-xl border border-border bg-secondary active:bg-secondary/80"
                      >
                        <Text class="text-sm font-semibold text-secondary-foreground">
                          创建分享
                        </Text>
                      </Button>
                    </View>
                  </Scroll>
                </If>
              </View>
            </View>
          );
        }}
      </If>
    </Dialog>
  );
}
