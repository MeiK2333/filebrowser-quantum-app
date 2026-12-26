import { keyboardFrame, safeArea, Text, View, type JSX } from "nsh";
import { Dialog as BaseDialog, type DialogChangeReason } from "nsh/base";
import { IconButton } from "./Button";

export type ModalDialogVariant = "modal" | "tall" | "fullscreen";

const DIALOG_PANEL_CLASS: Record<ModalDialogVariant, string> = {
  modal:
    "m-auto w-11/12 max-w-sm max-h-full shrink rounded-(--radius-lg) border border-border bg-card shadow-lg overflow-hidden",
  tall:
    "m-auto w-11/12 max-w-md h-136 max-h-full shrink rounded-(--radius-lg) border border-border bg-card shadow-lg overflow-hidden",
  fullscreen: "flex-1 w-full h-full bg-background pt-[env(safe-area-inset-top)]",
};

const DIALOG_BACKDROP_CLASS: Record<ModalDialogVariant, string> = {
  modal: "bg-scrim",
  tall: "bg-scrim",
  fullscreen: "bg-background",
};

export interface ModalDialogProps {
  /** Controlled open state. */
  open: boolean;
  /** Accessible title announced when focus enters the dialog. */
  accessibilityLabel: string;
  /** Layout variant (default `"modal"`). */
  variant?: ModalDialogVariant;
  /** Native entrance/exit animation (default `"fade"` for modal, `"slide"` for tall/fullscreen). */
  animation?: "slide" | "fade" | "none";
  /** Whether Escape / Android Back closes the dialog (default `true`). */
  closeOnEscape?: boolean;
  /** Whether pressing the backdrop closes the dialog (default `true`). */
  closeOnBackdropPress?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Dialog contents. */
  children?: JSX.Element;
  /** Called when the dialog requests closing. */
  onOpenChange?: (e: { open: boolean; reason: DialogChangeReason }) => void;
  /** Called on Escape / Android Back / backdrop press even when `closeOnEscape` is false. */
  onCancel?: () => void;
}

/** Styled dialog container wrapping `nsh/base` Dialog with semantic tokens and keyboard avoidance. */
export function ModalDialog(props: ModalDialogProps) {
  const variant = () => props.variant ?? "modal";
  const anim = () => props.animation ?? (variant() === "modal" ? "fade" : "slide");

  const panelStyle = () => {
    const v = variant();
    const kb = keyboardFrame().height;
    if (v === "fullscreen") {
      return { paddingBottom: Math.max(safeArea().bottom, kb) };
    }
    if (kb > 0) {
      return { transform: [{ translateY: -Math.round(kb / 2) }] };
    }
    return undefined;
  };

  return (
    <BaseDialog
      open={props.open}
      animation={anim()}
      closeOnEscape={props.closeOnEscape}
      closeOnBackdropPress={props.closeOnBackdropPress}
      backdropClass={DIALOG_BACKDROP_CLASS[variant()]}
      class={DIALOG_PANEL_CLASS[variant()]}
      style={panelStyle()}
      onOpenChange={props.onOpenChange}
      onCancel={props.onCancel}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
    >
      {props.children}
    </BaseDialog>
  );
}

export interface DialogHeaderProps {
  /** Primary title. */
  title: string;
  /** Optional subtitle below the title. */
  subtitle?: string;
  /** Close action handler. */
  onClose?: () => void;
  /** Accessible name for close button (default `"关闭"`). */
  closeLabel?: string;
  /** Optional testID for close button. */
  closeTestID?: string;
}

/** Standard dialog header bar with aligned title, optional subtitle, and close icon button. */
export function DialogHeader(props: DialogHeaderProps) {
  return (
    <View class="flex-row items-center justify-between gap-2 border-b border-border ps-4 pe-2.5 py-3">
      <View class="flex-1 min-w-0 gap-0.5">
        <Text role="header" class="line-clamp-1 text-base font-semibold text-card-foreground">
          {props.title}
        </Text>
        <If when={Boolean(props.subtitle)}>
          <Text class="line-clamp-1 text-xs text-muted-foreground">
            {props.subtitle ?? ""}
          </Text>
        </If>
      </View>
      <If when={Boolean(props.onClose)}>
        <IconButton
          testID={props.closeTestID}
          icon="close"
          variant="ghost"
          size="sm"
          accessibilityLabel={props.closeLabel ?? "关闭"}
          onPress={props.onClose}
        />
      </If>
    </View>
  );
}
