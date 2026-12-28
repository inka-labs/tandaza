// The lines of a delivery or a move of stock: a product, the pack it is counted in, and how many.
// Shared by Receive and Transfer, which differ only in what sits beside the quantity.

import { type ReactNode, useRef } from "react";
import { listProducts } from "@/api/generated/endpoints/catalog/catalog";
import type { ProductRead } from "@/api/generated/model";
import { Button, DecimalInput, Field, Picker, type PickerOption, Refusal, Select } from "@/ui";
import { newId } from "./words";

export interface Line {
  /** Keeps the row's own identity while the others come and go. */
  key: string;
  product: ProductRead | null;
  /** The id of the pack chosen; the product's smallest pack until the person chooses another. */
  unitId: string;
  /** Text as typed. Never a number. */
  quantity: string;
  /** For a correction: whether the quantity is added or taken out. */
  direction: "in" | "out";
  /** The id this line is recorded under when it is sent alone, so a repeat records nothing twice. */
  entryId: string;
  /** Recorded already: locked, and never sent again. */
  recorded: boolean;
  /** What went wrong without the API having answered, said on the line. */
  note: string | null;
}

export function blankLine(): Line {
  return {
    key: newId(),
    product: null,
    unitId: "",
    quantity: "",
    direction: "in",
    entryId: newId(),
    recorded: false,
    note: null,
  };
}

interface Props {
  lines: Line[];
  /** Change one line. The page decides what else a change touches (a new id, say). */
  onChange: (index: number, change: Partial<Line>) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  /** Offer the Direction select, for a correction. */
  directions?: boolean;
  /** Something to say under a line's quantity: how much is on hand there. */
  beside?: (line: Line, index: number) => ReactNode;
  /** Lock every line, while something is being sent. */
  disabled?: boolean;
}

export function ProductLines({
  lines,
  onChange,
  onAdd,
  onRemove,
  directions = false,
  beside,
  disabled = false,
}: Props) {
  // The products the picker last found, so choosing one gives its packs without another request.
  const found = useRef(new Map<string, ProductRead>());

  async function search(q: string): Promise<PickerOption[]> {
    const result = await listProducts({ q: q || undefined, is_active: true, limit: 20 });
    for (const one of result.items) found.current.set(one.id, one);
    return result.items.map((one) => ({ id: one.id, label: one.name, hint: one.sku }));
  }

  const list = useRef<HTMLDivElement>(null);
  // Puts the keyboard on a line's product picker once the lines have been drawn again: the new line's
  // after Add a product, the one that took a removed line's place after Remove.
  function focusLine(index: number) {
    window.setTimeout(() => {
      const lines = list.current?.querySelectorAll<HTMLElement>("fieldset[data-line]") ?? [];
      // The line now at that place, or the last one when the last was removed.
      (lines[index] ?? lines[lines.length - 1])?.querySelector<HTMLElement>("button")?.focus();
    });
  }

  function choose(index: number, option: PickerOption | null) {
    const product = option ? (found.current.get(option.id) ?? null) : null;
    const base = product?.units.find((unit) => unit.is_base);
    onChange(index, { product, unitId: base?.id ?? "" });
  }

  return (
    <div ref={list} className="flex flex-col">
      {lines.map((line, index) => {
        const number = index + 1;
        const locked = disabled || line.recorded;
        const label = (word: string) => (
          <>
            {word}
            <span className="sr-only"> {number}</span>
          </>
        );
        return (
          <fieldset
            key={line.key}
            data-line={line.key}
            className="min-w-0 grid gap-x-4 gap-y-3 border-rule py-4 first:pt-0 not-first:border-t sm:grid-cols-4"
          >
            <legend className="sr-only">Product {number}</legend>
            <Field
              label={label("Product")}
              name={`lines.${index}.product_id`}
              className="sm:col-span-2"
              required
            >
              <Picker
                value={line.product ? { id: line.product.id, label: line.product.name } : null}
                onChange={(option) => choose(index, option)}
                search={search}
                placeholder="Choose a product"
                searchPlaceholder="Type a name or code"
                disabled={locked}
              />
            </Field>
            <Field label={label("Pack")} name={`lines.${index}.product_unit_id`} required>
              <Select
                value={line.unitId}
                onChange={(event) => onChange(index, { unitId: event.target.value })}
                disabled={locked || !line.product}
              >
                {line.product ? null : <option value="" />}
                {line.product
                  ? line.product.units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
                      </option>
                    ))
                  : null}
              </Select>
            </Field>
            <Field
              label={label("Quantity")}
              name={`lines.${index}.quantity`}
              hint={
                <>
                  Counted in the pack chosen
                  {beside ? beside(line, index) : null}
                </>
              }
              required
            >
              <DecimalInput
                value={line.quantity}
                onChange={(event) => onChange(index, { quantity: event.target.value })}
                disabled={locked || !line.product}
              />
            </Field>
            {directions ? (
              <Field label={label("Direction")} required>
                <Select
                  value={line.direction}
                  onChange={(event) =>
                    onChange(index, { direction: event.target.value === "out" ? "out" : "in" })
                  }
                  disabled={locked || !line.product}
                >
                  <option value="in">Add to stock</option>
                  <option value="out">Take out of stock</option>
                </Select>
              </Field>
            ) : null}
            {line.recorded || line.note || (lines.length > 1 && !line.recorded) ? (
              <div className="flex flex-wrap items-center gap-3 sm:col-span-full">
                {line.recorded ? (
                  <span className="text-sm font-semibold text-ink-green">Recorded</span>
                ) : line.note ? (
                  <span className="text-sm font-medium text-ink-red">{line.note}</span>
                ) : null}
                {lines.length > 1 && !line.recorded ? (
                  <Button
                    size="sm"
                    variant="quiet"
                    className="-ml-3"
                    disabled={disabled}
                    onClick={() => {
                      onRemove(index);
                      focusLine(index);
                    }}
                    about={line.product?.name ?? `product ${number}`}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            ) : null}
            <Refusal small field={`lines.${index}`} className="sm:col-span-full" />
          </fieldset>
        );
      })}
      <div className="border-t border-rule pt-4">
        <Button
          size="sm"
          variant="quiet"
          className="-ml-3"
          onClick={() => {
            onAdd();
            focusLine(lines.length);
          }}
          disabled={disabled}
        >
          Add a product
        </Button>
      </div>
    </div>
  );
}
