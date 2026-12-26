import { AlertDialog, type AlertDialogAction, type AlertDialogResult } from "nsh/base";

export interface ConfirmActionOptions {
  /** Concise decision title naming the object and action (e.g. "删除「notes.txt」？"). */
  title: string;
  /** New consequence/scope information not already stated by the title. */
  description?: string;
  /** Specific result verb for the primary action (e.g. "删除", "放弃修改"). */
  confirmLabel: string;
  /** Cancel label (default `"取消"`). */
  cancelLabel?: string;
  /** Whether the confirm action is irreversible/destructive. */
  destructive?: boolean;
}

/**
 * Presents the platform-native confirmation alert via `nsh/base` AlertDialog.
 * Resolves to `true` only when the user explicitly selects the confirm action.
 */
export async function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  const actions: AlertDialogAction[] = [
    { id: "cancel", label: options.cancelLabel ?? "取消", role: "cancel" },
    {
      id: "confirm",
      label: options.confirmLabel,
      role: options.destructive ? "destructive" : "default",
    },
  ];
  const result: AlertDialogResult = await AlertDialog.show({
    title: options.title,
    description: options.description,
    actions,
  });
  return result.action === "confirm";
}
