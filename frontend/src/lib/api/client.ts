import createClient, { type Client, type Middleware } from "openapi-fetch";

import { apiErrorFromResponse, networkError } from "./errors";
import type { paths } from "./schema";

export type ApiClient = Client<paths>;

export const CSRF_HEADER = "X-CSRF-Token";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * A 401 from these endpoints is an answer, not an expired session:
 * /me probes whether we are logged in, login reports bad credentials, and
 * logout handles its own redirect.
 */
const UNAUTHORIZED_IS_EXPECTED = new Set(["/api/auth/me", "/api/auth/login", "/api/auth/logout"]);

export interface ApiClientOptions {
  /** The CSRF token for the current session (from GET /api/auth/me), if any. */
  getCsrfToken: () => string | undefined;
  /** Called when the session is gone (any unexpected 401). */
  onUnauthorized: () => void;
  /** Defaults to the page origin; same-origin is the only deployment we support. */
  baseUrl?: string;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl ?? globalThis.location.origin,
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    // Resolve fetch lazily so test interceptors installed after creation still apply.
    fetch: (request) => globalThis.fetch(request),
  });

  const session: Middleware = {
    onRequest({ request }) {
      if (UNSAFE_METHODS.has(request.method)) {
        const token = options.getCsrfToken();
        if (token) request.headers.set(CSRF_HEADER, token);
      }
      return request;
    },
    onResponse({ response, schemaPath }) {
      if (response.status === 401 && !UNAUTHORIZED_IS_EXPECTED.has(schemaPath)) {
        options.onUnauthorized();
      }
      return response;
    },
  };
  client.use(session);
  return client;
}

interface ClientResult<D> {
  data?: D;
  error?: unknown;
  response: Response;
}

/**
 * Awaits an openapi-fetch call and returns its data, or throws an ApiError
 * (parsed from the problem body) for any non-2xx status or network failure.
 */
export async function unwrap<D>(call: Promise<ClientResult<D>>): Promise<D> {
  let result: ClientResult<D>;
  try {
    result = await call;
  } catch (error) {
    // Let TanStack Query see cancellations as cancellations.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw networkError(error);
  }
  if (!result.response.ok) throw apiErrorFromResponse(result.response, result.error);
  return result.data as D;
}
