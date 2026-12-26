import { Image, signal, Text, View, type JSX } from "nsh";
import type { FileCategory } from "../types";
import { fileExtension } from "../utils";
import { Icon, type ColorTokenName, type IconName, type IconSize } from "./Icon";
import { FOCUS_RING_CLASS, ROW_MOTION_CLASS } from "./motion";

export interface CardProps {
  /** Padding preset (default `"md"`). */
  padding?: "none" | "sm" | "md" | "lg";
  /** Surface emphasis (default `"card"`). */
  surface?: "card" | "subtle";
  /** Persistent selected emphasis (`border-primary bg-primary/5`) overriding surface tokens. */
  selected?: boolean;
  /** Stable test identifier on the card container. */
  testID?: string;
  /** Layout-only classes from caller. */
  class?: string;
  children?: JSX.Element;
}

const CARD_PADDING = {
  none: "",
  sm: "p-3",
  md: "p-4",
  lg: "p-5",
};

const CARD_SURFACE = {
  card: "bg-card border-border",
  subtle: "bg-muted/35 border-border",
};

/** Bordered surface container using semantic radius and color tokens. */
export function Card(props: CardProps) {
  const surfaceClass = () =>
    props.selected ? "border-primary bg-primary/5" : CARD_SURFACE[props.surface ?? "card"];

  return (
    <View
      testID={props.testID}
      class={`rounded-(--radius-lg) border ${ROW_MOTION_CLASS} ${surfaceClass()} ${CARD_PADDING[props.padding ?? "md"]} ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export interface SectionHeadingProps {
  /** Section title text. */
  title: string;
  /** Optional trailing action aligned on the same baseline/center. */
  trailing?: JSX.Element;
}

/** Accessible section header (`role="header"`) establishing visual and screen-reader hierarchy. */
export function SectionHeading(props: SectionHeadingProps) {
  return (
    <View class="flex-row items-center justify-between gap-2">
      <Text role="header" class="text-xs font-semibold text-muted-foreground">
        {props.title}
      </Text>
      <If when={Boolean(props.trailing)}>
        {props.trailing}
      </If>
    </View>
  );
}

export type BadgeTone = "neutral" | "primary" | "warning" | "destructive" | "success";

const BADGE_CLASS: Record<BadgeTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary/15 text-primary",
  warning: "bg-warning/15 text-warning",
  destructive: "bg-destructive/15 text-destructive",
  success: "bg-success/15 text-success",
};

export interface BadgeProps {
  /** Short classification or status text. */
  label: string;
  /** Semantic tone (default `"neutral"`). */
  tone?: BadgeTone;
}

/** Compact semantic status badge. Keep badges scarce and neutral unless conveying real status. */
export function Badge(props: BadgeProps) {
  const tone = () => props.tone ?? "neutral";
  return (
    <View class={`rounded-(--radius-sm) px-2 py-0.5 ${BADGE_CLASS[tone()]}`}>
      <Text class="text-xs font-medium">{props.label}</Text>
    </View>
  );
}

export type BannerTone = "info" | "destructive" | "warning";

const BANNER_CLASS: Record<BannerTone, string> = {
  info: "border-primary/30 bg-primary/10 text-primary",
  destructive: "border-destructive/40 bg-destructive/10 text-destructive",
  warning: "border-warning/40 bg-warning/10 text-warning",
};

export interface BannerProps {
  /** Banner message describing the current state or error. */
  message: string;
  /** Semantic status tone (default `"info"`). */
  tone?: BannerTone;
  /** Optional trailing recovery action (e.g. Retry button). */
  action?: JSX.Element;
  /** Surface style: boxed card or full-width bar. */
  variant?: "boxed" | "bar";
  /** Stable test identifier. */
  testID?: string;
}

/** Inline status or error banner placed close to the affected form or content area. */
export function Banner(props: BannerProps) {
  const tone = () => props.tone ?? "info";
  const isBar = () => props.variant === "bar";

  return (
    <View
      testID={props.testID}
      role={tone() === "destructive" ? "alert" : "status"}
      class={`flex-row items-center justify-between gap-2 ${
        isBar()
          ? "border-b px-4 py-2.5"
          : "rounded-(--radius) border px-3.5 py-2.5"
      } ${BANNER_CLASS[tone()]}`}
    >
      <Text class="flex-1 text-xs font-medium">{props.message}</Text>
      <If when={Boolean(props.action)}>
        {props.action}
      </If>
    </View>
  );
}

/** Single-pixel semantic hairline separator. */
export function Separator(props: { class?: string }) {
  return <View class={`h-px bg-border ${props.class ?? ""}`} />;
}

export interface EmptyStateProps {
  /** Optional icon illustrating the empty context. */
  icon?: IconName;
  /** Primary empty state message. */
  title: string;
  /** Optional guidance explaining the next step. */
  description?: string;
  /** Optional action button. */
  action?: JSX.Element;
}

/** Centered empty state communicating status and next step. */
export function EmptyState(props: EmptyStateProps) {
  return (
    <View class="items-center justify-center px-6 py-16 gap-3">
      <If when={Boolean(props.icon)}>
        <View class="size-12 items-center justify-center rounded-(--radius-lg) bg-muted">
          <Icon name={props.icon!} size="lg" color="muted-foreground" />
        </View>
      </If>
      <View class="items-center gap-1">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <If when={Boolean(props.description)}>
          <Text class="text-xs text-muted-foreground">{props.description ?? ""}</Text>
        </If>
      </View>
      <If when={Boolean(props.action)}>
        <View class="pt-1">{props.action}</View>
      </If>
    </View>
  );
}

const CATEGORY_META: Record<
  FileCategory,
  { icon: IconName; bgClass: string; textClass: string; color: ColorTokenName }
> = {
  folder: { icon: "folder", bgClass: "bg-category-folder/15", textClass: "text-category-folder", color: "category-folder" },
  image: { icon: "image", bgClass: "bg-category-image/15", textClass: "text-category-image", color: "category-image" },
  video: { icon: "video", bgClass: "bg-category-video/15", textClass: "text-category-video", color: "category-video" },
  audio: { icon: "music", bgClass: "bg-category-audio/15", textClass: "text-category-audio", color: "category-audio" },
  text: { icon: "fileText", bgClass: "bg-category-text/15", textClass: "text-category-text", color: "category-text" },
  archive: { icon: "fileArchive", bgClass: "bg-category-archive/15", textClass: "text-category-archive", color: "category-archive" },
  pdf: { icon: "fileText", bgClass: "bg-category-pdf/15", textClass: "text-category-pdf", color: "category-pdf" },
  other: { icon: "file", bgClass: "bg-category-other/15", textClass: "text-category-other", color: "category-other" },
};

export type ThumbnailSize = "sm" | "md" | "lg" | "tile";

const THUMB_BOX: Record<ThumbnailSize, string> = {
  sm: "size-9 rounded-(--radius-sm)",
  md: "size-11 rounded-(--radius)",
  lg: "size-20 rounded-(--radius-lg)",
  tile: "h-28 w-full",
};

const THUMB_ICON: Record<ThumbnailSize, IconSize> = {
  sm: "md",
  md: "md",
  lg: "xl",
  tile: "xl",
};

const THUMB_EXT_TEXT: Record<ThumbnailSize, string> = {
  sm: "text-xs",
  md: "text-xs",
  lg: "text-base",
  tile: "text-lg",
};

export interface CategoryThumbnailProps {
  /** Semantic file category. */
  category: FileCategory;
  /** File name used to render an uppercase extension label when there is no preview image. */
  name?: string;
  /** Optional preview image URL (local `file://` or remote URL); falls back on load error. */
  previewUrl?: string | null;
  /** Thumbnail size slot (default `"md"`). */
  size?: ThumbnailSize;
  /** Stable test identifier applied to the active thumbnail or fallback surface. */
  testID?: string;
}

/**
 * Preview image when available, otherwise an uppercase extension label or category icon badge.
 * Video thumbnails show a centered play badge on tiles and a corner badge on smaller slots;
 * failed image loads fall back to the label.
 */
export function CategoryThumbnail(props: CategoryThumbnailProps) {
  const size = () => props.size ?? "md";
  const meta = () => CATEGORY_META[props.category];
  const ext = () =>
    props.category === "folder" || !props.name
      ? ""
      : fileExtension(props.name).toUpperCase();
  const failedSrc = signal<string | null>(null);
  const showImage = () => Boolean(props.previewUrl) && failedSrc() !== props.previewUrl;

  return (
    <If
      when={showImage()}
      else={
        <View
          testID={props.testID}
          class={`items-center justify-center ${THUMB_BOX[size()]} ${meta().bgClass}`}
        >
          <If
            when={Boolean(ext())}
            else={<Icon name={meta().icon} size={THUMB_ICON[size()]} color={meta().color} />}
          >
            <Text
              class={`line-clamp-1 max-w-full px-0.5 text-center font-semibold ${THUMB_EXT_TEXT[size()]} ${meta().textClass}`}
            >
              {ext()}
            </Text>
          </If>
        </View>
      }
    >
      <View class={`relative overflow-hidden ${THUMB_BOX[size()]}`} testID={props.testID}>
        <Image
          src={props.previewUrl!}
          fadeDuration={0}
          class="h-full w-full bg-muted object-cover"
          onError={() => failedSrc.set(props.previewUrl ?? null)}
        />
        <If when={props.category === "video"}>
          <If
            when={size() === "tile"}
            else={
              <View class="absolute top-0 right-0 bottom-0 left-0 items-end justify-end p-2">
                <View
                  testID={props.testID ? `${props.testID}-badge` : undefined}
                  class="items-center justify-center rounded-full bg-scrim p-0.5"
                >
                  <Icon name="play" size="xs" color="media-foreground" />
                </View>
              </View>
            }
          >
            <View class="absolute top-0 right-0 bottom-0 left-0 items-center justify-center">
              <View
                testID={props.testID ? `${props.testID}-badge` : undefined}
                class="size-10 items-center justify-center rounded-full bg-scrim"
              >
                <Icon name="play" size="md" color="media-foreground" />
              </View>
            </View>
          </If>
        </If>
      </View>
    </If>
  );
}

export interface SelectableCardProps {
  /** Whether the card is currently selected. */
  selected: boolean;
  /** Visual shape: compact pill-like card or full grid tile. */
  variant?: "chip" | "tile";
  /** Layout-only classes from caller. */
  class?: string;
  children?: JSX.Element;
}

/** Selectable bordered surface using semantic primary/border tokens with native color transitions. */
export function SelectableCard(props: SelectableCardProps) {
  const isTile = () => props.variant === "tile";
  return (
    <View
      class={`rounded-(--radius) ${
        isTile() ? "overflow-hidden" : ""
      } transition-colors duration-150 motion-reduce:transition-none ${props.class ?? ""}`}
      classList={{
        "border-2 border-primary bg-primary/10": props.selected && isTile(),
        "border border-primary bg-primary/10": props.selected && !isTile(),
        "border border-border bg-card": !props.selected,
      }}
    >
      {props.children}
    </View>
  );
}

export interface PressableRowProps {
  /** Primary press handler. */
  onPress: () => void;
  /** Stable test identifier. */
  testID?: string;
  /** Optional long-press handler (touch secondary interaction). */
  onLongPress?: () => void;
  /** Accessible name for the row. */
  accessibilityLabel?: string;
  /** Persistent selected state. */
  selected?: boolean;
  /** Layout-only classes. */
  class?: string;
  children?: JSX.Element;
}

/**
 * Semantic pressable content surface with the button role. Press and long press
 * sit on the same view: only the innermost pressable view responds, so a long press
 * on a row that wraps a pressable button never reaches the row.
 */
export function PressableRow(props: PressableRowProps) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      class={`w-full min-w-0 rounded-(--radius) hover:bg-muted/60 active:bg-muted ${FOCUS_RING_CLASS} ${ROW_MOTION_CLASS} ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}
