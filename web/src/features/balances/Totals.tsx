// The figures the API adds up over the whole filtered list, across every page. The page adds nothing.

import type { ReactNode } from "react";

export interface Total {
  label: string;
  value: ReactNode;
}

/** A row of labelled totals along the top of a list's panel. */
export function Totals({ items }: { items: Total[] }) {
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-2 border-b border-rule px-4 py-3">
      {items.map((item) => (
        <div key={item.label}>
          <dt className="text-sm text-ink-2">{item.label}</dt>
          <dd className="text-lg font-semibold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
