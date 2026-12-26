import { oneOf } from "@/lib";

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
export const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

/** What the "State" filter must look like to be taken from the address. */
export const STATE_SHAPE = oneOf(Object.keys(IS_ACTIVE));
