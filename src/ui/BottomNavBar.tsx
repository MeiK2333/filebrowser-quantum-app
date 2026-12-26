import { Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { FOCUS_RING_CLASS } from "./motion";

export interface BottomNavItem<T extends string = string> {
  value: T;
  label: string;
  icon: IconName;
  badge?: number;
  testID?: string;
}

export interface BottomNavBarProps<T extends string = string> {
  /** Navigation destinations in display order. */
  items: readonly BottomNavItem<T>[];
  /** Currently active destination value. */
  value: T;
  /** Accessible name for the bottom navigation tablist. */
  accessibilityLabel: string;
  /** Stable test identifier for the container. */
  testID?: string;
  /** Called when the user switches destination. */
  onChange: (e: { value: T }) => void;
  /** Called when the user presses the already-selected destination again. */
  onReselect?: (e: { value: T }) => void;
}

/**
 * Mobile bottom navigation bar wrapping `nsh/base` Tabs & Tab.
 * Provides >= 48dp touch targets, semantic theme tokens, an active icon tint,
 * and optional active-task count badges.
 */
export function BottomNavBar<T extends string = string>(props: BottomNavBarProps<T>) {
  return (
    <View
      testID={props.testID}
      class="border-t border-border bg-card px-2 py-1.5"
    >
      <Tabs
        orientation="horizontal"
        accessibilityLabel={props.accessibilityLabel}
        class="flex-row items-center justify-around gap-1"
      >
        <Each of={props.items} key={(item) => item.value}>
          {(item) => {
            const isActive = () => props.value === item().value;
            const badgeCount = () => item().badge ?? 0;

            return (
              <Tab
                testID={item().testID}
                selected={isActive()}
                accessibilityLabel={
                  badgeCount() > 0
                    ? `${item().label}，${badgeCount()} 个进行中`
                    : item().label
                }
                onPress={() => {
                  if (props.value !== item().value) {
                    props.onChange({ value: item().value });
                  } else {
                    props.onReselect?.({ value: item().value });
                  }
                }}
                class={`group flex-1 min-h-13 items-center justify-center rounded-(--radius) py-1.5 px-1 gap-1 transition-colors duration-150 motion-reduce:transition-none hover:bg-muted/60 ${FOCUS_RING_CLASS}`}
              >
                <View class="flex-row items-center justify-center gap-1">
                  <Icon
                    name={item().icon}
                    size="md"
                    color={isActive() ? "primary" : "muted-foreground"}
                  />
                  <If when={badgeCount() > 0}>
                    <View class="min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5">
                      <Text class="text-xs font-semibold text-primary-foreground tabular-nums">
                        {badgeCount() > 99 ? "99+" : String(badgeCount())}
                      </Text>
                    </View>
                  </If>
                </View>
                <Text
                  class="line-clamp-1 text-xs font-medium text-muted-foreground"
                >
                  {item().label}
                </Text>
              </Tab>
            );
          }}
        </Each>
      </Tabs>
    </View>
  );
}
