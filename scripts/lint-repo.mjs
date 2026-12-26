#!/usr/bin/env node
/**
 * Zero-dependency repository convention linter (Node >= 20, no package.json required).
 *
 * Replaces mechanically enforceable design and code prose rules with executable checks.
 * Run directly: `node scripts/lint-repo.mjs`
 * Self-tests: `node --test scripts/lint-repo.test.mjs`
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PALETTE_COLORS = [
  "slate", "gray", "zinc", "neutral", "stone", "red", "orange", "amber", "yellow", "lime",
  "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia",
  "pink", "rose",
].join("|");

const PALETTE_RE = new RegExp(
  `(?:^|[^a-zA-Z0-9_-])(?:[a-z0-9-]+:)*(?:bg|text|border|outline|ring|fill|stroke|from|to|via)-(?:black|white|${PALETTE_COLORS})(?:-\\d{2,3})?(?:\\/\\d{1,3})?(?![a-zA-Z0-9_-])`,
  "g",
);
const RAW_HEX_RE = /(?<![\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-fA-F])/g;
const RGB_HSL_RE = /\b(?:rgba?|hsla?)\s*\(/g;
const FIXED_RADIUS_RE =
  /(?:^|[^a-zA-Z0-9_-])(?:[a-z0-9-]+:)*rounded(?:-(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee))?-(?:none|sm|md|lg|xl|2xl|3xl)(?![a-zA-Z0-9_-])/g;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

const STYLED_COMPONENTS = new Set([
  "Button", "IconButton", "Card", "Badge", "Banner", "PressableRow", "SelectableCard",
  "TextInput", "Textarea", "Switch", "Checkbox", "SegmentedTabs", "BottomNavBar",
  "ModalDialog", "BottomSheet", "Select", "Slider", "SheetActionItem",
]);
const HEIGHT_SENSITIVE_COMPONENTS = new Set([
  "Button", "TextInput", "Textarea", "PressableRow", "SheetActionItem",
]);
const TEXT_CLASS_ALLOW_RE =
  /^text-(?:xs|sm|base|lg|xl|[2-9]xl|left|center|right|justify|wrap|nowrap|balance|pretty)$/;
const BORDER_CLASS_ALLOW_RE =
  /^(?:border(?:-(?:0|2|4|8|[trblsexy](?:-(?:0|2|4))?))?|border-border(?:\/\d{1,3})?)$/;

/** Replace JS/TS/Rust comments with spaces (keeping newlines) so line numbers stay accurate and strings stay intact. */
export function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  let prevSig = "";

  const isRegexStart = (ch, prev) =>
    !prev || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /(?:return|throw|case|typeof|void|delete|in|of|yield|await)$/.test(out.trimEnd().slice(-10));

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < n && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < n) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          out += source[i] + (source[i + 1] ?? "");
          i += 2;
        } else {
          out += source[i];
          i += 1;
        }
      }
      if (i < n) {
        out += source[i];
        i += 1;
      }
      prevSig = quote;
      continue;
    }
    if (ch === "`") {
      i = scanTemplate(source, i, (text) => {
        out += text;
      });
      prevSig = "`";
      continue;
    }
    if (ch === "/" && isRegexStart(ch, prevSig)) {
      out += "/";
      i += 1;
      let inClass = false;
      while (i < n && source[i] !== "\n") {
        if (source[i] === "\\") {
          out += source[i] + (source[i + 1] ?? "");
          i += 2;
          continue;
        }
        if (source[i] === "[") inClass = true;
        else if (source[i] === "]") inClass = false;
        else if (source[i] === "/" && !inClass) {
          out += "/";
          i += 1;
          while (i < n && /[a-z]/i.test(source[i])) {
            out += source[i];
            i += 1;
          }
          break;
        }
        out += source[i];
        i += 1;
      }
      prevSig = "/";
      continue;
    }

    out += ch;
    if (!/\s/.test(ch)) prevSig = ch;
    i += 1;
  }
  return out;
}

function scanTemplate(source, start, emit) {
  // start points at opening backtick
  let i = start;
  emit("`");
  i += 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      emit(source.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === "`") {
      emit("`");
      return i + 1;
    }
    if (ch === "$" && source[i + 1] === "{") {
      emit("${");
      i += 2;
      let depth = 1;
      while (i < source.length && depth > 0) {
        const c = source[i];
        if (c === "\\") {
          emit(source.slice(i, i + 2));
          i += 2;
          continue;
        }
        if (c === "{") depth += 1;
        else if (c === "}") depth -= 1;
        if (depth === 0) {
          emit("}");
          i += 1;
          break;
        }
        // Nested strings/templates inside interpolation: delegate recursively for backticks, keep others simple.
        if (c === "`") {
          i = scanTemplate(source, i, emit);
          continue;
        }
        if (c === '"' || c === "'") {
          const q = c;
          emit(q);
          i += 1;
          while (i < source.length && source[i] !== q) {
            if (source[i] === "\\") {
              emit(source.slice(i, i + 2));
              i += 2;
            } else {
              emit(source[i]);
              i += 1;
            }
          }
          if (i < source.length) {
            emit(source[i]);
            i += 1;
          }
          continue;
        }
        emit(c);
        i += 1;
      }
      continue;
    }
    emit(ch);
    i += 1;
  }
  return i;
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === "\n") line += 1;
  }
  return line;
}

/** Extract JSX opening tags of `tagName` (or all names matching filter) respecting quotes and {} nesting. */
export function extractJsxOpeningTags(source, tagName) {
  const out = [];
  const re = new RegExp(`<${tagName}\\b`, "g");
  let m;
  while ((m = re.exec(source))) {
    const start = m.index;
    let i = re.lastIndex;
    let braces = 0;
    let quote = null;
    for (; i < source.length; i += 1) {
      const c = source[i];
      if (quote) {
        if (c === "\\") {
          i += 1;
          continue;
        }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        quote = c;
        continue;
      }
      if (c === "{") braces += 1;
      else if (c === "}") braces = Math.max(0, braces - 1);
      else if (c === ">" && braces === 0) break;
    }
    out.push({ tag: tagName, start, text: source.slice(start, Math.min(i + 1, source.length)) });
    re.lastIndex = Math.min(i + 1, source.length);
  }
  return out;
}

/** Returns string literal contents (and static template chunks) assigned to an attribute on a JSX tag. */
export function getAttrStringLiterals(tagText, attrName) {
  const re = new RegExp(`(?:^|[\\s{])${attrName}\\s*=\\s*`, "g");
  const values = [];
  let m;

  const readQuoted = (i, q) => {
    i += 1;
    let s = "";
    while (i < tagText.length && tagText[i] !== q) {
      if (tagText[i] === "\\") {
        i += 1;
        s += tagText[i] ?? "";
      } else {
        s += tagText[i];
      }
      i += 1;
    }
    return { s, end: i + 1 };
  };

  // Scans a JS/JSX expression (inside braces), collecting every literal string/chunk without merging across expressions.
  const scanExpr = (i, stopAtBraceDepth0) => {
    let depth = 0;
    while (i < tagText.length) {
      const c = tagText[i];
      if (c === "{") {
        depth += 1;
        i += 1;
        continue;
      }
      if (c === "}") {
        if (depth === 0 && stopAtBraceDepth0) return i + 1;
        depth = Math.max(0, depth - 1);
        i += 1;
        continue;
      }
      if (c === '"' || c === "'") {
        const r = readQuoted(i, c);
        values.push(r.s);
        i = r.end;
        continue;
      }
      if (c === "`") {
        i += 1;
        let chunk = "";
        while (i < tagText.length) {
          const tc = tagText[i];
          if (tc === "\\") {
            chunk += tagText[i + 1] ?? "";
            i += 2;
            continue;
          }
          if (tc === "`") {
            if (chunk.trim()) values.push(chunk);
            i += 1;
            break;
          }
          if (tc === "$" && tagText[i + 1] === "{") {
            if (chunk.trim()) values.push(chunk);
            chunk = "";
            i = scanExpr(i + 2, true);
            continue;
          }
          chunk += tc;
          i += 1;
        }
        continue;
      }
      i += 1;
    }
    return i;
  };

  while ((m = re.exec(tagText))) {
    const i = re.lastIndex;
    const c = tagText[i];
    if (c === '"' || c === "'") {
      const r = readQuoted(i, c);
      values.push(r.s);
      re.lastIndex = r.end;
    } else if (c === "{") {
      const end = scanExpr(i + 1, true);
      re.lastIndex = end;
    }
  }
  return values;
}

function isTestFile(rel) {
  return /\.test\.(ts|tsx)$/.test(rel);
}
function isPresentationFile(rel) {
  return (rel === "App.tsx" || rel.startsWith("src/")) && /\.(ts|tsx)$/.test(rel) && !isTestFile(rel);
}
function diag(rule, file, line, message) {
  return { rule, file, line, message };
}
function lineMatches(source, re) {
  const hits = [];
  let m;
  const r = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  while ((m = r.exec(source))) {
    hits.push({ index: m.index, match: m[0].trim() });
  }
  return hits;
}

/** Lint a single TS/TSX source string by its POSIX relative path. Pure and side-effect free. */
export function lintSourceFile(relPath, rawSource) {
  const rel = relPath.replace(/\\/g, "/");
  const src = stripComments(rawSource);
  const errors = [];
  const pres = isPresentationFile(rel);
  const insideUi = rel.startsWith("src/ui/");
  const testFile = isTestFile(rel);

  // 1. Presentation color & palette restrictions.
  if (pres) {
    for (const h of lineMatches(src, RAW_HEX_RE)) {
      errors.push(diag("no-raw-color", rel, lineOf(src, h.index), `Raw hex color ${h.match} forbidden; use semantic theme tokens.`));
    }
    for (const h of lineMatches(src, RGB_HSL_RE)) {
      errors.push(diag("no-raw-color", rel, lineOf(src, h.index), `Functional color ${h.match} forbidden; use theme tokens.`));
    }
    for (const h of lineMatches(src, PALETTE_RE)) {
      errors.push(diag("no-palette-class", rel, lineOf(src, h.index), `Tailwind palette class forbidden: ${h.match}`));
    }
    for (const h of lineMatches(src, FIXED_RADIUS_RE)) {
      errors.push(diag("radius-token-only", rel, lineOf(src, h.index), `Fixed Tailwind radius class forbidden: ${h.match}; use rounded-(--radius*) or rounded-full.`));
    }
    if (EMOJI_RE.test(src)) {
      errors.push(diag("no-emoji-glyph", rel, lineOf(src, src.search(EMOJI_RE)), "Emoji/pictographic glyph forbidden in presentation code; use <Icon>."));
    }
    if (/\/api\/media\/stream/.test(src)) {
      errors.push(diag("no-media-stream-endpoint", rel, lineOf(src, src.indexOf("/api/media/stream")), "Use downloadUrl/streamUrl (/api/resources/download); /api/media/stream rejects non-Range first requests with 416."));
    }
  }

  // 2. Module boundaries: nsh/base and AlertDialog encapsulation, ui barrel imports.
  if (!insideUi && /\.(ts|tsx)$/.test(rel)) {
    const baseImport = /(?:from\s*["']nsh\/base(?:\/[^"']*)?["']|import\s*\(\s*["']nsh\/base)/.exec(src);
    if (baseImport) {
      errors.push(diag("ui-layer-boundary", rel, lineOf(src, baseImport.index), "`nsh/base` imports are only allowed inside src/ui/; import styled components from src/ui barrel."));
    }
    const alertCall = /\bAlertDialog\.show\s*\(/.exec(src);
    if (alertCall) {
      errors.push(diag("ui-layer-boundary", rel, lineOf(src, alertCall.index), "Call confirmAction/chooseAction from src/ui instead of AlertDialog.show directly."));
    }
    const deepUi = /from\s*["']((?:\.{1,2}\/[^"']*?)?ui\/[^"']+)["']/g;
    let dm;
    while ((dm = deepUi.exec(src))) {
      errors.push(diag("ui-barrel-import", rel, lineOf(src, dm.index), `Import from the src/ui barrel (../ui or ./src/ui) instead of deep path "${dm[1]}".`));
    }
  }

  if (!pres) return errors;

  // 3. Caller class overrides on styled components & fixed control heights (outside src/ui/).
  if (!insideUi) for (const comp of STYLED_COMPONENTS) {
    for (const tag of extractJsxOpeningTags(src, comp)) {
      const classLits = getAttrStringLiterals(tag.text, "class");
      for (const lit of classLits) {
        for (const rawTok of lit.split(/\s+/)) {
          const tok = rawTok.trim();
          if (!tok) continue;
          const base = tok.includes(":") ? tok.split(":").pop() : tok;
          let bad = null;
          if (base.startsWith("bg-") && base !== "bg-transparent") bad = `background class "${base}"`;
          else if (base.startsWith("rounded")) bad = `radius class "${base}"`;
          else if (base.startsWith("shadow")) bad = `shadow class "${base}"`;
          else if (base.startsWith("opacity-")) bad = `opacity class "${base}" (use dimmed/state props)`;
          else if (base.startsWith("border-") && !BORDER_CLASS_ALLOW_RE.test(base)) bad = `border color class "${base}"`;
          else if (base === "border") bad = null;
          else if (base.startsWith("ring-")) bad = `ring class "${base}"`;
          else if (base.startsWith("text-") && !TEXT_CLASS_ALLOW_RE.test(base)) bad = `text color/size override "${base}"`;
          if (bad) {
            errors.push(diag("ui-caller-layout-only", rel, lineOf(src, tag.start), `<${comp}> class must be layout-only; remove ${bad} (use variant/size/tone/selected props).`));
          }
          if (HEIGHT_SENSITIVE_COMPONENTS.has(comp) && comp !== "Textarea" && /^h-\d/.test(base)) {
            errors.push(diag("control-min-height", rel, lineOf(src, tag.start), `<${comp}> must use min-h-* + padding rather than fixed h-* (${base}).`));
          }
        }
      }
    }
  }

  // 4. Motion rules.
  if (rel !== "src/ui/motion.ts") {
    for (const h of lineMatches(src, /\b(?:[a-z-]+:)*active:scale-[^\s"'`]+/g)) {
      errors.push(diag("motion-scale-buttons-only", rel, lineOf(src, h.index), `Press scale (${h.match}) is only allowed via motion.ts button constants.`));
    }
  }
  for (const h of lineMatches(src, /(?:^|[\s"'`{])(?:[a-z-]+:)*transition-(?:\[width[^\]]*\]|\[height[^\]]*\]|width|height)(?![\w-])/g)) {
    errors.push(diag("motion-no-size-tween", rel, lineOf(src, h.index), `Width/height transitions forbidden on progress/stat bars: ${h.match}`));
  }
  for (const h of lineMatches(src, /(?:duration|scale)-\[[^\]]*\$\{[^\]]*\]/g)) {
    errors.push(diag("motion-static-class", rel, lineOf(src, h.index), `Dynamic interpolation in Tailwind motion class is not statically scanned: ${h.match}`));
  }
  for (const h of lineMatches(src, /(?:^|[\s"'`{])(?:[a-z-]+:)*duration-(?:\[[^\]]*\]|\d+)(?![\w-])/g)) {
    const tok = h.match.trim();
    const base = tok.split(":").pop();
    const allowed = rel === "src/ui/Toast.tsx" ? base === "duration-150" || base === "duration-200" : base === "duration-150";
    if (!allowed) {
      errors.push(diag("motion-duration-token", rel, lineOf(src, h.index), `Duration "${tok}" outside motion scale; use duration-150 (duration-200 only inside Toast.tsx).`));
    }
  }
  // Custom transition strings must carry motion-reduce fallback in the same literal.
  for (const m of src.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g)) {
    const lit = m[1] ?? m[2] ?? m[3] ?? "";
    if (/\btransition-(?:colors|transform|all|opacity)\b/.test(lit) && !/\bmotion-reduce:transition-none\b/.test(lit)) {
      // Allow composing with shared motion constants that already include motion-reduce in the same file:
      if (lit.includes("ROW_MOTION_CLASS") || lit.includes("BUTTON_MOTION_CLASS")) continue;
      errors.push(diag("motion-reduce-required", rel, lineOf(src, m.index), `Transition literal "${lit}" missing motion-reduce:transition-none.`));
    }
  }

  // 5. Images: thumbnails/icons set fadeDuration={0}; PreviewModal large image is the documented exception.
  if (rel !== "src/components/PreviewModal.tsx") {
    for (const tag of extractJsxOpeningTags(src, "Image")) {
      if (!/fadeDuration\s*=\s*\{\s*0\s*\}/.test(tag.text)) {
        errors.push(diag("image-fade-duration-zero", rel, lineOf(src, tag.start), "<Image> outside PreviewModal.tsx must set fadeDuration={0}."));
      }
    }
  }

  // 6. Safe area / keyboard.
  if (src.includes("env(keyboard-inset-height)")) {
    errors.push(diag("no-keyboard-inset-env", rel, lineOf(src, src.indexOf("env(keyboard-inset-height)")), "Use safeArea()/keyboardFrame() or ModalDialog built-in avoidance instead of env(keyboard-inset-height)."));
  }

  void testFile;
  return errors;
}

export function checkThemeJsonText(text) {
  const errors = [];
  let theme;
  try {
    theme = JSON.parse(text);
  } catch (err) {
    return [diag("theme-token-parity", "theme.json", 1, `Invalid JSON: ${err.message}`)];
  }
  const css = theme?.cssVars ?? {};
  const light = css.light ?? {};
  const dark = css.dark ?? {};
  const lk = Object.keys(light).sort();
  const dk = Object.keys(dark).sort();
  if (JSON.stringify(lk) !== JSON.stringify(dk)) {
    const onlyLight = lk.filter((k) => !(k in dark));
    const onlyDark = dk.filter((k) => !(k in light));
    errors.push(diag("theme-token-parity", "theme.json", 1, `cssVars.light/dark key mismatch (only light: ${onlyLight.join(",")}; only dark: ${onlyDark.join(",")}).`));
  }
  for (const [scheme, obj] of [["light", light], ["dark", dark]]) {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v !== "string" || v.trim() === "") {
        errors.push(diag("theme-token-parity", "theme.json", 1, `cssVars.${scheme}.${k} must be a non-empty token string.`));
      }
    }
  }
  for (const key of ["radius", "radius-sm", "radius-lg", "radius-xl"]) {
    if (typeof css.theme?.[key] !== "string") {
      errors.push(diag("theme-token-parity", "theme.json", 1, `cssVars.theme.${key} is required.`));
    }
  }
  return errors;
}

export function checkMotionLiveness(motionSource, consumerSources) {
  const errors = [];
  const clean = stripComments(motionSource);
  const block = /export\s+const\s+MOTION\s*=\s*\{([\s\S]*?)\}\s*as\s+const/.exec(clean);
  if (!block) {
    return [diag("motion-token-liveness", "src/ui/motion.ts", 1, "Could not find `export const MOTION = { ... } as const`.")];
  }
  const keys = [...block[1].matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*:/g)].map((m) => m[1]);
  const joined = consumerSources.map(([rel, s]) => (rel === "src/ui/motion.ts" || isTestFile(rel) ? "" : stripComments(s))).join("\n");
  for (const key of keys) {
    if (!new RegExp(`\\bMOTION\\.${key}\\b`).test(joined)) {
      errors.push(diag("motion-token-liveness", "src/ui/motion.ts", lineOf(clean, clean.indexOf(`${key}:`)), `MOTION.${key} has no consumer outside motion.ts; remove dead tokens.`));
    }
  }
  return errors;
}

export function checkRustModuleSurface(libRsRaw, cargoTomlRaw) {
  const errors = [];
  const lib = stripComments(libRsRaw);
  if (!/#\[native_module\("fbq-downloader"\)\]/.test(lib)) {
    errors.push(diag("native-module-surface", "ext/fbq-downloader/src/lib.rs", 1, 'Missing #[native_module("fbq-downloader")].'));
  }
  const structs = [...lib.matchAll(/#\[module\]\s*(?:pub\s+)?struct\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]).sort();
  if (JSON.stringify(structs) !== JSON.stringify(["Downloader", "LocalFiles"])) {
    errors.push(diag("native-module-surface", "ext/fbq-downloader/src/lib.rs", 1, `#[module] structs must be exactly Downloader and LocalFiles, got: ${structs.join(", ")}.`));
  }
  const core = /nsh-core\s*=\s*"([^"]+)"/.exec(cargoTomlRaw)?.[1];
  const android = /nsh-platform-android\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"/.exec(cargoTomlRaw)?.[1];
  if (!core || !android || core !== android) {
    errors.push(diag("native-module-surface", "ext/fbq-downloader/Cargo.toml", 1, `nsh-core (${core}) and nsh-platform-android (${android}) versions must match.`));
  }
  return { errors, nshCoreVersion: core };
}

export function checkReleaseWorkflowText(workflowText, nshCoreVersion) {
  const errors = [];
  const lines = workflowText.split(/\r?\n/);
  const codeLines = lines.filter((l) => !l.trim().startsWith("#"));
  const nshTestLines = codeLines.filter((l) => /\bnsh\s+test\b/.test(l));
  if (nshTestLines.length === 0) {
    errors.push(diag("ci-release-safety", ".github/workflows/release.yml", 1, "Release workflow must keep explicit non-live test gate steps."));
  }
  for (const line of nshTestLines) {
    const lineNo = lines.indexOf(line) + 1;
    if (!/[\w./-]+\.test\.tsx?\b/.test(line)) {
      errors.push(diag("ci-release-safety", ".github/workflows/release.yml", lineNo, `Never run bare \`nsh test\` in CI (would hit Live Integration server); pass explicit test file paths.`));
    }
    if (/App\.test\.tsx\b/.test(line) && !/--filter\s+["']?Mocked\b/.test(line)) {
      errors.push(diag("ci-release-safety", ".github/workflows/release.yml", lineNo, `Running App.test.tsx in CI must pass --filter "Mocked" to exclude Live Integration.`));
    }
  }
  if (!codeLines.some((l) => /\bnsh\s+check\b/.test(l))) {
    errors.push(diag("ci-release-safety", ".github/workflows/release.yml", 1, "Release workflow must run `nsh check` type gate."));
  }
  if (!/tags:\s*\r?\n\s*-\s*["']?v\*/.test(workflowText)) {
    errors.push(diag("ci-release-safety", ".github/workflows/release.yml", 1, 'Release workflow must only trigger on "v*" tags.'));
  }
  const setupVer = /version:\s*["']v([0-9]+\.[0-9]+\.[0-9]+)["']/.exec(workflowText)?.[1];
  if (nshCoreVersion && setupVer !== nshCoreVersion) {
    errors.push(diag("ci-release-safety", ".github/workflows/release.yml", 1, `setup-nsh version (v${setupVer}) must equal Cargo.toml nsh-core (${nshCoreVersion}).`));
  }
  for (const token of ["ANDROID_KEYSTORE_BASE64", "ANDROID_KEY_ALIAS", "ANDROID_KEYSTORE_PASSWORD", "NSH_KEYSTORE_PASSWORD", "Incomplete signing secrets"]) {
    if (!workflowText.includes(token)) {
      errors.push(diag("ci-release-safety", ".github/workflows/release.yml", 1, `Release signing guard missing expected element: ${token}`));
    }
  }
  return errors;
}

export function checkTrackedPaths(trackedPaths) {
  const errors = [];
  for (const raw of trackedPaths) {
    const p = raw.replace(/\\/g, "/");
    if (p.startsWith(".nsh/") || /(^|\/)target\//.test(p)) {
      errors.push(diag("git-generated-cleanliness", p, 1, "Generated/build output directories must never be committed."));
    }
    if (/\.(jks|keystore)$/i.test(p)) {
      errors.push(diag("git-keystore-cleanliness", p, 1, "Keystore files must never be committed."));
    }
  }
  if (trackedPaths.map((p) => p.replace(/\\/g, "/")).includes("package.json")) {
    errors.push(diag("no-package-json", "package.json", 1, "Keep repository free of package.json / npm dependency manifests; scripts use Node built-ins only."));
  }
  return errors;
}

function walkFiles(dir, filter, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/** Run the full linter against a checkout root. Returns sorted diagnostics array. */
export function lintRepo(rootDir) {
  const root = path.resolve(rootDir);
  const errors = [];
  const srcRoot = path.join(root, "src");
  const tsFiles = [
    ...walkFiles(srcRoot, (f) => /\.(ts|tsx)$/.test(f)),
    path.join(root, "App.tsx"),
  ].filter((f) => fs.existsSync(f));
  const sources = [];
  for (const abs of tsFiles) {
    const rel = path.relative(root, abs).replace(/\\/g, "/");
    const text = fs.readFileSync(abs, "utf8");
    sources.push([rel, text]);
    errors.push(...lintSourceFile(rel, text));
  }

  errors.push(...checkThemeJsonText(fs.readFileSync(path.join(root, "theme.json"), "utf8")));
  errors.push(...checkMotionLiveness(fs.readFileSync(path.join(root, "src/ui/motion.ts"), "utf8"), sources));

  const libPath = path.join(root, "ext/fbq-downloader/src/lib.rs");
  const cargoPath = path.join(root, "ext/fbq-downloader/Cargo.toml");
  let nshCoreVersion = null;
  if (fs.existsSync(libPath) && fs.existsSync(cargoPath)) {
    const r = checkRustModuleSurface(fs.readFileSync(libPath, "utf8"), fs.readFileSync(cargoPath, "utf8"));
    errors.push(...r.errors);
    nshCoreVersion = r.nshCoreVersion;
  }

  const wfPath = path.join(root, ".github/workflows/release.yml");
  if (fs.existsSync(wfPath)) {
    errors.push(...checkReleaseWorkflowText(fs.readFileSync(wfPath, "utf8"), nshCoreVersion));
  }

  try {
    const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split(/\r?\n/)
      .filter(Boolean);
    errors.push(...checkTrackedPaths(tracked));
  } catch {
    // Non-git directory (e.g. copied probe sandbox): skip git index checks.
  }

  errors.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule));
  return errors;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
  const errors = lintRepo(root);
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(`${e.file}:${e.line} [${e.rule}] ${e.message}`);
    }
    console.error(`\n✗ ${errors.length} convention violation(s) found.`);
    process.exit(1);
  }
  console.log("✓ Repository convention lint passed (0 violations).");
}
