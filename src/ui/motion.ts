/** Shared motion and interaction tokens for the application's UI layer. */
export const MOTION = {
  instant: 120,
  fast: 180,
  base: 240,
  slow: 360,
  scrollFadingEdge: 12,
} as const;

export const FOCUS_RING_CLASS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const BUTTON_MOTION_CLASS =
  "transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100";

export const ICON_BUTTON_MOTION_CLASS =
  "transition-all duration-150 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100";

export const ROW_MOTION_CLASS =
  "transition-colors duration-150 motion-reduce:transition-none";
