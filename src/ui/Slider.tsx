import { Slider as BaseSlider } from "nsh/base";
import { FOCUS_RING_CLASS } from "./motion";

export interface SliderProps {
  /** Controlled value. */
  value: number;
  /** Minimum value (default `0`). */
  min?: number;
  /** Maximum value (default `100`). */
  max?: number;
  /** Step increment; `0` allows continuous values (default `1`). */
  step?: number;
  /** Disables interaction. */
  disabled?: boolean;
  /** Accessible name for the thumb. */
  accessibilityLabel: string;
  /** Layout-only classes from the caller (e.g. `flex-1`). */
  class?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Fires on every value change while pressing or dragging. */
  onChange?: (e: { value: number }) => void;
  /** Fires once when the press or drag ends at its final value. */
  onChangeEnd?: (e: { value: number }) => void;
}

/** Styled single-value slider wrapping `nsh/base` Slider with a 48dp touch track. */
export function Slider(props: SliderProps) {
  return (
    <BaseSlider
      testID={props.testID}
      value={props.value}
      min={props.min ?? 0}
      max={props.max ?? 100}
      step={props.step ?? 1}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange?.({ value: Number(e.value) })}
      onChangeEnd={(e) => props.onChangeEnd?.({ value: Number(e.value) })}
      class={`w-full disabled:opacity-45 ${props.class ?? ""}`}
      trackClass="min-h-12 w-full justify-center"
      indicatorClass="h-1.5 w-full rounded-full bg-muted"
      rangeClass="rounded-full bg-primary"
      thumbClass={`size-5 rounded-full border-2 border-primary bg-background shadow-sm ${FOCUS_RING_CLASS}`}
    />
  );
}
