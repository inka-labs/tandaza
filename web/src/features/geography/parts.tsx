// Small pieces the three panels share: a name that selects its row, and the row's actions.

import { ChevronRight } from "lucide-react";
import { Button, LinkButton, TextLink } from "@/ui";

/**
 * A name that selects its row when followed. The selected one is marked by a chevron as well as
 * `aria-current` (which the link style turns into a heavier underline), so the mark is not colour alone.
 * A long name wraps.
 */
export function NameLink({ to, selected, children }: { to: string; selected: boolean; children: string }) {
  return (
    <TextLink to={to} aria-current={selected ? "true" : undefined} className="inline-flex items-start gap-1">
      {selected ? <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0" /> : null}
      <span className="min-w-0">{children}</span>
    </TextLink>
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
      <LinkButton to={editTo} size="sm" variant="quiet" about={name}>
        Edit
      </LinkButton>
      <Button
        size="sm"
        variant="quiet"
        about={name}
        loading={busy}
        disabled={locked}
        onClick={() => onSwitch(!active)}
      >
        {active ? "Switch off" : "Switch on"}
      </Button>
    </div>
  );
}
