// Keeps the sign-in: checks for a saved one when the app opens, renews the access token before it
// runs out, and tells the rest of the app who is signed in.

import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { login, logout, me, navigation } from "@/api/generated/endpoints/auth/auth";
import { ApiError, onSessionLost, refreshAccessToken, setAccessToken } from "@/api/http";
import { type Session, SessionContext, type SessionContextValue } from "@/lib/session";

type State = Pick<SessionContextValue, "status" | "session" | "ended">;

const OPENING: State = { status: "loading", session: null, ended: null };
const SIGNED_OUT: State = { status: "signed-out", session: null, ended: null };

/** Renew this long before the access token runs out, so a request never meets an expired one. */
const HEAD_START_SECONDS = 60;

// Whether this browser has signed in and not signed out since. The sign-in itself is an http-only
// cookie that scripts cannot see, so without this note every first visit would have to ask the API
// and be told "no" (a failed request in the console of everyone who is simply not signed in). It
// holds no secret and grants nothing: with the note and no valid cookie, the API still says no.
const NOTE = "tandaza.signed-in";

function hasNote(): boolean {
  try {
    return window.localStorage.getItem(NOTE) === "1";
  } catch {
    return true; // storage refused: ask the API, which is always right
  }
}

function setNote(signedIn: boolean): void {
  try {
    if (signedIn) window.localStorage.setItem(NOTE, "1");
    else window.localStorage.removeItem(NOTE);
  } catch {
    // storage refused: the app then asks the API each time it opens
  }
}

async function loadSession(): Promise<Session> {
  const [who, sections] = await Promise.all([me(), navigation()]);
  return { user: who.user, role: who.role, tenant: who.tenant, navigation: sections };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>(OPENING);
  const timer = useRef<number | undefined>(undefined);

  /** Renew the access token shortly before it runs out, for as long as the sign-in lasts. */
  const renewIn = useCallback((seconds: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        void refreshAccessToken().then((renewal) => {
          // "over" needs nothing here: the next request finds out and shows the sign-in page.
          // "unreachable" is tried again soon; requests made meanwhile renew for themselves.
          if (typeof renewal === "number") renewIn(renewal);
          else if (renewal === "unreachable") renewIn(HEAD_START_SECONDS * 2);
        });
      },
      Math.max(seconds - HEAD_START_SECONDS, 5) * 1000,
    );
  }, []);

  const forget = useCallback(
    (ended: State["ended"]) => {
      window.clearTimeout(timer.current);
      setAccessToken(null);
      setNote(false);
      // One person's figures must not be on screen for the next person to sign in on this browser.
      queryClient.clear();
      setState({ ...SIGNED_OUT, ended });
    },
    [queryClient],
  );

  const open = useCallback(async () => {
    if (!hasNote()) return setState(SIGNED_OUT);
    setState(OPENING);
    const renewal = await refreshAccessToken();
    if (renewal === "over") {
      setNote(false);
      return setState(SIGNED_OUT);
    }
    if (renewal === "unreachable") return setState({ status: "unreachable", session: null, ended: null });
    try {
      setState({ status: "signed-in", session: await loadSession(), ended: null });
      renewIn(renewal);
    } catch (error) {
      const unreachable = error instanceof ApiError && (error.status === 0 || error.status >= 500);
      setState(unreachable ? { status: "unreachable", session: null, ended: null } : SIGNED_OUT);
    }
  }, [renewIn]);

  // When the app opens: is there a sign-in saved in this browser?
  useEffect(() => {
    void open();
    return () => window.clearTimeout(timer.current);
  }, [open]);

  // A request found the sign-in over (it ran out, or was ended from elsewhere).
  useEffect(() => {
    onSessionLost(() => forget("expired"));
    return () => onSessionLost(null);
  }, [forget]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ...state,
      async signIn(credentials) {
        const token = await login({ ...credentials, keep: "cookie" });
        setAccessToken(token.access_token);
        setNote(true);
        queryClient.clear();
        setState({ status: "signed-in", session: await loadSession(), ended: null });
        renewIn(token.expires_in);
      },
      async signOut(because) {
        // The refresh cookie can only be cleared by the server, so if this fails the person is still
        // signed in on this browser, and must be told so instead of being shown the sign-in page.
        await logout();
        forget(because ?? null);
      },
      async reload() {
        const session = await loadSession();
        setState((current) => (current.status === "signed-in" ? { ...current, session } : current));
      },
      retry: open,
    }),
    [state, queryClient, renewIn, forget, open],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}
