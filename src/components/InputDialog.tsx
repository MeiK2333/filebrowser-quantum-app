import { effect, signal, Text, View } from "nsh";
import { Button, ModalDialog, TextInput } from "../ui";

export interface InputDialogProps {
  /** Controlled open state. */
  open: () => boolean;
  /** Dialog heading naming the task. */
  title: () => string;
  /** Optional short explanation. */
  description?: () => string;
  /** Input placeholder text. */
  placeholder?: () => string;
  /** Value seeded when the dialog opens. */
  initialValue: () => string;
  /** Specific result verb for the submit button (e.g. `"创建"`, `"重命名"`). */
  confirmLabel?: () => string;
  /** Disables submission while an async mutation is in flight. */
  busy?: () => boolean;
  /** Invoked when cancelled via button, backdrop, Escape, or back button. */
  onCancel: () => void;
  /** Invoked with the trimmed non-empty text on confirm. */
  onConfirm: (value: string) => void;
}

export function InputDialog(props: InputDialogProps) {
  const value = signal("");

  effect(() => {
    if (props.open()) {
      const next = props.initialValue();
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) value.set(next);
      });
      return () => {
        cancelled = true;
      };
    }
  });

  const submit = () => {
    const trimmed = value().trim();
    if (!trimmed || props.busy?.()) return;
    props.onConfirm(trimmed);
  };

  return (
    <ModalDialog
      open={props.open()}
      variant="modal"
      accessibilityLabel={props.title()}
      testID="input-dialog"
      onOpenChange={(e) => {
        if (!e.open) props.onCancel();
      }}
    >
      <View class="p-5 gap-4">
        <View class="gap-1">
          <Text role="header" class="text-lg font-semibold text-card-foreground">
            {props.title()}
          </Text>
          <If when={Boolean(props.description?.())}>
            <Text class="text-sm text-muted-foreground">{props.description?.() ?? ""}</Text>
          </If>
        </View>

        <TextInput
          testID="input-dialog-field"
          value={value()}
          placeholder={props.placeholder?.() ?? ""}
          accessibilityLabel={props.title()}
          autoFocus={true}
          selectTextOnFocus={true}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onChange={(e) => value.set(e.value)}
          onSubmit={submit}
        />

        <View class="flex-row justify-end gap-2 pt-1">
          <Button
            testID="input-dialog-cancel"
            variant="outline"
            size="md"
            disabled={props.busy?.() ?? false}
            label="取消"
            onPress={props.onCancel}
          />
          <Button
            testID="input-dialog-confirm"
            variant="primary"
            size="md"
            disabled={!value().trim() || (props.busy?.() ?? false)}
            busy={props.busy?.() ?? false}
            label={props.busy?.() ? "处理中…" : (props.confirmLabel?.() ?? "确认")}
            onPress={submit}
          />
        </View>
      </View>
    </ModalDialog>
  );
}
