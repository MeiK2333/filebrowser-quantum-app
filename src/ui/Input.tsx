import { Text, View, type JSX } from "nsh";
import { Input as BaseInput, type InputProps as BaseInputProps } from "nsh/base";

export type InputSize = "sm" | "md";

const INPUT_SIZE_CLASS: Record<InputSize, string> = {
  sm: "min-h-10 rounded-(--radius) px-3 py-2 text-sm",
  md: "min-h-11 rounded-(--radius) px-3.5 py-2.5 text-sm",
};

export interface TextInputProps {
  /** Controlled text value. */
  value: string;
  /** Placeholder shown when empty. */
  placeholder?: string;
  /** Size scale (default `"md"`). */
  size?: InputSize;
  /** Marks an invalid field state. */
  invalid?: boolean;
  /** Masks input characters for passwords. */
  masked?: boolean;
  /** Prevents editing while keeping text readable. */
  readonly?: boolean;
  /** Disables interaction. */
  disabled?: boolean;
  /** Keyboard layout hint. */
  keyboardType?: BaseInputProps["keyboardType"];
  /** Auto-capitalization behavior. */
  autoCapitalize?: BaseInputProps["autoCapitalize"];
  /** Auto-correction toggle. */
  autoCorrect?: boolean;
  /** Platform autofill hint. */
  autoComplete?: BaseInputProps["autoComplete"];
  /** Return key label. */
  returnKeyType?: BaseInputProps["returnKeyType"];
  /** Requests focus on mount. */
  autoFocus?: boolean;
  /** Selects existing text when focused. */
  selectTextOnFocus?: boolean;
  /** Screen reader label when no visible Field label is bound. */
  accessibilityLabel?: string;
  /** Layout-only classes (e.g. `flex-1`). */
  class?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Called when the user edits the text. */
  onChange?: (e: { value: string }) => void;
  /** Called when the user submits with Return/Enter. */
  onSubmit?: () => void;
}

/** Single-line text field wrapping `nsh/base` Input. */
export function TextInput(props: TextInputProps) {
  const size = () => props.size ?? "md";
  const borderClass = () =>
    props.invalid
      ? "border-destructive focus:border-destructive"
      : "border-input focus:border-ring";

  return (
    <BaseInput
      testID={props.testID}
      value={props.value}
      placeholder={props.placeholder}
      masked={props.masked}
      readonly={props.readonly}
      disabled={props.disabled}
      keyboardType={props.keyboardType}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      autoComplete={props.autoComplete}
      returnKeyType={props.returnKeyType}
      autoFocus={props.autoFocus}
      selectTextOnFocus={props.selectTextOnFocus}
      accessibilityLabel={props.accessibilityLabel}
      onChange={props.onChange}
      onSubmit={props.onSubmit}
      class={`border bg-background text-foreground placeholder:text-muted-foreground transition-colors duration-150 motion-reduce:transition-none focus:outline-2 focus:outline-offset-0 focus:outline-ring/25 disabled:opacity-50 ${borderClass()} ${INPUT_SIZE_CLASS[size()]} ${props.class ?? ""}`}
    />
  );
}

export interface TextareaProps {
  /** Controlled multiline text content. */
  value: string;
  /** Placeholder when empty. */
  placeholder?: string;
  /** Prevents editing while keeping text selectable/scrollable. */
  readonly?: boolean;
  /** Uses monospaced font for code and structured text. */
  mono?: boolean;
  /** Screen reader label. */
  accessibilityLabel?: string;
  /** Layout-only classes. */
  class?: string;
  /** Stable test identifier. */
  testID?: string;
  /** Called when content changes. */
  onChange?: (e: { value: string }) => void;
}

/** Multiline editor wrapping `nsh/base` Input. */
export function Textarea(props: TextareaProps) {
  return (
    <BaseInput
      testID={props.testID}
      value={props.value}
      placeholder={props.placeholder}
      multiline={true}
      readonly={props.readonly}
      autoCapitalize="none"
      autoCorrect={false}
      accessibilityLabel={props.accessibilityLabel}
      onChange={props.onChange}
      class={`bg-background p-4 text-sm text-foreground placeholder:text-muted-foreground ${props.mono ? "font-mono" : ""} ${props.class ?? ""}`}
    />
  );
}

export interface FieldProps {
  /** Visible field label. */
  label: string;
  /** Optional trailing control aligned with the label (e.g. Show/Hide toggle). */
  trailing?: JSX.Element;
  /** Optional helper description below the input. */
  description?: string;
  /** Optional validation error below the input. */
  error?: string | null;
  /** Input control slot. */
  children: JSX.Element;
}

/** Form field grouping label, control, description, and validation message on a shared spine. */
export function Field(props: FieldProps) {
  return (
    <View class="gap-1.5">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
        <If when={Boolean(props.trailing)}>
          {props.trailing}
        </If>
      </View>
      {props.children}
      <If when={Boolean(props.error)}>
        <Text class="text-xs text-destructive">{props.error ?? ""}</Text>
      </If>
      <If when={!props.error && Boolean(props.description)}>
        <Text class="text-xs text-muted-foreground">{props.description ?? ""}</Text>
      </If>
    </View>
  );
}
