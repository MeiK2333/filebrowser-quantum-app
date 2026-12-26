import { Text } from "nsh";
import { Switch as BaseSwitch } from "nsh/base";
import { FOCUS_RING_CLASS } from "./motion";

export interface SwitchProps {
  /** Controlled on/off state. */
  checked: boolean;
  /** Optional label placed beside the track. */
  label?: string;
  /** Disables interaction. */
  disabled?: boolean;
  /** Accessible name when `label` is omitted. */
  accessibilityLabel?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Called when the user toggles the switch. */
  onChange?: (e: { checked: boolean }) => void;
}

/** Styled binary switch wrapping `nsh/base` Switch with native transitions and touch hitSlop. */
export function Switch(props: SwitchProps) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      hitSlop={8}
      onChange={props.onChange}
      class={`flex-row items-center gap-2.5 rounded-full disabled:opacity-45 ${FOCUS_RING_CLASS}`}
      trackClass="h-6 w-11 rounded-full bg-muted p-0.5 transition-colors duration-150 motion-reduce:transition-none checked:bg-primary"
      thumbClass="size-5 rounded-full bg-background shadow-sm transition-transform duration-150 motion-reduce:transition-none checked:translate-x-5"
    >
      <If when={Boolean(props.label)}>
        <Text class="text-sm text-foreground">{props.label ?? ""}</Text>
      </If>
    </BaseSwitch>
  );
}
