import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { type ButtonHTMLAttributes, type Ref, useState } from "react";
import { Link, type LinkProps } from "react-router";
import { type Content, cn } from "@/ui/cn";

// One button shape everywhere. The variant says how much the action matters, never what colour it is.
const button = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap",
    "transition-colors duration-150 ease-out select-none",
    "disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:cursor-not-allowed aria-disabled:opacity-55",
  ],
  {
    variants: {
      variant: {
        /** The one thing this page is for. At most one per view. */
        primary: "bg-carbon text-white hover:bg-carbon-deep active:bg-carbon-deep",
        /** Any other action. */
        secondary: "border border-edge bg-page text-ink hover:bg-hover active:bg-rule",
        /** A way out, or a minor action beside a primary one. Reads as a link with a button's hit area. */
        quiet:
          "text-carbon underline decoration-carbon-soft underline-offset-4 hover:bg-carbon-wash hover:decoration-carbon",
        /** Something that undoes or refuses: reject a payment, switch a record off. */
        danger: "border border-ink-red bg-page text-ink-red hover:bg-ink-red-wash active:bg-ink-red-wash",
        /** The primary action when it sits on the carbon bar. */
        "on-carbon": "bg-page text-carbon hover:bg-carbon-wash active:bg-carbon-soft",
      },
      size: {
        md: "h-10 px-4 text-base",
        sm: "h-8 px-3 text-sm",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

type Look = VariantProps<typeof button>;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, Look {
  /** Shows a spinner and refuses further presses while the action is under way, keeping the keyboard. */
  loading?: boolean;
  icon?: Content;
  /**
   * What the action is about, for a button repeated on every row of a list: `about="Kiosk"` makes
   * "Switch off" read aloud as "Switch off Kiosk". Not shown.
   */
  about?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant,
  size,
  loading = false,
  icon,
  about,
  className,
  children,
  disabled = false,
  type = "button",
  onClick,
  onFocus,
  onBlur,
  ...props
}: ButtonProps) {
  // A focused button that turns disabled drops the keyboard on nothing, and the person loses their
  // place: a Save that greys once there is nothing left to save, a row's switch while every row waits
  // for one save. So while it has the keyboard it is only marked unavailable (aria-disabled) and
  // refuses presses; it becomes disabled for real once the keyboard moves on. The same while its
  // action is under way (`loading`).
  const [focused, setFocused] = useState(false);
  const refuses = disabled || loading;
  return (
    <button
      type={type}
      className={cn(button({ variant, size }), className)}
      disabled={disabled && !focused}
      aria-disabled={(refuses && (focused || loading)) || undefined}
      aria-busy={loading || undefined}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      onClick={(event) => {
        // Also stops Enter in a field submitting the form again, which the browser does by pressing
        // the form's submit button.
        if (refuses) return event.preventDefault();
        onClick?.(event);
      }}
      {...props}
    >
      {loading ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : icon}
      {children}
      {/* The space is inside the text, so the name is read "Switch off Kiosk" and not "Switch offKiosk". */}
      {about ? <span className="sr-only">{` ${about}`}</span> : null}
    </button>
  );
}

export interface LinkButtonProps extends LinkProps, Look {
  icon?: Content;
  /** What the link is about, for one repeated on every row: read aloud after its words. Not shown. */
  about?: string;
}

/** A link that looks like a button: for actions that are really a change of page ("Add customer"). */
export function LinkButton({ variant, size, icon, about, className, children, ...props }: LinkButtonProps) {
  return (
    <Link className={cn(button({ variant, size }), "no-underline", className)} {...props}>
      {icon}
      {children}
      {about ? <span className="sr-only">{` ${about}`}</span> : null}
    </Link>
  );
}
