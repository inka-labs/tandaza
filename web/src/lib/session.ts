// Who is signed in, what their role allows, and their company's settings. The provider is in
// src/app/SessionProvider.tsx; everything else reads the session through the hooks here.

import { createContext, useContext } from "react";
import type { Me, NavSection } from "@/api/generated/model";

export interface Session {
  user: Me["user"];
  role: Me["role"];
  tenant: Me["tenant"];
  navigation: NavSection[];
}

export interface SessionContextValue {
  /**
   * "loading" while the browser's saved sign-in is being checked; "unreachable" when the server
   * could not be asked, which is not the same as being signed out.
   */
  status: "loading" | "unreachable" | "signed-out" | "signed-in";
  session: Session | null;
  /**
   * Why the sign-in page is showing, when there is something to say about it: "expired" when the
   * sign-in ended under the person (it ran out, or was ended from elsewhere), "password-changed" when
   * they have just changed their password, which ends every sign-in of theirs. Null otherwise.
   */
  ended: "expired" | "password-changed" | null;
  signIn: (credentials: { tenant: string; email: string; password: string }) => Promise<void>;
  /**
   * Ends the sign-in on the server. Rejects, and leaves the person signed in, if the server cannot be
   * reached. Pass "password-changed" after a change of password, so the sign-in page can say so.
   */
  signOut: (because?: "password-changed") => Promise<void>;
  /** Fetch the person, their role and the menu again: after they change their own details or role. */
  reload: () => Promise<void>;
  /** Check for a saved sign-in again, after the server could not be reached. */
  retry: () => Promise<void>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSessionContext(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSessionContext must be used inside <SessionProvider>");
  return value;
}

/** The signed-in session. Only call it on pages inside the shell, where someone is always signed in. */
export function useSession(): Session {
  const { session } = useSessionContext();
  if (!session) throw new Error("useSession was called with nobody signed in");
  return session;
}

/**
 * Whether the signed-in role holds a permission, e.g. `can("orders.create")`. Use it to leave out
 * an action the API would refuse. It is a courtesy to the user, not the security: the API decides.
 */
export function useCan(): (permission: string) => boolean {
  const context = useContext(SessionContext);
  const held = context?.session?.role.permissions as readonly string[] | undefined;
  return (permission) => held?.includes(permission) ?? false;
}

export interface Company {
  name: string;
  /** IANA zone: days and clock times are shown as they are there. */
  timezone: string;
  /** ISO 4217 code, e.g. KES. */
  currency: string;
  /** How the currency is written in a heading: "KSh" for KES, else the code. */
  currencyLabel: string;
}

const CURRENCY_LABELS: Record<string, string> = { KES: "KSh", UGX: "USh", TZS: "TSh" };

/**
 * How a currency is written in a heading: "KSh" for KES, the code itself for one with no short form.
 * For a currency that is not the company's own (a price list kept in another); the company's is
 * `useCompany().currencyLabel`.
 */
export function currencyLabel(code: string): string {
  return CURRENCY_LABELS[code] ?? code;
}

export function useCompany(): Company {
  const tenant = useContext(SessionContext)?.session?.tenant;
  const currency = tenant?.currency ?? "KES";
  return {
    name: tenant?.name ?? "",
    timezone: tenant?.timezone ?? "Africa/Nairobi",
    currency,
    currencyLabel: currencyLabel(currency),
  };
}
