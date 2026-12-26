import { Text, View, type Edges, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Icon, type ColorTokenName, type IconName, type IconSize } from "./Icon";
import {
  BUTTON_MOTION_CLASS,
  FOCUS_RING_CLASS,
  ICON_BUTTON_MOTION_CLASS,
} from "./motion";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "danger-soft"
  | "danger-ghost"
  | "media";

export type ButtonSize = "sm" | "md" | "lg";

const VARIANT_CONTAINER: Record<ButtonVariant, string> = {
  primary:
    "bg-primary hover:bg-primary/90 active:bg-primary/85 selected:bg-primary",
  secondary:
    "bg-secondary hover:bg-accent active:bg-accent selected:bg-primary",
  outline:
    "border border-border bg-background hover:bg-muted active:bg-muted selected:border-primary selected:bg-primary/10",
  ghost:
    "bg-transparent hover:bg-muted active:bg-muted selected:bg-primary/10",
  danger:
    "bg-destructive hover:bg-destructive/90 active:bg-destructive/85",
  "danger-soft":
    "bg-destructive/15 hover:bg-destructive/20 active:bg-destructive/25",
  "danger-ghost":
    "bg-transparent hover:bg-destructive/10 active:bg-destructive/15",
  media:
    "bg-media-control active:bg-media-control-active",
};

const VARIANT_TEXT: Record<ButtonVariant, string> = {
  primary: "text-primary-foreground font-semibold",
  secondary: "text-secondary-foreground font-medium group-selected:text-primary-foreground",
  outline: "text-foreground font-medium group-selected:text-primary",
  ghost: "text-foreground font-medium group-selected:text-primary",
  danger: "text-destructive-foreground font-semibold",
  "danger-soft": "text-destructive font-semibold",
  "danger-ghost": "text-destructive font-medium",
  media: "text-media-foreground font-medium",
};

const VARIANT_ICON_COLOR: Record<ButtonVariant, ColorTokenName> = {
  primary: "primary-foreground",
  secondary: "secondary-foreground",
  outline: "foreground",
  ghost: "foreground",
  danger: "destructive-foreground",
  "danger-soft": "destructive",
  "danger-ghost": "destructive",
  media: "media-foreground",
};

const SIZE_CONTAINER: Record<ButtonSize, string> = {
  sm: "min-h-9 rounded-(--radius-sm) px-3 py-1.5 gap-1.5",
  md: "min-h-11 rounded-(--radius) px-4 py-2.5 gap-2",
  lg: "min-h-12 rounded-(--radius) px-5 py-3 gap-2",
};

const SIZE_TEXT: Record<ButtonSize, string> = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
};

const SIZE_ICON: Record<ButtonSize, IconSize> = {
  sm: "sm",
  md: "sm",
  lg: "md",
};

const DEFAULT_HIT_SLOP: Record<ButtonSize, Partial<Edges> | undefined> = {
  sm: { top: 6, bottom: 6, left: 4, right: 4 },
  md: { top: 2, bottom: 2 },
  lg: undefined,
};

export interface ButtonProps {
  /** Semantic appearance variant (default `"secondary"`). */
  variant?: ButtonVariant;
  /** Semantic size controlling min-height, padding, typography, icon size, and radius (default `"md"`). */
  size?: ButtonSize;
  /** Visible button label. */
  label?: string;
  /** Optional leading SVG icon. */
  leadingIcon?: IconName;
  /** Optional trailing SVG icon. */
  trailingIcon?: IconName;
  /** Custom children when label alone is insufficient. */
  children?: JSX.Element;
  /** Disables interaction and suppresses hover/press feedback. */
  disabled?: boolean;
  /** Marks an in-progress async submission for assistive technologies. */
  busy?: boolean;
  /** Persistent selected state (e.g. active toggle or open trigger). */
  selected?: boolean;
  /** Expanded state for controls that open a popup or sheet. */
  expanded?: boolean | null;
  /** Indicates the button opens a popup or menu. */
  hasPopup?: boolean;
  /** Screen reader label when text content is absent or needs clarification. */
  accessibilityLabel?: string | null;
  /** Screen reader hint describing activation outcome. */
  accessibilityHint?: string | null;
  /** Extra touch area outside visible bounds. */
  hitSlop?: number | Partial<Edges>;
  /** Layout-only classes from the caller (e.g. `flex-1`, `w-full`, `mt-1`). */
  class?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Press activation handler. */
  onPress?: () => void;
}

/**
 * Application styled Button wrapping `nsh/base` Button.
 * Encapsulates variant tokens, size scale, focus-visible ring, and press motion.
 */
export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "secondary";
  const size = () => props.size ?? "md";
  const iconColor = (): ColorTokenName => {
    if (props.selected && variant() === "secondary") return "primary-foreground";
    if (props.selected && (variant() === "outline" || variant() === "ghost")) return "primary";
    return VARIANT_ICON_COLOR[variant()];
  };

  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      expanded={props.expanded}
      hasPopup={props.hasPopup}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      hitSlop={props.hitSlop ?? DEFAULT_HIT_SLOP[size()]}
      onPress={props.onPress}
      class={`group flex-row items-center justify-center disabled:opacity-45 ${FOCUS_RING_CLASS} ${BUTTON_MOTION_CLASS} ${SIZE_CONTAINER[size()]} ${VARIANT_CONTAINER[variant()]} ${props.class ?? ""}`}
    >
      <If when={Boolean(props.leadingIcon)}>
        <Icon name={props.leadingIcon!} size={SIZE_ICON[size()]} color={iconColor()} />
      </If>
      <If when={props.label !== undefined}>
        <Text class={`line-clamp-1 ${SIZE_TEXT[size()]} ${VARIANT_TEXT[variant()]}`}>
          {props.label ?? ""}
        </Text>
      </If>
      {props.children}
      <If when={Boolean(props.trailingIcon)}>
        <Icon name={props.trailingIcon!} size={SIZE_ICON[size()]} color={iconColor()} />
      </If>
    </BaseButton>
  );
}

const ICON_BTN_BOX: Record<ButtonSize, string> = {
  sm: "size-9 rounded-(--radius-sm)",
  md: "size-11 rounded-(--radius)",
  lg: "size-12 rounded-(--radius)",
};

const ICON_BTN_GLYPH: Record<ButtonSize, IconSize> = {
  sm: "sm",
  md: "md",
  lg: "lg",
};

const ICON_BTN_HIT_SLOP: Record<ButtonSize, number> = {
  sm: 6,
  md: 2,
  lg: 0,
};

export interface IconButtonProps {
  /** Vector icon to render. */
  icon: IconName;
  /** Required accessible name for screen readers and keyboard testing. */
  accessibilityLabel: string;
  /** Semantic appearance variant (default `"ghost"`). */
  variant?: ButtonVariant;
  /** Square button size (default `"md"`). */
  size?: ButtonSize;
  /** Disables interaction. */
  disabled?: boolean;
  /** Applies the disabled dimmed opacity while keeping press handling enabled. */
  dimmed?: boolean;
  /** Persistent selected state. */
  selected?: boolean;
  /** Expanded state for popup/sheet triggers. */
  expanded?: boolean | null;
  /** Indicates the trigger opens a popup or menu. */
  hasPopup?: boolean;
  /** Layout-only classes from the caller. */
  class?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Press activation handler. */
  onPress?: () => void;
}

/**
 * Square icon-only button wrapping `nsh/base` Button with guaranteed touch target
 * and mandatory accessible name.
 */
export function IconButton(props: IconButtonProps) {
  const variant = () => props.variant ?? "ghost";
  const size = () => props.size ?? "md";
  const iconColor = (): ColorTokenName => {
    if (props.selected && variant() === "secondary") return "primary-foreground";
    if (props.selected && (variant() === "outline" || variant() === "ghost")) return "primary";
    return VARIANT_ICON_COLOR[variant()];
  };

  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      selected={props.selected}
      expanded={props.expanded}
      hasPopup={props.hasPopup}
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={ICON_BTN_HIT_SLOP[size()]}
      onPress={props.onPress}
      class={`items-center justify-center disabled:opacity-45 ${props.dimmed ? "opacity-45" : ""} ${FOCUS_RING_CLASS} ${ICON_BUTTON_MOTION_CLASS} ${ICON_BTN_BOX[size()]} ${VARIANT_CONTAINER[variant()]} ${props.class ?? ""}`}
    >
      <View class="items-center justify-center">
        <Icon name={props.icon} size={ICON_BTN_GLYPH[size()]} color={iconColor()} />
      </View>
    </BaseButton>
  );
}
