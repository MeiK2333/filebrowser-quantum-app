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

/** One non-cancel choice inside `chooseAction`. */
export interface ActionChoice {
  /** Stable identifier reported when chosen. */
  id: string;
  /** Visible button label. */
  label: string;
  /** Whether the choice is destructive (`role="destructive"`). */
  destructive?: boolean;
}

export interface ChooseActionOptions {
  /** Concise decision title naming the object and action. */
  title: string;
  /** New consequence/scope information not already stated by the title. */
  description?: string;
  /** Between 1 and 2 non-cancel choices (cancel is added automatically, staying within Android's 3-action limit). */
  choices: readonly ActionChoice[];
  /** Cancel label appended automatically (default `"取消"`). */
  cancelLabel?: string;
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

/**
 * Presents a native alert with one or two non-cancel choices plus a cancel button.
 * Resolves to the chosen choice `id`, or `null` on cancel or dismissal.
 */
export async function chooseAction(options: ChooseActionOptions): Promise<string | null> {
  if (options.choices.length < 1 || options.choices.length > 2) {
    throw new Error("chooseAction requires between 1 and 2 non-cancel choices.");
  }
  const actions: AlertDialogAction[] = [
    { id: "cancel", label: options.cancelLabel ?? "取消", role: "cancel" },
    ...options.choices.map(
      (choice): AlertDialogAction => ({
        id: choice.id,
        label: choice.label,
        role: choice.destructive ? "destructive" : "default",
      }),
    ),
  ];
  const result: AlertDialogResult = await AlertDialog.show({
    title: options.title,
    description: options.description,
    actions,
  });
  const action = result.action;
  if (action === null || action === undefined) return null;
  return options.choices.some((choice) => choice.id === action) ? action : null;
}
