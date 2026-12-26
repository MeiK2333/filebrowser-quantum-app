import { Text, View, type JSX } from "nsh";
import { Button as BaseButton, Sheet as BaseSheet, type OpenChangeReason } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { FOCUS_RING_CLASS, ROW_MOTION_CLASS } from "./motion";

export interface BottomSheetProps {
  /** Controlled open state. */
  open: boolean;
  /** Accessible name announced for the modal sheet. */
  accessibilityLabel: string;
  /** Stable test identifier (placed on host Sheet placeholder). */
  testID?: string;
  /** Sheet contents. */
  children?: JSX.Element;
  /** Called when the sheet opens or closes via swipe, backdrop, Escape, or back button. */
  onOpenChange?: (e: { open: boolean; reason: OpenChangeReason }) => void;
}

/**
 * Styled bottom sheet wrapping `nsh/base` Sheet.
 * Places panel styling strictly on `popupClass` (never on the host placeholder `class`)
 * so the presented sheet always renders an opaque themed surface.
 */
export function BottomSheet(props: BottomSheetProps) {
  return (
    <BaseSheet
      open={props.open}
      side="bottom"
      closeOnSwipe={true}
      grabber={true}
      grabberClass="items-center py-2.5"
      grabberContent={<View class="h-1 w-10 rounded-full bg-muted-foreground/35" />}
      backdropClass="bg-scrim"
      popupClass="rounded-t-(--radius-xl) border-t border-border bg-card px-4 pt-1 pb-[env(safe-area-inset-bottom)] shadow-lg overflow-hidden"
      accessibilityLabel={props.accessibilityLabel}
      onOpenChange={props.onOpenChange}
      testID={props.testID}
    >
      {props.children}
    </BaseSheet>
  );
}

export interface SheetActionItemProps {
  /** Action label (use trailing `…` when it opens a follow-up dialog or sheet). */
  label: string;
  /** Leading vector icon rendered in a fixed-width alignment slot. */
  icon: IconName;
  /** Destructive tone for irreversible actions. */
  tone?: "default" | "destructive";
  /** Disables interaction. */
  disabled?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Press handler. */
  onPress: () => void;
}

/** Standard menu row inside a BottomSheet with fixed icon lane and aligned text spine. */
export function SheetActionItem(props: SheetActionItemProps) {
  const isDestructive = () => props.tone === "destructive";

  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`min-h-12 flex-row items-center gap-3 rounded-(--radius) px-3 py-2.5 disabled:opacity-45 ${FOCUS_RING_CLASS} ${ROW_MOTION_CLASS} ${
        isDestructive()
          ? "hover:bg-destructive/10 active:bg-destructive/15"
          : "hover:bg-muted active:bg-muted"
      }`}
    >
      <View class="size-5 items-center justify-center">
        <Icon
          name={props.icon}
          size="md"
          color={isDestructive() ? "destructive" : "muted-foreground"}
        />
      </View>
      <Text
        class={`flex-1 line-clamp-1 text-sm ${
          isDestructive() ? "font-semibold text-destructive" : "font-medium text-foreground"
        }`}
      >
        {props.label}
      </Text>
    </BaseButton>
  );
}
