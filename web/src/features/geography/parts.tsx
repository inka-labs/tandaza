// Small pieces the three panels share: a name that selects its row, and the row's actions.

import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { Button, LinkButton } from "@/ui";

/**
 * A name that selects its row when followed. The selected one is marked by a chevron and a heavier
 * underline as well as `aria-current`, so the mark is not colour alone. A long name wraps.
 */
export function NameLink({ to, selected, children }: { to: string; selected: boolean; children: string }) {
  return (
    <Link
      to={to}
      aria-current={selected ? "true" : undefined}
      className={
        selected
          ? "inline-flex items-start gap-1 font-bold text-carbon underline decoration-2 decoration-carbon underline-offset-4"
          : "inline-flex items-start gap-1 font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
      }
    >
      {selected ? <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0" /> : null}
      <span className="min-w-0 break-words whitespace-normal">{children}</span>
    </Link>
  );
}

interface RowActionsProps {
  name: string;
  /** Where "Edit" goes. */
  editTo: string;
  active: boolean;
  /** True while this row's change is being saved. */
  busy: boolean;
  /** True while any row's change is being saved: one save at a time. */
  locked: boolean;
  onSwitch: (active: boolean) => void;
}

/** Edit, and switch off or on. Only drawn for a role that may manage geography. */
export function RowActions({ name, editTo, active, busy, locked, onSwitch }: RowActionsProps) {
  return (
    <div className="flex items-center justify-end gap-1">
      <LinkButton to={editTo} size="sm" variant="quiet">
        Edit <span className="sr-only">{name}</span>
      </LinkButton>
      <Button size="sm" variant="quiet" loading={busy} disabled={locked} onClick={() => onSwitch(!active)}>
        {active ? "Switch off" : "Switch on"} <span className="sr-only">{name}</span>
      </Button>
    </div>
  );
}
