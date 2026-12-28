// The one function every generated request goes through (orval's custom fetch, see orval.config.ts).
//
// It sends same-origin requests with the access token, returns the parsed body, and throws ApiError
// for anything that is not a success. The access token lives only in memory here. When the API says
// it has expired, the refresh token (an http-only cookie this code cannot read) is exchanged for a
// new one and the request is sent once more.

/** One input the API found fault with: a dotted path into the request body, or a parameter's name. */
export interface FieldProblem {
  field: string;
  message: string;
  type: string;
}

/** Every error the API returns has this shape: {code, detail, fields}. */
export class ApiError extends Error {
  readonly status: number;
  /** A stable name for the error, for code to branch on. */
  readonly code: string;
  /** One sentence that can be shown to a person. */
  readonly detail: string;
  /** Which inputs were wrong, so a form can put each message beside its field. */
  readonly fields: FieldProblem[];
  readonly body: unknown;

  constructor(status: number, code: string, detail: string, fields: FieldProblem[], body: unknown) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.fields = fields;
    this.body = body;
  }

  /**
   * The API understood the request and said no (a 4xx). The same request gets the same answer, so
   * nothing offers to try it again; what it was about may well have changed, so it is worth reading
   * again. Not so when the server fell over or could not be reached (5xx, or status 0), nor for the
   * three 4xx answers that are about the moment and not the request: it took too long (408), it
   * came too early (425), or there were too many (429). Those are worth asking again.
   */
  get refused(): boolean {
    return this.status >= 400 && this.status < 500 && !NOT_NOW.includes(this.status);
  }
}

/** Answers that say "not now" and not "no": a timeout, too early, too many requests. */
const NOT_NOW = [408, 425, 429];

/** Orval names the error type of every hook through this; all of ours are ApiError. */
export type ErrorType<_Detail = unknown> = ApiError;
export type BodyType<Body> = Body;

const AUTH = "/api/v1/auth";
// These answer 401 for their own reasons (a wrong password, a sign-in that has ended), so a 401 from
// them is never met with a renewal. Every other route, /auth/me included, is.
const SIGN_IN_ROUTES = [`${AUTH}/login`, `${AUTH}/refresh`, `${AUTH}/logout`];
const UNREACHABLE = "The server could not be reached. Check your connection and try again.";

/**
 * How renewing the sign-in went: the seconds the new access token lasts, "over" when the sign-in has
 * ended and the person must sign in again, or "unreachable" when the server could not be asked.
 */
export type Renewal = number | "over" | "unreachable";

let accessToken: string | null = null;
let sessionLost: (() => void) | null = null;
let refreshing: Promise<Renewal> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called when the sign-in cannot be renewed, so the app can show the sign-in page. */
export function onSessionLost(handler: (() => void) | null): void {
  sessionLost = handler;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isFieldProblem(value: unknown): value is FieldProblem {
  const item = value as Partial<FieldProblem> | null;
  return typeof item?.field === "string" && typeof item.message === "string";
}

function toApiError(response: Response, body: unknown): ApiError {
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const { code, detail, fields } = record;
  if (typeof code === "string" && typeof detail === "string") {
    const problems = Array.isArray(fields) ? fields.filter(isFieldProblem) : [];
    return new ApiError(response.status, code, detail, problems, body);
  }
  // Not from our API: a proxy's error page, or the server is down.
  const detailText =
    response.status >= 500 ? UNREACHABLE : response.statusText || `The request failed (${response.status}).`;
  return new ApiError(response.status, "error", detailText, [], body);
}

/**
 * Exchange the refresh cookie for a new access token. However many requests ask at once, one
 * exchange is made: a refresh token works once, so two would end the sign-in.
 */
export function refreshAccessToken(): Promise<Renewal> {
  refreshing ??= (async (): Promise<Renewal> => {
    try {
      const response = await fetch(`${AUTH}/refresh`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: "{}",
      });
      if (response.status === 401) {
        accessToken = null;
        return "over";
      }
      // Anything else that is not a success is the server or a proxy in trouble, not a sign-out.
      if (!response.ok) return "unreachable";
      const token = (await response.json()) as { access_token: string; expires_in: number };
      accessToken = token.access_token;
      return token.expires_in;
    } catch {
      return "unreachable";
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

function send(url: string, options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  return fetch(url, { ...options, headers });
}

export async function http<T>(url: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await send(url, options);
    // An expired access token: renew it and ask once more.
    if (response.status === 401 && !SIGN_IN_ROUTES.some((route) => url.startsWith(route))) {
      const renewal = await refreshAccessToken();
      if (renewal === "unreachable") throw new TypeError(UNREACHABLE);
      if (renewal !== "over") response = await send(url, options);
      if (response.status === 401) sessionLost?.();
    }
  } catch {
    throw new ApiError(0, "offline", UNREACHABLE, [], null);
  }
  const body = response.status === 204 ? undefined : await readBody(response);
  if (!response.ok) throw toApiError(response, body);
  return body as T;
}

export default http;
