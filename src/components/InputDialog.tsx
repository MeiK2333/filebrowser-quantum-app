import { effect, signal, Text, View } from "nsh";
import { Button, Dialog, Input } from "nsh/base";

export interface InputDialogProps {
  open: () => boolean;
  title: () => string;
  description?: () => string;
  placeholder?: () => string;
  initialValue: () => string;
  confirmLabel?: () => string;
  busy?: () => boolean;
  onCancel: () => void;
  onConfirm: (value: string) => void;
}

export function InputDialog(props: InputDialogProps) {
  const value = signal("");

  effect(() => {
    if (props.open()) {
      value.set(props.initialValue());
    }
  });

  const submit = () => {
    const trimmed = value().trim();
    if (!trimmed || props.busy?.()) return;
    props.onConfirm(trimmed);
  };

  return (
    <Dialog
      open={props.open()}
      animation="fade"
      backdropClass="bg-black/50 items-center justify-center px-5"
      class="w-full max-w-[360px] rounded-2xl border border-border bg-card p-5 gap-4"
      onOpenChange={(e) => {
        if (!e.open) props.onCancel();
      }}
      accessibilityLabel={props.title()}
      testID="input-dialog"
    >
      <View class="gap-1.5">
        <Text class="text-lg font-semibold text-card-foreground">{props.title()}</Text>
        <If when={Boolean(props.description?.())}>
          <Text class="text-sm text-muted-foreground">{props.description?.() ?? ""}</Text>
        </If>
      </View>

      <Input
        testID="input-dialog-field"
        value={value()}
        placeholder={props.placeholder?.() ?? ""}
        autoFocus={true}
        selectTextOnFocus={true}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onChange={(e) => value.set(e.value)}
        onSubmit={submit}
        class="h-11 rounded-xl border border-input bg-background px-3.5 text-base text-foreground"
      />

      <View class="flex-row justify-end gap-2.5 pt-1">
        <Button
          testID="input-dialog-cancel"
          disabled={props.busy?.() ?? false}
          onPress={props.onCancel}
          class="h-10 items-center justify-center rounded-xl border border-border bg-secondary px-4 active:bg-secondary/80"
        >
          <Text class="text-sm font-medium text-secondary-foreground">取消</Text>
        </Button>
        <Button
          testID="input-dialog-confirm"
          disabled={!value().trim() || (props.busy?.() ?? false)}
          busy={props.busy?.() ?? false}
          onPress={submit}
          class="h-10 items-center justify-center rounded-xl bg-primary px-4 active:bg-primary/90 disabled:opacity-50"
        >
          <Text class="text-sm font-medium text-primary-foreground">
            {props.busy?.() ? "处理中…" : (props.confirmLabel?.() ?? "确定")}
          </Text>
        </Button>
      </View>
    </Dialog>
  );
}
