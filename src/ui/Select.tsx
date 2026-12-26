import { Text, View } from "nsh";
import { Select as BaseSelect } from "nsh/base";
import { Icon } from "./Icon";
import { FOCUS_RING_CLASS, ROW_MOTION_CLASS } from "./motion";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  /** Selectable options in display order. */
  options: readonly SelectOption[];
  /** Currently selected value. */
  value: string;
  /** Accessible name announced for the dropdown. */
  accessibilityLabel: string;
  /** Disables interaction. */
  disabled?: boolean;
  /** Layout-only classes (e.g. `w-32`). */
  class?: string;
  /** Stable test identifier placed on the pressable trigger. */
  testID?: string;
  /** Called with the chosen option's value. */
  onChange: (value: string) => void;
}

/** Styled dropdown wrapping `nsh/base` Select (popup on desktop, bottom sheet on touch). */
export function Select(props: SelectProps) {
  const selectedLabel = () =>
    props.options.find((o) => o.value === props.value)?.label ?? props.value;

  return (
    <BaseSelect
      items={props.options.map((o) => ({
        value: o.value,
        title: o.label,
        disabled: o.disabled,
      }))}
      value={props.value}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      class={props.class}
      offset={4}
      cover={false}
      backdropClass="bg-scrim"
      popupClass="rounded-(--radius-lg) border border-border bg-popover p-1.5 pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-md overflow-hidden"
      listClass="gap-0.5"
      itemClass="min-h-11 rounded-(--radius) px-3.5 py-2.5 text-sm text-popover-foreground focus:bg-accent focus:text-accent-foreground selected:font-semibold selected:text-primary disabled:opacity-50"
      onChange={(e) => {
        if (e.value !== null) props.onChange(e.value);
      }}
      trigger={
        <View
          testID={props.testID}
          class={`min-h-11 flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3.5 py-2.5 hover:bg-muted active:bg-muted disabled:opacity-50 ${FOCUS_RING_CLASS} ${ROW_MOTION_CLASS}`}
        >
          <Text class="text-sm font-medium text-foreground">{selectedLabel()}</Text>
          <Icon name="chevronDown" size="sm" color="muted-foreground" />
        </View>
      }
    />
  );
}
