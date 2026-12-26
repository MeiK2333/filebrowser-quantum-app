import { Text } from "nsh";
import { Checkbox as BaseCheckbox } from "nsh/base";
import { Icon } from "./Icon";
import { FOCUS_RING_CLASS } from "./motion";

export interface CheckboxProps {
  /** Controlled checked state. */
  checked: boolean;
  /** Partial-selection state (e.g. "Select all" over a partial selection). */
  indeterminate?: boolean;
  /** Optional visible label. */
  label?: string;
  /** Disables interaction. */
  disabled?: boolean;
  /** Accessible name when `label` is omitted. */
  accessibilityLabel?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Called when the user toggles the checkbox. */
  onChange?: (e: { checked: boolean }) => void;
}

/** Styled checkbox wrapping `nsh/base` Checkbox with SVG check/indeterminate marks. */
export function Checkbox(props: CheckboxProps) {
  return (
    <BaseCheckbox
      testID={props.testID}
      checked={props.checked}
      indeterminate={props.indeterminate}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      hitSlop={8}
      onChange={props.onChange}
      class={`flex-row items-center gap-2 rounded-(--radius-sm) disabled:opacity-45 ${FOCUS_RING_CLASS}`}
      indicatorClass="size-5 items-center justify-center rounded-(--radius-sm) border-2 border-input bg-background transition-colors duration-150 motion-reduce:transition-none checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary"
      indicator={
        <If
          when={Boolean(props.indeterminate)}
          else={
            <If when={props.checked}>
              <Icon name="check" size="xs" color="primary-foreground" />
            </If>
          }
        >
          <Icon name="minus" size="xs" color="primary-foreground" />
        </If>
      }
    >
      <If when={Boolean(props.label)}>
        <Text class="text-sm font-medium text-foreground">{props.label ?? ""}</Text>
      </If>
    </BaseCheckbox>
  );
}
