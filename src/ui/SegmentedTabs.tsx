import { Scroll, Text } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { FOCUS_RING_CLASS, MOTION } from "./motion";

export interface TabOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  testID?: string;
}

export interface SegmentedTabsProps<T extends string = string> {
  /** Selectable options in display order. */
  options: readonly TabOption<T>[];
  /** Currently selected option value. */
  value: T;
  /** Accessible name for the tab list. */
  accessibilityLabel: string;
  /** Layout presentation: equal-width segmented control or horizontally scrollable pills. */
  variant?: "segmented" | "pills";
  /** Layout-only classes from the caller. */
  class?: string;
  /** Called when the user selects another option. */
  onChange: (e: { value: T }) => void;
}

/**
 * Styled segmented control / pill tab switcher wrapping `nsh/base` Tabs & Tab.
 * Uses the native spring-animated `indicatorClass` that automatically obeys reduced motion.
 */
export function SegmentedTabs<T extends string = string>(props: SegmentedTabsProps<T>) {
  const variant = () => props.variant ?? "segmented";

  return (
    <If
      when={variant() === "pills"}
      else={
        <Tabs
          orientation="horizontal"
          accessibilityLabel={props.accessibilityLabel}
          class={`flex-row items-center rounded-(--radius) border border-border bg-muted/60 p-1 ${props.class ?? ""}`}
          indicatorClass="inset-y-1 rounded-(--radius-sm) bg-card shadow-xs"
        >
          <Each of={props.options} key={(o) => o.value}>
            {(opt) => (
              <Tab
                testID={opt().testID}
                selected={props.value === opt().value}
                disabled={opt().disabled}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => {
                  if (props.value !== opt().value) {
                    props.onChange({ value: opt().value });
                  }
                }}
                class={`group flex-1 min-h-9 items-center justify-center rounded-(--radius-sm) px-2.5 py-1.5 transition-colors duration-150 motion-reduce:transition-none disabled:opacity-45 ${FOCUS_RING_CLASS}`}
              >
                <Text class="line-clamp-1 text-xs font-medium text-muted-foreground group-selected:font-semibold group-selected:text-foreground">
                  {opt().label}
                </Text>
              </Tab>
            )}
          </Each>
        </Tabs>
      }
    >
      <Scroll
        horizontal
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class={props.class}
        contentClass="px-3.5 py-1.5"
      >
        <Tabs
          orientation="horizontal"
          accessibilityLabel={props.accessibilityLabel}
          class="flex-row items-center gap-1.5"
          indicatorClass="inset-y-0 rounded-full bg-primary"
        >
          <Each of={props.options} key={(o) => o.value}>
            {(opt) => (
              <Tab
                testID={opt().testID}
                selected={props.value === opt().value}
                disabled={opt().disabled}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => {
                  if (props.value !== opt().value) {
                    props.onChange({ value: opt().value });
                  }
                }}
                class={`group min-h-9 items-center justify-center rounded-full px-3.5 py-1.5 transition-colors duration-150 motion-reduce:transition-none disabled:opacity-45 ${FOCUS_RING_CLASS}`}
              >
                <Text class="line-clamp-1 text-xs font-medium text-secondary-foreground group-selected:font-semibold group-selected:text-primary-foreground">
                  {opt().label}
                </Text>
              </Tab>
            )}
          </Each>
        </Tabs>
      </Scroll>
    </If>
  );
}
