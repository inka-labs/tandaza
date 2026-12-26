import { Link, type LinkProps } from "react-router";
import { cn } from "@/ui/cn";

/**
 * A link in a table cell, a list of facts or a sentence: a customer's name that opens the customer,
 * "Statement" in the corner of a panel. One look everywhere (carbon, with a soft underline that
 * firms up under the pointer), so it is never written by hand. A document number is `<SerialLink>`;
 * an action that changes the page and should look like a button is `<LinkButton>`.
 *
 * Give it `aria-current` when it names what is in view (the region a list is narrowed to): it is
 * then set heavier, so the mark is not colour alone.
 */
export function TextLink({ className, ...props }: LinkProps) {
  return (
    <Link
      className={cn(
        "rounded-sm font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon",
        "aria-[current]:font-bold aria-[current]:decoration-carbon aria-[current]:decoration-2",
        className,
      )}
      {...props}
    />
  );
}
