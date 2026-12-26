import {
  AudioPlayer,
  batch,
  cleanup,
  effect,
  Image,
  keymap,
  Scroll,
  signal,
  Text,
  Video,
  View,
  type VideoRef,
} from "nsh";
import type { FileBrowserClient } from "../api";
import { LocalFiles } from "fbq-downloader";
import {
  openDownloadedExternally,
  readDownloadedText,
  type RemoteFileShareResult,
  shareDownloadedFile,
} from "../downloads";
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
  Slider,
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

export interface LocalDownloadPreviewInfo {
  taskId: string;
  localPath: string;
  fileUrl: string;
}

export interface PreviewTarget {
  source: string;
  dirPath: string;
  item: ResourceItem;
  siblings: ResourceItem[];
  /** Present when previewing a locally downloaded file offline from the downloads list. */
  localDownload?: LocalDownloadPreviewInfo;
  /** Mapping from sibling item name -> local download info for offline gallery navigation. */
  localSiblingsByName?: Record<string, LocalDownloadPreviewInfo>;
}

export interface PreviewModalProps {
  target: () => PreviewTarget | null;
  client: () => FileBrowserClient | null;
  canModify: () => boolean;
  onClose: () => void;
  onSaved: () => void;
  onDownload: (target: PreviewTarget) => void;
  onToast: (message: string, tone?: ToastTone) => void;
  onShareLink: (source: string, path: string) => void;
  onShareFile: (
    target: PreviewTarget,
    signal?: AbortSignal,
  ) => Promise<RemoteFileShareResult>;
  onSwitchItem: (nextItem: ResourceItem) => void;
}

export function PreviewModal(props: PreviewModalProps) {
  const loading = signal(false);
  const saving = signal(false);
  const localShareBusy = signal(false);
  const fileShareBusy = signal(false);
  const error = signal<string | null>(null);
  const textContent = signal("");
  const originalText = signal("");
  const imageError = signal<string | null>(null);
  const mediaError = signal<string | null>(null);
  let fileShareAbort: AbortController | null = null;
  let fileShareTarget: PreviewTarget | null = null;

  // Audio player state
  const audioPlaying = signal(false);
  const audioTime = signal(0);
  const audioDuration = signal(0);
  let activePlayer: AudioPlayer | null = null;
  let loadSeq = 0;

  // Video player state (custom controls inside the modal, not the native MediaController popup)
  const videoPlaying = signal(true);
  const videoTime = signal(0);
  const videoDuration = signal(0);
  const videoScrubbing = signal(false);
  const videoFallbackUrl = signal<string | null>(null);
  const videoFallbackLoading = signal(false);
  let videoRef: VideoRef | null = null;
  let videoFallbackTried = false;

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

  // Dismissing a native Dialog hides the video surface without pausing its MediaPlayer.
  const stopPlayback = () => {
    videoPlaying.set(false);
    disposeAudio();
  };

  cleanup(() => {
    stopPlayback();
    fileShareAbort?.abort();
    fileShareAbort = null;
  });

  const isLocal = () => Boolean(props.target()?.localDownload);

  const fullPath = () => {
    const t = props.target();
    if (!t) return "";
    if (t.localDownload) return t.localDownload.localPath;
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

  const isDirty = () => !isLocal() && category() === "text" && textContent() !== originalText();

  effect(() => {
    const t = props.target();
    if (fileShareAbort && t !== fileShareTarget) {
      fileShareAbort.abort();
      fileShareAbort = null;
      fileShareTarget = null;
      fileShareBusy.set(false);
    }
    const cli = props.client();
    const seq = ++loadSeq;
    let cancelled = false;
    videoFallbackTried = false;

    queueMicrotask(() => {
      if (cancelled || seq !== loadSeq) return;
      stopPlayback();
      batch(() => {
        error.set(null);
        imageError.set(null);
        mediaError.set(null);
        textContent.set("");
        originalText.set("");
        loading.set(false);
        videoPlaying.set(t !== null && getFileCategory(t.item) === "video");
        videoTime.set(0);
        videoDuration.set(0);
        videoScrubbing.set(false);
        videoFallbackUrl.set(null);
        videoFallbackLoading.set(false);
      });

      if (!t) return;

      const cat = getFileCategory(t.item);
      const local = t.localDownload;

      if (cat === "text") {
        if (t.item.size > 2 * 1024 * 1024) {
          error.set(
            local
              ? "文件大于 2 MB，请使用其他应用打开查看。"
              : "文件大于 2 MB，请直接下载查看。",
          );
          return;
        }

        if (local) {
          try {
            const text = readDownloadedText(local.taskId);
            batch(() => {
              textContent.set(text);
              originalText.set(text);
            });
          } catch (err) {
            error.set(err instanceof Error ? err.message : String(err));
          }
          return;
        }

        if (!cli) return;
        const path = t.item.path ? t.item.path : joinPath(t.dirPath, t.item.name);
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
          const url = local
            ? local.fileUrl
            : cli
              ? cli.streamUrl(
                  t.source,
                  t.item.path ? t.item.path : joinPath(t.dirPath, t.item.name),
                )
              : "";
          if (!url) return;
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

    return () => {
      cancelled = true;
    };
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
    stopPlayback();
    props.onClose();
  };

  const handleSaveText = async () => {
    const t = props.target();
    const cli = props.client();
    if (!t || !cli || t.localDownload || saving()) return;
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
      if (props.target() && !isLocal() && category() === "text" && props.canModify() && isDirty()) {
        void handleSaveText();
      }
    },
    { when: "always" },
  );

  const handleDownloadOrOpenExternal = () => {
    const t = props.target();
    if (!t) return;
    if (t.localDownload) {
      const res = openDownloadedExternally(t.localDownload.taskId);
      if (!res.ok) {
        props.onToast(res.message || "无法用其他应用打开", "warning");
      }
      return;
    }
    props.onDownload(t);
  };

  const handleShareLocal = async () => {
    const local = props.target()?.localDownload;
    if (!local || localShareBusy()) return;
    localShareBusy.set(true);
    try {
      const res = await shareDownloadedFile(local.taskId);
      if (!res.ok) {
        props.onToast(res.message || "无法分享该文件", "warning");
      }
    } finally {
      localShareBusy.set(false);
    }
  };

  const handleShareRemoteFile = async () => {
    const t = props.target();
    if (!t || t.localDownload || fileShareBusy()) return;
    fileShareAbort?.abort();
    const controller = new AbortController();
    fileShareAbort = controller;
    fileShareTarget = t;
    fileShareBusy.set(true);
    try {
      const res = await props.onShareFile(t, controller.signal);
      if (!res.ok && !res.canceled && res.message) {
        props.onToast(res.message, "warning");
      }
    } finally {
      if (fileShareAbort === controller) {
        fileShareAbort = null;
        fileShareTarget = null;
        fileShareBusy.set(false);
      }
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

  const toggleVideo = () => {
    if (!videoPlaying() && videoDuration() > 0 && videoTime() >= videoDuration() - 0.2) {
      videoTime.set(0);
    }
    videoPlaying.update((p) => !p);
  };

  // Some encoders write non-zero `ctts` flags that Android's MPEG4 extractor rejects. Once per
  // target, fetch a cached local copy with `ctts` flags normalized and play it via `file://`.
  const handleVideoError = (target: PreviewTarget, message: string) => {
    const cli = props.client();
    if (target.localDownload || videoFallbackTried || videoFallbackUrl() || !cli) {
      mediaError.set(message);
      return;
    }
    videoFallbackTried = true;
    const seq = loadSeq;
    const path = target.item.path
      ? target.item.path
      : joinPath(target.dirPath, target.item.name);
    batch(() => {
      videoFallbackLoading.set(true);
      videoTime.set(0);
      videoDuration.set(0);
      videoScrubbing.set(false);
    });
    void LocalFiles.preparePlayableMedia({
      url: cli.downloadRequestUrl(target.source, [path]),
      authToken: cli.token || null,
      cacheKey: `${target.source}:${path}`,
      fileName: target.item.name,
    })
      .then((res) => {
        if (seq !== loadSeq) return;
        if (res.ok && res.fileUrl) {
          batch(() => {
            videoFallbackUrl.set(res.fileUrl ?? null);
            videoFallbackLoading.set(false);
            videoPlaying.set(true);
          });
        } else {
          batch(() => {
            videoFallbackLoading.set(false);
            mediaError.set(message);
          });
        }
      })
      .catch(() => {
        if (seq !== loadSeq) return;
        batch(() => {
          videoFallbackLoading.set(false);
          mediaError.set(message);
        });
      });
  };

  const stepImage = (delta: number) => {
    const imgs = imageSiblings();
    const idx = currentImageIdx();
    if (imgs.length <= 1 || idx < 0) return;
    const nextIdx = (idx + delta + imgs.length) % imgs.length;
    props.onSwitchItem(imgs[nextIdx]);
  };

  const imageSrc = (target: PreviewTarget): string | null => {
    if (target.localDownload) return target.localDownload.fileUrl;
    const cli = props.client();
    if (!cli) return null;
    const path = target.item.path ? target.item.path : joinPath(target.dirPath, target.item.name);
    return cli.viewUrl(target.source, path, target.item.viewToken);
  };

  const videoSrc = (target: PreviewTarget): string | null => {
    if (target.localDownload) return target.localDownload.fileUrl;
    const cli = props.client();
    if (!cli) return null;
    const path = target.item.path ? target.item.path : joinPath(target.dirPath, target.item.name);
    return cli.streamUrl(target.source, path);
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
          stopPlayback();
          props.onClose();
        }
      }}
      onCancel={() => {
        if (isDirty()) {
          void requestClose();
        } else {
          videoPlaying.set(false);
        }
      }}
    >
      <If when={props.target()}>
        {(target) => {
          const item = () => target().item;
          const cat = () => getFileCategory(item());
          const localInfo = () => target().localDownload;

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
                    {`${formatBytes(item().size)} · ${localInfo() ? "本地离线" : item().type || "file"}`}
                  </Text>
                </View>

                <If when={!localInfo() && cat() === "text" && props.canModify()}>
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
                  testID={localInfo() ? "preview-open-external-btn" : "preview-download-btn"}
                  icon={localInfo() ? "externalLink" : "download"}
                  variant="secondary"
                  size="sm"
                  accessibilityLabel={localInfo() ? "用其他应用打开" : "下载文件"}
                  onPress={handleDownloadOrOpenExternal}
                />
              </View>

              {/* Content area */}
              <View class="flex-1 min-h-0">
                {/* IMAGE VIEWER */}
                <If when={cat() === "image"}>
                  <View class="flex-1 bg-media-surface items-center justify-center">
                    <If when={Boolean(imageSrc(target())) && !imageError()}>
                      <Image
                        src={imageSrc(target())!}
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
                        readonly={Boolean(localInfo()) || !props.canModify()}
                        accessibilityLabel={
                          localInfo() ? `查看 ${item().name}` : `编辑 ${item().name}`
                        }
                        onChange={(e) => textContent.set(e.value)}
                        class="flex-1"
                      />
                    </If>
                  </View>
                </If>

                {/* VIDEO PLAYER */}
                <If when={cat() === "video"}>
                  <View class="flex-1 bg-media-surface">
                    <View class="flex-1 min-h-0 items-center justify-center">
                      <If when={!videoFallbackLoading() && Boolean(videoFallbackUrl() || videoSrc(target())) && !mediaError()}>
                        <Video
                          ref={(v) => {
                            videoRef = v;
                          }}
                          src={(videoFallbackUrl() || videoSrc(target()))!}
                          controls={false}
                          paused={props.target() === null || !videoPlaying()}
                          progressUpdateInterval={250}
                          class="w-full flex-1"
                          onLoad={(e) => {
                            if (Number.isFinite(e.duration) && e.duration > 0) {
                              videoDuration.set(e.duration);
                            }
                          }}
                          onProgress={(e) => {
                            if (!videoScrubbing()) videoTime.set(e.currentTime);
                            if (Number.isFinite(e.duration) && e.duration > 0) {
                              videoDuration.set(e.duration);
                            }
                          }}
                          onEnd={() => videoPlaying.set(false)}
                          onError={(e) =>
                            handleVideoError(target(), e.message || "视频播放失败。")
                          }
                        />
                      </If>
                      <If when={videoFallbackLoading() && !mediaError()}>
                        <Text testID="video-fallback-loading" class="text-sm text-media-muted">
                          正在加载兼容视频…
                        </Text>
                      </If>
                      <If when={Boolean(mediaError())}>
                        <View class="p-6 items-center gap-3">
                          <Text class="text-sm text-destructive">{mediaError() ?? ""}</Text>
                          <Button
                            variant="primary"
                            size="md"
                            leadingIcon={localInfo() ? "externalLink" : "download"}
                            label={localInfo() ? "用其他应用播放" : "下载到应用内"}
                            onPress={handleDownloadOrOpenExternal}
                          />
                        </View>
                      </If>
                    </View>

                    <If when={Boolean(videoSrc(target())) && !mediaError()}>
                      <View class="w-full flex-row items-center gap-3 border-t border-media-border bg-media-surface px-4 py-2.5">
                        <IconButton
                          testID="video-play-toggle-btn"
                          icon={videoPlaying() ? "pause" : "play"}
                          variant="media"
                          size="md"
                          accessibilityLabel={videoPlaying() ? "暂停视频" : "播放视频"}
                          onPress={toggleVideo}
                        />
                        <Text class="text-xs text-media-muted tabular-nums">
                          {formatDuration(videoTime())}
                        </Text>
                        <Slider
                          testID="video-seek-slider"
                          class="flex-1"
                          value={videoTime()}
                          min={0}
                          max={videoDuration() > 0 ? videoDuration() : 1}
                          step={0}
                          disabled={videoDuration() <= 0}
                          accessibilityLabel="视频播放进度"
                          onChange={(e) => {
                            videoScrubbing.set(true);
                            videoTime.set(e.value);
                          }}
                          onChangeEnd={(e) => {
                            videoScrubbing.set(false);
                            videoTime.set(e.value);
                            videoRef?.seek(e.value);
                          }}
                        />
                        <Text class="text-xs text-media-muted tabular-nums">
                          {formatDuration(videoDuration())}
                        </Text>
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

                    <If
                      when={Boolean(localInfo())}
                      else={
                        <View class="w-full gap-2.5">
                          <View class="w-full flex-row gap-3">
                            <Button
                              variant="primary"
                              size="md"
                              leadingIcon="download"
                              label="下载到应用内"
                              onPress={handleDownloadOrOpenExternal}
                              class="flex-1"
                            />
                            <Button
                              variant="outline"
                              size="md"
                              leadingIcon="link"
                              label="分享链接…"
                              testID="preview-share-link-btn"
                              onPress={() => props.onShareLink(target().source, fullPath())}
                              class="flex-1"
                            />
                          </View>
                          <Button
                            variant="secondary"
                            size="md"
                            leadingIcon="share"
                            label={fileShareBusy() ? "准备分享文件…" : "分享文件到其他应用…"}
                            busy={fileShareBusy()}
                            disabled={fileShareBusy()}
                            testID="preview-share-file-btn"
                            onPress={() => void handleShareRemoteFile()}
                            class="w-full"
                          />
                        </View>
                      }
                    >
                      <View class="w-full gap-2.5">
                        <Button
                          variant="primary"
                          size="md"
                          leadingIcon="externalLink"
                          label="用其他应用打开"
                          onPress={handleDownloadOrOpenExternal}
                          class="w-full"
                        />
                        <Button
                          variant="secondary"
                          size="md"
                          leadingIcon="share"
                          label="分享文件"
                          busy={localShareBusy()}
                          disabled={localShareBusy()}
                          testID="preview-local-share-file-btn"
                          onPress={() => void handleShareLocal()}
                          class="w-full"
                        />
                      </View>
                    </If>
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
