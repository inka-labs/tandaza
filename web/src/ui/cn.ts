import { type ClassValue, clsx } from "clsx";
import type { ReactNode } from "react";
import { twMerge } from "tailwind-merge";

/** Join class names; when two utilities set the same property, the later one wins. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Something a component can show: text, an element, or nothing. It is React's own type for that,
 * less the one member (a promise, for server components) that this app never passes and that would
 * make every "is there anything to show?" check look like a mistake to the linter.
 */
export type Content = Exclude<ReactNode, Promise<unknown>>;
