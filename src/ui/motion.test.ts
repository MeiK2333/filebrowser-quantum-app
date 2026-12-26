import { describe, expect, test } from "nsh/test";
import {
  BUTTON_MOTION_CLASS,
  FOCUS_RING_CLASS,
  ICON_BUTTON_MOTION_CLASS,
  MOTION,
  ROW_MOTION_CLASS,
} from "./motion";

describe("motion token and shared class invariants", () => {
  test("MOTION numeric tokens stay positive and typed for their purpose", () => {
    expect(MOTION.fast).toBeGreaterThan(0);
    expect(MOTION.base).toBeGreaterThan(0);
    expect(MOTION.scrollFadingEdge).toBeGreaterThan(0);
    expect(Number.isInteger(MOTION.scrollFadingEdge)).toBe(true);
  });

  test("button press scales stay exclusive to button constants and reduced-motion safe", () => {
    expect(BUTTON_MOTION_CLASS.includes("active:scale-[0.97]")).toBe(true);
    expect(BUTTON_MOTION_CLASS.includes("duration-150")).toBe(true);
    expect(BUTTON_MOTION_CLASS.includes("motion-reduce:transition-none")).toBe(true);
    expect(BUTTON_MOTION_CLASS.includes("motion-reduce:active:scale-100")).toBe(true);

    expect(ICON_BUTTON_MOTION_CLASS.includes("active:scale-[0.95]")).toBe(true);
    expect(ICON_BUTTON_MOTION_CLASS.includes("motion-reduce:transition-none")).toBe(true);
    expect(ICON_BUTTON_MOTION_CLASS.includes("motion-reduce:active:scale-100")).toBe(true);
  });

  test("row transition never scales and always reduces motion", () => {
    expect(ROW_MOTION_CLASS.includes("duration-150")).toBe(true);
    expect(ROW_MOTION_CLASS.includes("motion-reduce:transition-none")).toBe(true);
    expect(ROW_MOTION_CLASS.includes("scale")).toBe(false);
    expect(FOCUS_RING_CLASS.includes("focus-visible:outline-ring")).toBe(true);
  });
});
