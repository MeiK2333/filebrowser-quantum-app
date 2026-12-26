import {
  AudioPlayer,
  batch,
  cleanup,
  effect,
  Image,
  keymap,
  openUrl,
  Scroll,
  signal,
  Text,
  Video,
  View,
} from "nsh";
import type { FileBrowserClient } from "../api";
import type { ResourceItem } from "../types";
import {
  Banner,
  Button,
  Card,
  CategoryThumbnail,
  confirmAction,
  IconButton,
  ModalDialog,
  MOTION,
  Textarea,
  type ToastTone,
} from "../ui";
import {
  formatBytes,
  formatDate,
  formatDuration,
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
  onToast: (message: string, tone?: ToastTone) => void;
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
  let loadSeq = 0;

  const disposeAudio = () => {
    if (activePlayer) {
      try {
        activePlayer.pause();
        activePlayer.dispose();
      } catch {
        // ignore player cleanup errors
      }
      activePlayer = null;
    }
    batch(() => {
      audioPlaying.set(false);
      audioTime.set(0);
      audioDuration.set(0);
    });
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

  const isDirty = () => category() === "text" && textContent() !== originalText();

  effect(() => {
    const t = props.target();
    const cli = props.client();
    const seq = ++loadSeq;
    disposeAudio();
    batch(() => {
      error.set(null);
      imageError.set(null);
      mediaError.set(null);
      textContent.set("");
      originalText.set("");
      loading.set(false);
    });

    if (!t || !cli) return;

    const cat = getFileCategory(t.item);
    const path = t.item.path ? t.item.path : joinPath(t.dirPath, t.item.name);

    if (cat === "text") {
      if (t.item.size > 2 * 1024 * 1024) {
        error.set("文件大于 2 MB，请直接下载查看。");
        return;
      }
      loading.set(true);
      void cli
        .getTextContent(t.source, path)
        .then(({ text }) => {
          if (seq !== loadSeq) return;
          batch(() => {
            textContent.set(text);
            originalText.set(text);
          });
        })
        .catch((err) => {
          if (seq !== loadSeq) return;
          error.set(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (seq === loadSeq) {
            loading.set(false);
          }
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
          batch(() => {
            mediaError.set(e.message || "音频播放失败。");
            audioPlaying.set(false);
          });
        });
      } catch (err) {
        mediaError.set(err instanceof Error ? err.message : String(err));
      }
    }
  });

  const requestClose = async () => {
    if (isDirty()) {
      const discard = await confirmAction({
        title: "放弃未保存的修改？",
        description: "当前编辑尚未保存，离开后修改将丢失。",
        confirmLabel: "放弃修改",
        cancelLabel: "继续编辑",
        destructive: true,
      });
      if (!discard) return;
    }
    disposeAudio();
    props.onClose();
  };

  const handleSaveText = async () => {
    const t = props.target();
    const cli = props.client();
    if (!t || !cli || saving()) return;
    batch(() => {
      saving.set(true);
      error.set(null);
    });
    try {
      await cli.updateFileContent(t.source, fullPath(), textContent());
      originalText.set(textContent());
      props.onSaved();
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    } finally {
      saving.set(false);
    }
  };

  keymap.bind(
    "mod+s",
    () => {
      if (props.target() && category() === "text" && props.canModify() && isDirty()) {
        void handleSaveText();
      }
    },
    { when: "always" },
  );

  const handleDownload = async () => {
    const t = props.target();
    const cli = props.client();
    if (!t || !cli) return;
    const url = cli.downloadUrl(t.source, [fullPath()], false);
    const res = await openUrl(url);
    if (!res.opened) {
      props.onToast("无法调用系统浏览器下载", "warning");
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

  return (
    <ModalDialog
      open={props.target() !== null}
      variant="fullscreen"
      closeOnEscape={!isDirty()}
      closeOnBackdropPress={false}
      accessibilityLabel="文件预览"
      testID="preview-modal"
      onOpenChange={(e) => {
        if (!e.open) {
          disposeAudio();
          props.onClose();
        }
      }}
      onCancel={() => {
        if (isDirty()) {
          void requestClose();
        }
      }}
    >
      <If when={props.target()}>
        {(target) => {
          const item = () => target().item;
          const cat = () => getFileCategory(item());
          const cli = () => props.client();

          return (
            <View class="flex-1">
              {/* Top App Bar */}
              <View class="flex-row items-center gap-2 border-b border-border bg-card px-2.5 py-2">
                <IconButton
                  testID="preview-close-btn"
                  icon="arrowLeft"
                  variant="ghost"
                  size="md"
                  accessibilityLabel="返回"
                  onPress={() => void requestClose()}
                />

                <View class="flex-1 min-w-0 gap-0.5">
                  <Text role="header" class="line-clamp-1 text-sm font-semibold text-foreground">
                    {item().name}
                  </Text>
                  <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
                    {`${formatBytes(item().size)} · ${item().type || "file"}`}
                  </Text>
                </View>

                <If when={cat() === "text" && props.canModify()}>
                  <Button
                    testID="preview-save-btn"
                    variant="primary"
                    size="sm"
                    disabled={saving() || !isDirty()}
                    busy={saving()}
                    label={saving() ? "保存中…" : isDirty() ? "保存" : "已保存"}
                    onPress={() => void handleSaveText()}
                  />
                </If>

                <IconButton
                  icon="download"
                  variant="secondary"
                  size="sm"
                  accessibilityLabel="下载文件"
                  onPress={() => void handleDownload()}
                />
              </View>

              {/* Content area */}
              <View class="flex-1 min-h-0">
                {/* IMAGE VIEWER */}
                <If when={cat() === "image"}>
                  <View class="flex-1 bg-media-surface items-center justify-center">
                    <If when={Boolean(cli()) && !imageError()}>
                      <Image
                        src={cli()!.viewUrl(target().source, fullPath(), item().viewToken)}
                        class="w-full flex-1 object-contain"
                        onError={(e) => imageError.set(e.message || "图片加载失败。")}
                      />
                    </If>
                    <If when={Boolean(imageError())}>
                      <View class="p-6 items-center gap-3">
                        <Text class="text-sm text-destructive">{imageError() ?? ""}</Text>
                        <Button
                          variant="media"
                          size="sm"
                          label="重试"
                          onPress={() => imageError.set(null)}
                        />
                      </View>
                    </If>

                    <If when={imageSiblings().length > 1}>
                      <View class="w-full flex-row items-center justify-between border-t border-media-border bg-media-surface px-4 py-3">
                        <Button
                          variant="media"
                          size="sm"
                          leadingIcon="chevronLeft"
                          label="上一张"
                          onPress={() => stepImage(-1)}
                        />
                        <Text class="text-xs text-media-muted tabular-nums">
                          {`${currentImageIdx() + 1} / ${imageSiblings().length}`}
                        </Text>
                        <Button
                          variant="media"
                          size="sm"
                          trailingIcon="chevronRight"
                          label="下一张"
                          onPress={() => stepImage(1)}
                        />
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
                      <View class="p-4">
                        <Banner tone="destructive" message={error() ?? ""} />
                      </View>
                    </If>
                    <If when={!loading() && !error()}>
                      <Textarea
                        testID="text-editor-input"
                        value={textContent()}
                        mono={true}
                        readonly={!props.canModify()}
                        accessibilityLabel={`编辑 ${item().name}`}
                        onChange={(e) => textContent.set(e.value)}
                        class="flex-1"
                      />
                    </If>
                  </View>
                </If>

                {/* VIDEO PLAYER */}
                <If when={cat() === "video"}>
                  <View class="flex-1 bg-media-surface items-center justify-center">
                    <If when={Boolean(cli()) && !mediaError()}>
                      <Video
                        src={cli()!.streamUrl(target().source, fullPath(), item().viewToken)}
                        controls={true}
                        class="w-full flex-1"
                        onError={(e) => mediaError.set(e.message || "视频播放失败。")}
                      />
                    </If>
                    <If when={Boolean(mediaError())}>
                      <View class="p-6 items-center gap-3">
                        <Text class="text-sm text-destructive">{mediaError() ?? ""}</Text>
                        <Button
                          variant="primary"
                          size="md"
                          leadingIcon="download"
                          label="下载并用外部播放"
                          onPress={() => void handleDownload()}
                        />
                      </View>
                    </If>
                  </View>
                </If>

                {/* AUDIO PLAYER */}
                <If when={cat() === "audio"}>
                  <View class="flex-1 items-center justify-center p-6 gap-5">
                    <CategoryThumbnail category="audio" size="lg" />
                    <View class="items-center gap-1">
                      <Text class="text-base font-semibold text-foreground">{item().name}</Text>
                      <Text class="text-xs text-muted-foreground tabular-nums">
                        {`${formatDuration(audioTime())} / ${formatDuration(audioDuration())}`}
                      </Text>
                    </View>
                    <If when={Boolean(mediaError())}>
                      <Banner tone="destructive" message={mediaError() ?? ""} />
                    </If>
                    <View class="flex-row items-center gap-3">
                      <Button
                        variant="secondary"
                        size="md"
                        leadingIcon="rotateCcw"
                        label="10秒"
                        accessibilityLabel="快退 10 秒"
                        onPress={() => seekAudio(-10)}
                      />
                      <Button
                        variant="primary"
                        size="lg"
                        leadingIcon={audioPlaying() ? "pause" : "play"}
                        label={audioPlaying() ? "暂停" : "播放"}
                        onPress={() => void toggleAudio()}
                      />
                      <Button
                        variant="secondary"
                        size="md"
                        trailingIcon="rotateCw"
                        label="10秒"
                        accessibilityLabel="快进 10 秒"
                        onPress={() => seekAudio(10)}
                      />
                    </View>
                  </View>
                </If>

                {/* OTHER / PDF / ARCHIVE */}
                <If when={cat() === "other" || cat() === "pdf" || cat() === "archive"}>
                  <Scroll
                    class="flex-1"
                    fadingEdgeLength={MOTION.scrollFadingEdge}
                    contentClass="p-6 items-center gap-5"
                  >
                    <CategoryThumbnail category={cat()} size="lg" />

                    <View class="items-center gap-1">
                      <Text class="text-base font-semibold text-foreground">{item().name}</Text>
                      <Text class="text-xs text-muted-foreground">{fullPath()}</Text>
                    </View>

                    <Card class="w-full gap-2.5">
                      <View class="flex-row justify-between gap-4">
                        <Text class="text-xs text-muted-foreground">文件大小</Text>
                        <Text class="text-xs font-medium text-foreground tabular-nums">
                          {formatBytes(item().size)}
                        </Text>
                      </View>
                      <View class="flex-row justify-between gap-4">
                        <Text class="text-xs text-muted-foreground">MIME 类型</Text>
                        <Text class="text-xs font-medium text-foreground">
                          {item().type || "未知"}
                        </Text>
                      </View>
                      <If when={Boolean(item().modified)}>
                        <View class="flex-row justify-between gap-4">
                          <Text class="text-xs text-muted-foreground">修改时间</Text>
                          <Text class="text-xs font-medium text-foreground tabular-nums">
                            {formatDate(item().modified)}
                          </Text>
                        </View>
                      </If>
                    </Card>

                    <View class="w-full flex-row gap-3">
                      <Button
                        variant="primary"
                        size="md"
                        leadingIcon="download"
                        label="下载文件"
                        onPress={() => void handleDownload()}
                        class="flex-1"
                      />
                      <Button
                        variant="outline"
                        size="md"
                        leadingIcon="share"
                        label="分享…"
                        onPress={() => props.onShare(target().source, fullPath())}
                        class="flex-1"
                      />
                    </View>
                  </Scroll>
                </If>
              </View>
            </View>
          );
        }}
      </If>
    </ModalDialog>
  );
}
