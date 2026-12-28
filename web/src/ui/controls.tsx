// Form controls. Each is the native element underneath, so it takes native props and a ref, works
// with react-hook-form's register(), and behaves the way the platform's controls behave. Put each
// inside a <Field> (src/ui/form.tsx), which gives it its label.

import { ChevronDown } from "lucide-react";
import {
  type InputHTMLAttributes,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from "react";
import { type Content, cn } from "@/ui/cn";

const control = [
  "w-full rounded-md border border-edge bg-page px-3 text-base text-ink",
  "placeholder:text-ink-2 transition-colors duration-150 ease-out",
  "hover:border-ink-2",
  "disabled:cursor-not-allowed disabled:bg-hover disabled:text-ink-2",
  "aria-invalid:border-ink-red aria-invalid:bg-ink-red-wash",
];

type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

export function TextInput({ className, type = "text", ...props }: InputProps) {
  return <input type={type} className={cn(control, "h-10", className)} {...props} />;
}

/** A password, with a way to see what was typed: mistyped passwords are the usual reason sign-in fails. */
export function PasswordInput({ className, ...props }: InputProps) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <input type={shown ? "text" : "password"} className={cn(control, "h-10 pr-16", className)} {...props} />
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => setShown((now) => !now)}
        className="absolute inset-y-0 right-0 rounded-md px-3 text-sm font-semibold text-carbon -outline-offset-2 hover:underline"
      >
        {shown ? "Hide" : "Show"}
        <span className="sr-only"> password</span>
      </button>
    </span>
  );
}

/**
 * A moment: a date and a time of day, as the clock reads where the company is. The value is the
 * browser's own text for it ("2026-12-17T14:30"); turn it into what the API takes with
 * `momentFromInput` from "@/lib", and fill it from an API value with `inputFromMoment`.
 */
export function DateTimeInput({ className, ...props }: InputProps) {
  return <input type="datetime-local" className={cn(control, "num h-10", className)} {...props} />;
}

/**
 * Money and quantities. The value stays text from the field to the API and back; it is never
 * turned into a number here. Right-aligned in the mono face, like every figure in a table.
 */
export function DecimalInput({ className, ...props }: InputProps) {
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      className={cn(control, "num h-10 text-right", className)}
      {...props}
    />
  );
}

export function DateInput({ className, ...props }: InputProps) {
  return <input type="date" className={cn(control, "num h-10", className)} {...props} />;
}

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> };

export function Textarea({ className, rows = 3, ...props }: TextareaProps) {
  return <textarea rows={rows} className={cn(control, "py-2", className)} {...props} />;
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> };

/** The platform's own select, with our edge and a drawn chevron in place of the browser's arrow. */
export function Select({ className, children, ...props }: SelectProps) {
  return (
    <span className="relative block">
      <select className={cn(control, "h-10 appearance-none pr-9", className)} {...props}>
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-2"
      />
    </span>
  );
}

type CheckboxProps = Omit<InputProps, "type"> & { label: Content; hint?: Content };

export function Checkbox({ label, hint, className, id, ...props }: CheckboxProps) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <input
        id={inputId}
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 rounded-sm"
        aria-describedby={hint ? `${inputId}-hint` : undefined}
        {...props}
      />
      <div>
        <label htmlFor={inputId} className="font-medium">
          {label}
        </label>
        {hint ? (
          <p id={`${inputId}-hint`} className="text-sm text-ink-2">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}
