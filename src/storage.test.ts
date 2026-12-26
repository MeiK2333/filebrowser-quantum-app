import { describe, expect, test } from "nsh/test";
import { DEFAULT_PREFERENCES, mergePreferences } from "./storage";

describe("preference persistence merge contract", () => {
  test("defaults match documented app preferences", () => {
    expect(DEFAULT_PREFERENCES).toEqual({
      sortKey: "name",
      sortDir: "asc",
      viewMode: "list",
      showHidden: false,
      themeScheme: "system",
      maxConcurrentDownloads: 2,
    });
  });

  test("merges partial stored preferences over defaults and returns fresh objects", () => {
    const merged = mergePreferences('{"sortDir":"desc","showHidden":true,"maxConcurrentDownloads":6}');
    expect(merged.sortDir).toBe("desc");
    expect(merged.showHidden).toBe(true);
    expect(merged.maxConcurrentDownloads).toBe(6);
    expect(merged.sortKey).toBe("name");
    expect(merged.viewMode).toBe("list");
    expect(merged.themeScheme).toBe("system");
    merged.maxConcurrentDownloads = 99;
    expect(DEFAULT_PREFERENCES.maxConcurrentDownloads).toBe(2);
  });

  test("survives empty, corrupt, and non-record legacy JSON values without garbage keys", () => {
    const badInputs = [
      null,
      undefined,
      "",
      "{not-json",
      "null",
      "[]",
      '"string-value"',
      "42",
      "true",
    ];
    for (const raw of badInputs) {
      const m = mergePreferences(raw);
      expect(m).toEqual(DEFAULT_PREFERENCES);
      expect(Object.keys(m).sort()).toEqual(Object.keys(DEFAULT_PREFERENCES).sort());
      expect("0" in m).toBe(false);
    }
  });
});
