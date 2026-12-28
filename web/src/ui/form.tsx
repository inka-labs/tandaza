// Forms. The server validates: a form submits, and whatever the API says about a value is shown
// beside the field of that name. Nothing the API says can go missing, because a message with no
// field to sit beside is shown at the top of the form instead.

import {
  Children,
  cloneElement,
  createContext,
  type FormEvent,
  type FormHTMLAttributes,
  isValidElement,
  type ReactElement,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, type FieldProblem } from "@/api/http";
import { type Content, cn } from "@/ui/cn";
import { problemText } from "@/ui/layout";

/** What the API said about each value, by the API's name for it. Null outside a <Form>. */
const ProblemsContext = createContext<ReadonlyMap<string, string> | null>(null);

const NO_PROBLEMS: readonly FieldProblem[] = [];
const NO_NAMES: ReadonlySet<string> = new Set();

/** "lines.0.quantity" becomes "Line 1 quantity": a name for a value that has no field on the screen. */
function fieldLabel(path: string): string {
  const parts = path.split(".");
  const text = parts
    .map((part, index) => {
      if (/^\d+$/.test(part)) return String(Number(part) + 1);
      const word = part.replace(/_id$/, "").replaceAll("_", " ");
      // The name of a list, before the number of one of its items: "lines" then "1" reads "line 1".
      return /^\d+$/.test(parts[index + 1] ?? "") ? word.replace(/s$/, "") : word;
    })
    .join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface FormProps extends Omit<FormHTMLAttributes<HTMLFormElement>, "onSubmit"> {
  /** What the API answered when the last save was refused: the mutation's `error`. */
  error?: unknown;
  /** Called when the form is submitted and the browser's own checks (required, type) have passed. */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  children: Content;
}

/**
 * A form. Give it the save's `error` and give each <Field> the API's name for its value; that is all
 * the wiring there is. When a save is refused, each message appears beside its field, the first
 * field at fault takes the focus, and anything that is not about a field on the screen is said at
 * the top. A message goes away when its field is edited.
 */
export function Form({ error, onSubmit, className, children, ...props }: FormProps) {
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const problems = error instanceof ApiError ? error.fields : NO_PROBLEMS;

  // The fields edited since this error arrived: their messages are about values that are gone.
  const [edited, setEdited] = useState<{ error: unknown; names: ReadonlySet<string> }>({
    error,
    names: NO_NAMES,
  });
  const editedNames = edited.error === error ? edited.names : NO_NAMES;

  const beside = useMemo(() => {
    const messages = new Map<string, string>();
    for (const problem of problems) {
      if (!editedNames.has(problem.field) && !messages.has(problem.field))
        messages.set(problem.field, problem.message);
    }
    return messages;
  }, [problems, editedNames]);

  // Messages about values that have no field on the screen. Found by looking, once the fields have
  // drawn themselves, so a page cannot lose a message by forgetting to wire it.
  const [unplaced, setUnplaced] = useState(NO_PROBLEMS);
  useLayoutEffect(() => {
    const element = form.current;
    if (!element || problems.length === 0) {
      setUnplaced(NO_PROBLEMS);
    } else {
      const onScreen = new Set<string>();
      for (const holder of element.querySelectorAll<HTMLElement>("[data-field]")) {
        for (const name of (holder.dataset.field ?? "").split(" ")) onScreen.add(name);
      }
      setUnplaced(problems.filter((problem) => !onScreen.has(problem.field)));
      // Go to the first thing that needs fixing.
      element.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error, problems]);

  const general = error && problems.length === 0 ? problemText(error) : null;

  // A refusal with no field to go to: the keyboard goes to what it says, at the top of the form, so a
  // screen reader reads it and the next Tab starts from there.
  // (Once there is something at the top to go to: messages with no field are found after drawing.)
  const saidAtTop = general !== null || unplaced.length > 0;
  useLayoutEffect(() => {
    if (!error || !saidAtTop || form.current?.querySelector('[aria-invalid="true"]')) return;
    alert.current?.focus({ preventScroll: true });
  }, [error, saidAtTop]);

  function noteEdit(event: FormEvent<HTMLFormElement>) {
    const holder = (event.target as HTMLElement).closest<HTMLElement>("[data-field]");
    const names = (holder?.dataset.field ?? "").split(" ").filter((name) => beside.has(name));
    if (names.length > 0) setEdited({ error, names: new Set([...editedNames, ...names]) });
  }

  return (
    <ProblemsContext value={beside}>
      <form
        ref={form}
        className={cn("flex flex-col gap-5", className)}
        onChange={noteEdit}
        onSubmit={(event) => {
          // Always: a form that forgot this would reload the page and lose what was typed.
          event.preventDefault();
          void onSubmit(event);
        }}
        {...props}
      >
        {general || unplaced.length > 0 ? (
          <div
            ref={alert}
            role="alert"
            tabIndex={-1}
            className="scroll-mt-24 border-b border-ink-red pb-2 font-semibold text-ink-red"
          >
            {general ? <p>{general}</p> : null}
            {unplaced.map((problem) => (
              <p key={`${problem.field} ${problem.message}`}>
                {fieldLabel(problem.field)}: {problem.message}
              </p>
            ))}
          </div>
        ) : null}
        {children}
      </form>
    </ProblemsContext>
  );
}

/**
 * What the API said about a value, for a layout that cannot use <Field>. Rarely needed: a control
 * in a table cell can use `<Field labelHidden>`. Whatever element shows the message must carry
 * `data-field={name}` so the form knows the message has somewhere to sit.
 */
export function useFieldProblem(name: string | readonly string[] | undefined): string | undefined {
  const problems = useContext(ProblemsContext);
  if (!problems || name === undefined) return undefined;
  for (const one of typeof name === "string" ? [name] : name) {
    const message = problems.get(one);
    if (message !== undefined) return message;
  }
  return undefined;
}

interface RefusalProps {
  /** What was refused: a mutation's `error`. The sentence shown is the API's. */
  error?: unknown;
  /**
   * The API's name for what the message is about, when it is one of a <Form>'s but has no field to
   * sit beside: all of a role's permissions ("permissions"), a whole line ("lines.2"). The form's
   * message for that name is shown here, and the form knows it has been said.
   */
  field?: string;
  /** In the size a field's own message has: for under a line of a table or a row of a form. */
  small?: boolean;
  className?: string;
  /** The sentence itself, when the page already holds it. */
  children?: Content;
}

/**
 * The API's sentence for something it refused, where that is not beside a field: inside the dialog
 * that asked, above a group of ticks, under a line. Red ink over one red rule, the same as the top
 * of a form, so a refusal looks like one wherever it is said. Shows nothing when there is nothing
 * to say, so it can be left in place.
 */
export function Refusal({ error, field, small = false, className, children }: RefusalProps) {
  const fromForm = useFieldProblem(field);
  const text = children ?? fromForm ?? (error ? problemText(error) : null);
  const message = text ? (
    <p
      role="alert"
      className={cn(
        "text-ink-red",
        small ? "text-sm font-medium" : "border-b border-ink-red pb-2 font-semibold",
        field ? null : className,
      )}
    >
      {text}
    </p>
  ) : null;
  // The holder is there whether or not there is a message, so the form can see that a message
  // about this name has somewhere to go before it decides to say it at the top instead.
  return field ? (
    <div data-field={field} className={className}>
      {message}
    </div>
  ) : (
    message
  );
}

interface FieldProps {
  label: Content;
  /**
   * The API's name for this value: its key in the request body, as a dotted path for a value inside
   * a list ("credit_limit", "lines.0.quantity"). When a save is refused, what the API says about this
   * name is shown here. Give several names when one control stands for several values.
   */
  name?: string | readonly string[];
  /** A sentence of help under the label. Not a restatement of a validation rule. */
  hint?: Content;
  /** A message of the page's own to show here. Messages from the API need no wiring: see `name`. */
  error?: string | undefined;
  required?: boolean;
  /** Keep the label for screen readers only: for a control in a table cell, named by its column heading. */
  labelHidden?: boolean;
  className?: string;
  /** Exactly one control. It is given its id, and tied to the hint and the message. */
  children: ReactElement<{
    id?: string;
    required?: boolean;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
  }>;
}

/** A label, its control, an optional hint, and the message when something is wrong with the value. */
export function Field({
  label,
  name,
  hint,
  error,
  required = false,
  labelHidden = false,
  className,
  children,
}: FieldProps) {
  const id = useId();
  const inForm = useContext(ProblemsContext) !== null;
  const fromApi = useFieldProblem(name);
  const message = error ?? fromApi;
  const child = Children.only(children);
  const controlId = (isValidElement(child) && child.props.id) || id;
  const describedBy = [hint ? `${id}-hint` : null, message ? `${id}-error` : null].filter(Boolean).join(" ");

  return (
    <div
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      data-field={name === undefined ? undefined : typeof name === "string" ? name : name.join(" ")}
    >
      <label htmlFor={controlId} className={labelHidden ? "sr-only" : "font-semibold"}>
        {label}
        {/* Most fields in a form are needed, so the few that are not say so. A filter is never "optional". */}
        {/* The space is real text, so the label reads "Phone optional" aloud and not "Phoneoptional". */}
        {inForm && !required && !labelHidden ? (
          <span className="font-normal text-ink-2"> optional</span>
        ) : null}
      </label>
      {cloneElement(child, {
        id: controlId,
        required: required || undefined,
        "aria-describedby": describedBy || undefined,
        "aria-invalid": message ? true : undefined,
      })}
      {message ? (
        <p id={`${id}-error`} className="text-sm font-medium text-ink-red">
          {message}
        </p>
      ) : null}
      {/* Under the control, not over it: fields side by side then line up whether or not they have one. */}
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface FormSectionProps {
  /** What this group of fields is about: "The outlet", "Terms". */
  title?: string;
  /** A sentence under the title, when the group needs explaining. */
  description?: Content;
  /** Two columns from a tablet's width up; one on a phone. */
  columns?: 1 | 2;
  children: Content;
}

/** A group of fields that belong together. Sections stack inside one <Panel>, a rule between them. */
export function FormSection({ title, description, columns = 1, children }: FormSectionProps) {
  return (
    <fieldset className="min-w-0 border-rule not-first:mt-6 not-first:border-t not-first:pt-6">
      {title ? <legend className="float-left mb-4 w-full text-lg font-bold">{title}</legend> : null}
      {description ? <p className="clear-both -mt-3 mb-4 max-w-[68ch] text-ink-2">{description}</p> : null}
      <div className={cn("clear-both grid gap-x-6 gap-y-5", columns === 2 && "sm:grid-cols-2")}>
        {children}
      </div>
    </fieldset>
  );
}

/** The row of buttons that ends a form: the action first, the way out after it. */
export function FormActions({ children, className }: { children: Content; className?: string }) {
  return <div className={cn("flex flex-wrap items-center gap-3", className)}>{children}</div>;
}
