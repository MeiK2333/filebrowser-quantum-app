import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkMotionLiveness,
  checkReleaseWorkflowText,
  checkRustModuleSurface,
  checkThemeJsonText,
  checkTrackedPaths,
  extractJsxOpeningTags,
  lintRepo,
  lintSourceFile,
  stripComments,
} from "./lint-repo.mjs";

const okRules = (code, rel = "src/components/Foo.tsx") => lintSourceFile(rel, code).map((e) => e.rule);
const ruleIds = (code, rel = "src/components/Foo.tsx") => lintSourceFile(rel, code).map((e) => e.rule);

describe("stripComments", () => {
  it("strips line and block comments without touching strings, templates, or regexes", () => {
    const input = [
      'const url = "http://example.com"; // trailing comment #fff',
      "const re = /\\/+/g; /* block",
      "more #123456 */ const t = `path ${foo > 1 ? 'a' : \"b\"} end`;",
    ].join("\n");
    const out = stripComments(input);
    assert.ok(out.includes('"http://example.com"'));
    assert.ok(out.includes("re = /\\/+/g;"));
    assert.ok(out.includes("foo > 1"));
    assert.ok(!out.includes("#fff"));
    assert.ok(!out.includes("#123456"));
    assert.ok(!out.includes("trailing comment"));
  });
});

describe("JSX helpers", () => {
  it("handles > inside brace expressions and extracts literal class strings", () => {
    const src = '<Card selected={a > b ? true : false} class={`gap-2 ${a > 1 ? "bg-primary/5" : "p-1"}`}></Card>';
    const tags = extractJsxOpeningTags(src, "Card");
    assert.equal(tags.length, 1);
    const r = okRules(tags[0].text);
    assert.ok(r.includes("ui-caller-layout-only"));
  });
});

describe("per-file rules", () => {
  it("no-raw-color and no-palette-class and radius-token-only", () => {
    assert.ok(okRules('const a = "bg-[#ff0000]";').includes("no-raw-color"));
    assert.ok(okRules('const a = "text-white bg-amber-500";').includes("no-palette-class"));
    assert.ok(okRules('const a = "hover:bg-black";').includes("no-palette-class"));
    assert.ok(okRules('const a = "rounded-lg rounded-t-md";').includes("radius-token-only"));
    assert.deepEqual(okRules('const a = "bg-card text-foreground border-border rounded-(--radius) rounded-full rounded-t-(--radius-xl)";'), []);
  });

  it("exempts tests from presentation color rules but still enforces nsh/base boundary", () => {
    assert.deepEqual(okRules('const expected = "#ffffff";', "src/foo.test.ts"), []);
    assert.ok(okRules('import { Button } from "nsh/base";', "src/foo.test.ts").includes("ui-layer-boundary"));
  });

  it("enforces src/ui boundaries, AlertDialog encapsulation, and barrel imports", () => {
    assert.ok(okRules('import { Button } from "nsh/base";').includes("ui-layer-boundary"));
    assert.ok(okRules('AlertDialog.show({ title: "x" });').includes("ui-layer-boundary"));
    assert.ok(okRules('import { Button } from "../ui/Button";').includes("ui-barrel-import"));
    assert.deepEqual(okRules('import { Button } from "../ui";'), []);
    // Inside src/ui, nsh/base import is allowed.
    assert.ok(!okRules('import { Button } from "nsh/base";', "src/ui/Button.tsx").includes("ui-layer-boundary"));
  });

  it("enforces layout-only class on styled components and min-height on controls", () => {
    assert.ok(okRules('<Card class="border-primary bg-primary/5 gap-2">x</Card>').includes("ui-caller-layout-only"));
    assert.ok(okRules('<Button class="text-white">x</Button>').includes("ui-caller-layout-only"));
    assert.ok(okRules('<IconButton class="opacity-50">x</IconButton>').includes("ui-caller-layout-only"));
    assert.ok(okRules('<Button class="h-10 px-2">x</Button>').includes("control-min-height"));
    assert.deepEqual(okRules('<Button class="flex-1" variant="primary">x</Button>'), []);
    assert.deepEqual(okRules('<PressableRow class="min-h-12 flex-row items-center gap-2 px-4 py-3" onPress={() => {}}>x</PressableRow>'), []);
  });

  it("enforces motion rules", () => {
    assert.ok(okRules('<View class="active:scale-[0.97] transition-colors duration-150 motion-reduce:transition-none">x</View>').includes("motion-scale-buttons-only"));
    assert.ok(okRules('<View class="transition-[width] duration-150">x</View>').includes("motion-no-size-tween"));
    assert.ok(okRules('const c = `duration-[${MOTION.base}ms]`;').includes("motion-static-class"));
    assert.ok(okRules('<View class="transition-colors duration-300">x</View>').includes("motion-duration-token"));
    assert.ok(okRules('<View class="transition-colors duration-150">x</View>').includes("motion-reduce-required"));
    assert.deepEqual(okRules('<View class="transition-colors duration-150 motion-reduce:transition-none">x</View>'), []);
    assert.deepEqual(okRules('<Toast class="transition-all duration-200 motion-reduce:transition-none" />', "src/ui/Toast.tsx"), []);
    // motion.ts comment example is not code.
    assert.deepEqual(okRules('/** Never write `duration-[${MOTION.base}ms]` */ export const x = 1;', "src/ui/motion.ts"), []);
  });

  it("enforces Image fadeDuration, emoji ban, media stream ban, and keyboard env ban", () => {
    assert.ok(okRules('<Image src="x" />').includes("image-fade-duration-zero"));
    assert.deepEqual(okRules('<Image src="x" fadeDuration={0} />'), []);
    assert.deepEqual(okRules('<Image src="x" />', "src/components/PreviewModal.tsx"), []);
    assert.ok(okRules('const s = "🚀";').includes("no-emoji-glyph"));
    assert.ok(okRules('const u = "/api/media/stream";', "src/api.ts").includes("no-media-stream-endpoint"));
    assert.ok(okRules('const s = "pb-[env(keyboard-inset-height)]";').includes("no-keyboard-inset-env"));
  });
});

describe("repo-level checks", () => {
  it("theme-token-parity", () => {
    const good = { cssVars: { theme: { radius: "1rem", "radius-sm": "0.5rem", "radius-lg": "1rem", "radius-xl": "1.5rem" }, light: { a: "#fff" }, dark: { a: "#000" } } };
    assert.deepEqual(checkThemeJsonText(JSON.stringify(good)), []);
    const bad = structuredClone(good);
    delete bad.cssVars.dark.a;
    bad.cssVars.dark.b = "#111";
    assert.ok(checkThemeJsonText(JSON.stringify(bad)).some((e) => e.rule === "theme-token-parity"));
  });

  it("motion-token-liveness", () => {
    const motion = "export const MOTION = { fast: 180, dead: 99 } as const;";
    assert.ok(checkMotionLiveness(motion, [["src/a.ts", "MOTION.fast"]]).length === 1);
    assert.deepEqual(checkMotionLiveness(motion, [["src/a.ts", "MOTION.fast; MOTION.dead"]]), []);
  });

  it("native-module-surface and Cargo version alignment", () => {
    const lib = '#[native_module("fbq-downloader")] pub mod m {} #[module] pub struct Downloader; #[module] impl Downloader {} #[module] pub struct LocalFiles;';
    const cargo = 'nsh-core = "0.11.1"\n[target.\'cfg(target_os = "android")\'.dependencies]\nnsh-platform-android = { version = "0.11.1", default-features = false }';
    assert.deepEqual(checkRustModuleSurface(lib, cargo).errors, []);
    const badLib = lib.replace('#[module] pub struct LocalFiles;', '#[module] pub struct Extra;\n#[module] pub struct LocalFiles;');
    assert.ok(checkRustModuleSurface(badLib, cargo).errors.length > 0);
    assert.ok(checkRustModuleSurface(lib, cargo.replace('0.11.1", default-features', '0.11.2", default-features')).errors.length > 0);
  });

  it("ci-release-safety catches bare nsh test and missing Mocked filter and version mismatch", () => {
    const wf = (testCmd) => `on:\n  push:\n    tags:\n      - "v*"\n      - name: Setup\n        uses: native-shell/setup-nsh@v1\n        with:\n          version: "v0.11.1"\n      - run: nsh check\n      - run: ${testCmd}\n      # NSH_KEYSTORE_PASSWORD ANDROID_KEYSTORE_BASE64 ANDROID_KEY_ALIAS ANDROID_KEYSTORE_PASSWORD Incomplete signing secrets\n`;
    assert.deepEqual(checkReleaseWorkflowText(wf('nsh test src/utils.test.ts && nsh test App.test.tsx --filter "Mocked"'), "0.11.1"), []);
    assert.ok(checkReleaseWorkflowText(wf("nsh test"), "0.11.1").some((e) => e.message.includes("bare")));
    assert.ok(checkReleaseWorkflowText(wf("nsh test App.test.tsx"), "0.11.1").length > 0);
    assert.ok(checkReleaseWorkflowText(wf("nsh test src/utils.test.ts"), "0.11.2").length > 0);
  });

  it("checkTrackedPaths rejects build outputs, keystores, and package.json", () => {
    assert.deepEqual(checkTrackedPaths(["src/a.ts", "AGENTS.md"]), []);
    const bad = checkTrackedPaths([".nsh/types/x.d.ts", "ext/fbq-downloader/target/x", "release.jks", "package.json"]);
    assert.equal(bad.length, 4);
  });
});

describe("repository integration", () => {
  it("passes with zero violations on the current checkout", () => {
    const errors = lintRepo(process.cwd());
    assert.deepEqual(errors.map((e) => `${e.file}:${e.line} [${e.rule}] ${e.message}`), []);
  });
});
