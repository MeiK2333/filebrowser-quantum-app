import { cleanup, Overlay, platform, safeArea, signal, Text, View } from "nsh";
import { Toast, type ToastEntry, ToastManager, ToastStack } from "nsh/base";
import { Icon, type ColorTokenName, type IconName } from "./Icon";
import { MOTION } from "./motion";

export type ToastTone = "default" | "success" | "warning" | "error";

interface ToastPayload {
  title: string;
  tone: ToastTone;
}

const manager = new ToastManager({
  duration: MOTION.base,
  exitDuration: MOTION.fast,
  collapsedVisible: 3,
});
const entries = signal<ToastEntry[]>([]);
const expanded = signal(false);
let nextToastSeq = 1;

function syncEntries() {
  entries.set(manager.visible(3));
}

/**
 * Enqueues a non-blocking status toast managed by `nsh/base` ToastManager.
 */
export function showToast(title: string, tone: ToastTone = "default", timeoutMs = 2800): void {
  const id = `toast-${nextToastSeq++}`;
  manager.push(id, { title, tone } satisfies ToastPayload, { timeout: timeoutMs });
  syncEntries();
}

/** Dismisses all active toasts. */
export function clearToasts(): void {
  manager.dismissAll();
  syncEntries();
}

function toneVisual(tone: ToastTone): { icon: IconName; color: ColorTokenName } {
  switch (tone) {
    case "success":
      return { icon: "check", color: "success" };
    case "warning":
      return { icon: "lock", color: "warning" };
    case "error":
      return { icon: "close", color: "destructive" };
    default:
      return { icon: "fileText", color: "primary" };
  }
}

/**
 * Root toast host built on `nsh/base` ToastStack & Toast inside an Overlay.
 * Adapts placement and swipe direction between mobile (bottom pill above toolbar)
 * and desktop (bottom-right card).
 */
export function Toaster() {
  const timer = setInterval(() => {
    if (!manager.isEmpty() && manager.advance(expanded()).changed) {
      syncEntries();
    }
  }, 60);

  cleanup(() => {
    clearInterval(timer);
    manager.dismissAll();
    entries.set([]);
  });

  const isDesktop = platform.desktop;

  const dismissNewest = () => {
    const newest = entries()
      .filter((t) => t.status !== "ending")
      .at(-1);
    if (newest) {
      manager.dismiss(newest.id);
      syncEntries();
    }
  };

  return (
    <If when={entries().length > 0}>
      <Overlay
        class={
          isDesktop
            ? "pointer-events-box-none inset-x-0 bottom-0 items-end px-5"
            : "pointer-events-box-none inset-x-0 bottom-0 items-center px-4"
        }
        style={{
          paddingBottom: isDesktop ? 20 : safeArea().bottom + 116,
        }}
      >
        <ToastStack
          placement={isDesktop ? "bottomRight" : "bottomCenter"}
          class={isDesktop ? "w-80" : "w-full max-w-sm"}
          onExpandedChange={(e) => expanded.set(e.expanded)}
          onCancel={dismissNewest}
        >
          <Each of={entries()} key={(t: ToastEntry) => t.id}>
            {(entry) => {
              const payload = () => (entry().value as ToastPayload) || { title: "", tone: "default" };
              const visual = () => toneVisual(payload().tone);

              return (
                <Toast
                  testID="app-toast"
                  role={payload().tone === "error" ? "alert" : "status"}
                  transitionStatus={entry().status}
                  swipeDirection={isDesktop ? "right" : "down"}
                  accessibilityLabel={payload().title}
                  onDismissRequest={() => {
                    manager.dismiss(entry().id);
                    syncEntries();
                  }}
                  class={
                    isDesktop
                      ? "flex-row items-center gap-2.5 rounded-(--radius) border border-border bg-popover px-4 py-3 shadow-lg transition-all duration-200 motion-reduce:transition-none"
                      : "flex-row items-center gap-2.5 rounded-full border border-border bg-popover px-4 py-2.5 shadow-lg transition-all duration-200 motion-reduce:transition-none"
                  }
                  startingClass="opacity-0 translate-y-3"
                  endingClass="opacity-0 scale-95"
                  swipingClass="transition-none"
                >
                  <View class="size-4 items-center justify-center">
                    <Icon name={visual().icon} size="sm" color={visual().color} />
                  </View>
                  <Text class="flex-1 line-clamp-2 text-xs font-medium text-popover-foreground">
                    {payload().title}
                  </Text>
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
