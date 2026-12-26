/** Shared motion and interaction tokens for the application's UI layer. */
export const MOTION = {
  /** Toast exit duration in ms, wired to `ToastManager` `exitDuration`. */
  fast: 180,
  /** Toast enter / stack coordination duration in ms, wired to `ToastManager` `duration`. */
  base: 240,
  /** Scroll fading-edge length in points (a length, not a duration), wired to `fadingEdgeLength`. */
  scrollFadingEdge: 12,
} as const;

/**
 * Keep transition classes as complete static literals so Tailwind's build-time scanner
 * extracts them; never interpolate `MOTION` values into class strings at runtime.
 * `Dialog` and `Sheet` entrance/exit durations are owned natively by `nsh/base`.
 */
export const FOCUS_RING_CLASS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const BUTTON_MOTION_CLASS =
  "transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100";

export const ICON_BUTTON_MOTION_CLASS =
  "transition-all duration-150 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100";

export const ROW_MOTION_CLASS =
  "transition-colors duration-150 motion-reduce:transition-none";
