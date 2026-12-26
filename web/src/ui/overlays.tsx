// Things that float above the page: a dialog, a menu, a picker, and the messages that confirm an
// action. Built on Radix so focus, the Escape key and screen readers behave as people expect.

import { Command } from "cmdk";
import { Check, ChevronDown, X } from "lucide-react";
import { DropdownMenu, Popover, Dialog as RadixDialog } from "radix-ui";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Toaster, toast } from "sonner";
import { Button } from "@/ui/Button";
import { type Content, cn } from "@/ui/cn";
import { problemText } from "@/ui/layout";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** A sentence under the title saying what will happen. Not shown once the decision is not `possible`. */
  description?: Content;
  /** The buttons: the action first, then the way out. */
  footer?: Content;
  /**
   * Whether the decision can still be made: the same test that shows the button that opens the
   * dialog, read from the record as it is now. A refusal reads the record again, so when someone
   * else got there first this turns false under the open dialog: the buttons give way to Close, and
   * what the API said stays to be read. An action that would only be refused again is never offered.
   * True unless said.
   */
  possible?: boolean;
  children?: Content;
}

/**
 * For a decision that needs a reason or a second look: rejecting a payment. Not for forms, which
 * are pages. It takes the focus, and Escape or the close button gives it back. What the API refuses
 * is said inside it, with `<Refusal error={...}>` or the top of a `<Form>`, and it stays open.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  footer,
  possible = true,
  children,
}: DialogProps) {
  // What had the keyboard when the dialog opened, which is where it goes back to. Noted as `open`
  // turns true (or as a dialog that is only ever mounted open is first drawn), which is before
  // anything inside the dialog exists: a button in it that takes the focus as it appears
  // (autoFocus) must not be mistaken for the one that opened it.
  const [wasOpen, setWasOpen] = useState(open);
  const [opener, setOpener] = useState<Element | null>(() => (open ? document.activeElement : null));
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpener(document.activeElement);
  }
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-carbon-deep/45" />
        <RadixDialog.Content
          // Done by hand. Radix gives the focus back to its own trigger, and a dialog here is opened
          // by a button of the page's. If that button is already gone, the focus goes to the page's
          // heading. If it goes a moment later, when the record is read again (a confirmed order has
          // no Confirm button), <Page> sees the keyboard left on nothing and takes it to the heading.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener instanceof HTMLElement && opener.isConnected && !opener.matches(":disabled")) {
              opener.focus();
            } else {
              document.querySelector<HTMLElement>("h1[tabindex='-1']")?.focus({ preventScroll: true });
            }
          }}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2",
            "max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg border border-rule bg-page p-5 shadow-float",
          )}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <RadixDialog.Title className="text-xl font-bold">{title}</RadixDialog.Title>
              {/* It says what the decision will do. With the decision gone it would only contradict
                  the refusal under it. */}
              {description && possible ? (
                <RadixDialog.Description className="mt-1 text-ink-2">{description}</RadixDialog.Description>
              ) : null}
            </div>
            {/* With nothing left to decide, the one way out is the Close button below. */}
            {possible ? (
              <RadixDialog.Close
                aria-label="Close"
                className="-mt-1 -mr-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink"
              >
                <X aria-hidden="true" className="size-5" />
              </RadixDialog.Close>
            ) : null}
          </div>
          {children}
          {possible ? (
            footer ? (
              <div className="mt-5 flex flex-wrap items-center gap-3">{footer}</div>
            ) : null
          ) : (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <RadixDialog.Close asChild>
                <Button>Close</Button>
              </RadixDialog.Close>
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export interface MenuItem {
  label: string;
  onSelect: () => void;
  /** For an item that undoes or removes. */
  danger?: boolean;
}

interface MenuProps {
  /** The button that opens the menu. */
  trigger: Content;
  /** A few quiet lines above the items: who or what the menu is about. */
  heading?: Content;
  items: MenuItem[];
  /** Which edge of the trigger the menu lines up with. */
  align?: "start" | "end";
}

/** A short list of actions behind a button. To go to a page, call `navigate` in `onSelect`. */
export function Menu({ trigger, heading, items, align = "end" }: MenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          // Never wider than the screen, and never against its edge: a long name in the heading wraps
          // instead of running off a phone, with the same small margin on both sides.
          collisionPadding={8}
          className="z-50 max-w-[min(26rem,calc(100vw-1rem))] min-w-52 rounded-lg border border-rule bg-page p-1 text-ink shadow-float"
        >
          {heading ? (
            <DropdownMenu.Label className="mb-1 border-b border-rule px-3 pt-2 pb-3 text-sm wrap-anywhere text-ink-2">
              {heading}
            </DropdownMenu.Label>
          ) : null}
          {items.map((item) => (
            <DropdownMenu.Item
              key={item.label}
              onSelect={item.onSelect}
              className={cn(
                "flex min-h-10 cursor-pointer items-center rounded-md px-3 py-2 font-medium outline-none select-none",
                "data-highlighted:bg-carbon-wash",
                item.danger && "text-ink-red data-highlighted:bg-ink-red-wash",
              )}
            >
              {item.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export interface PickerOption {
  id: string;
  label: string;
  /** A second, quieter line: a customer's code, a product's pack. */
  hint?: string;
}

interface PickerProps {
  /** The record chosen, or null. */
  value: PickerOption | null;
  onChange: (value: PickerOption | null) => void;
  /** Ask the server for records matching what was typed. Called with "" when the picker opens. */
  search: (query: string) => Promise<PickerOption[]>;
  /** Shown on the button while nothing is chosen: "Choose a customer". */
  placeholder: string;
  /** Shown in the search field: "Type a name or code". */
  searchPlaceholder?: string;
  disabled?: boolean;
  /** Set by <Field>. `required` is taken so <Field> can pass it; the API says when a choice is missing. */
  id?: string;
  required?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/**
 * Choose one record from a list too long to load whole: a customer, a product. It opens a search
 * field and asks the server as the user types.
 */
export function Picker({
  value,
  onChange,
  search,
  placeholder,
  searchPlaceholder = "Type to search",
  disabled = false,
  id,
  required: _required,
  ...aria
}: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<PickerOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // The newest search function, so a page can pass an inline one without restarting the search.
  const latest = useRef(search);
  useEffect(() => {
    latest.current = search;
  });

  useEffect(() => {
    if (!open) return;
    let current = true;
    setFailed(false);
    const timer = window.setTimeout(
      () => {
        latest
          .current(query.trim())
          .then((found) => {
            if (current) setOptions(found);
          })
          .catch(() => {
            if (current) setFailed(true);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  function choose(option: PickerOption) {
    onChange(option);
    setOpen(false);
    setQuery("");
  }

  // Typing on the closed picker starts the search with what was typed, as typing on a select
  // jumps to a match: nobody has to know to press Enter first. Keys typed before the search field
  // has taken the focus are added to the same search, not lost.
  function typeToSearch(event: KeyboardEvent<HTMLButtonElement>) {
    const typed = event.key.length === 1 && event.key !== " ";
    if (!typed || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setQuery((now) => (open ? now : "") + event.key);
    setOpen(true);
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        id={id}
        disabled={disabled}
        onKeyDown={typeToSearch}
        {...aria}
        className={cn(
          // As tall as a text field, and taller when a long name needs a second line: never cut short.
          "flex min-h-10 w-full items-center justify-between gap-2 rounded-md border border-edge bg-page px-3 py-1.5 text-left text-base",
          "transition-colors duration-150 ease-out hover:border-ink-2",
          "disabled:cursor-not-allowed disabled:bg-hover disabled:text-ink-2",
          "aria-invalid:border-ink-red aria-invalid:bg-ink-red-wash",
        )}
      >
        <span className={cn("min-w-0 leading-snug wrap-anywhere", !value && "text-ink-2")}>
          {value ? value.label : placeholder}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-ink-2" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          // The keyboard goes to the search field, put there by hand: left to itself the popover
          // would also select what is in the field, and the next key would replace the letter
          // that opened the picker.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
          className="z-50 w-(--radix-popover-trigger-width) min-w-64 rounded-lg border border-rule bg-page shadow-float"
        >
          <Command shouldFilter={false} label={placeholder}>
            <Command.Input
              ref={field}
              value={query}
              onValueChange={setQuery}
              placeholder={searchPlaceholder}
              className="h-10 w-full border-b border-rule bg-transparent px-3 text-base outline-none placeholder:text-ink-2"
            />
            <Command.List className="max-h-64 overflow-y-auto p-1">
              {failed ? (
                <p className="px-3 py-3 text-sm text-ink-red">
                  The list could not be loaded. Type again to retry.
                </p>
              ) : options === null ? (
                <Command.Loading>
                  <p className="px-3 py-3 text-sm text-ink-2">Searching</p>
                </Command.Loading>
              ) : (
                <>
                  <Command.Empty className="px-3 py-3 text-sm text-ink-2">Nothing matches.</Command.Empty>
                  {options.map((option) => (
                    <Command.Item
                      key={option.id}
                      value={option.id}
                      onSelect={() => choose(option)}
                      className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 data-[selected=true]:bg-carbon-wash"
                    >
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        <span className="block font-medium">{option.label}</span>
                        {option.hint ? <span className="block text-sm text-ink-2">{option.hint}</span> : null}
                      </span>
                      {value?.id === option.id ? (
                        <Check aria-hidden="true" className="size-4 shrink-0 text-carbon" />
                      ) : null}
                    </Command.Item>
                  ))}
                </>
              )}
            </Command.List>
          </Command>
          {value ? (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              className="flex h-10 w-full items-center border-t border-rule px-4 text-sm font-semibold text-carbon hover:bg-hover"
            >
              Clear the choice
            </button>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Short messages that confirm an action or report a failure, in the corner of the screen. */
export const notify = {
  /** Say what was done: "Payment recorded". No "successfully". */
  done(message: string): void {
    toast.success(message);
  },
  /** Say what went wrong, in the API's words when it gave any. */
  problem(error: unknown): void {
    toast.error(problemText(error));
  },
};

/** Where the messages from `notify` appear. Mounted once, by the app. */
export function Notifications() {
  return (
    <Toaster
      position="bottom-right"
      gap={8}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-88 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border border-rule bg-page px-4 py-3 font-medium text-ink shadow-float",
          icon: "mt-0.5 shrink-0",
          success: "[&_[data-icon]]:text-ink-green",
          error: "[&_[data-icon]]:text-ink-red",
        },
      }}
    />
  );
}
