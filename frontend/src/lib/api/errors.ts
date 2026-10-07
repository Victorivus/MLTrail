/**
 * Typed errors for API calls. Every non-2xx response is an RFC 9457 problem
 * (docs/refactor/05-api.md); it is parsed into an ApiError so UI code can
 * branch on `status`, show `detail`, map `fieldErrors` onto form inputs and
 * print `requestId` for support.
 */

export const REQUEST_ID_HEADER = "X-Request-ID";

/** Field errors keyed by field name: `["body", "new_password"]` becomes `new_password`. */
export type FieldErrors = Record<string, string>;

export interface ApiErrorInit {
  status: number;
  title: string;
  type?: string | undefined;
  detail?: string | undefined;
  requestId?: string | undefined;
  fieldErrors?: FieldErrors | undefined;
  retryAfterSeconds?: number | undefined;
  /** Problem members beyond the standard ones (e.g. `model_id` on a 409). */
  extra?: Record<string, unknown> | undefined;
  cause?: unknown;
}

export class ApiError extends Error {
  /** HTTP status, or 0 when the request never got a response (offline, DNS, CORS). */
  readonly status: number;
  readonly title: string;
  readonly type: string;
  readonly detail: string | undefined;
  readonly requestId: string | undefined;
  readonly fieldErrors: FieldErrors;
  /** From the Retry-After header, in seconds (429 and 503). */
  readonly retryAfterSeconds: number | undefined;
  /** Problem members beyond the standard ones, e.g. the in-flight `model_id` of a 409. */
  readonly extra: Readonly<Record<string, unknown>>;

  constructor(init: ApiErrorInit) {
    super(init.detail ?? init.title, { cause: init.cause });
    this.name = "ApiError";
    this.status = init.status;
    this.title = init.title;
    this.type = init.type ?? "about:blank";
    this.detail = init.detail;
    this.requestId = init.requestId;
    this.fieldErrors = init.fieldErrors ?? {};
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.extra = init.extra ?? {};
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Members every problem may carry; anything else is kept in `ApiError.extra`. */
const STANDARD_MEMBERS = new Set([
  "type",
  "title",
  "status",
  "detail",
  "instance",
  "request_id",
  "errors",
]);

const LOCATION_PREFIXES = new Set(["body", "query", "path", "header", "cookie"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFieldErrors(errors: unknown): FieldErrors {
  const result: FieldErrors = {};
  if (!Array.isArray(errors)) return result;
  for (const item of errors) {
    if (!isRecord(item) || typeof item.msg !== "string" || !Array.isArray(item.loc)) continue;
    const parts = item.loc.filter(
      (part, index): part is string | number =>
        (typeof part === "string" || typeof part === "number") &&
        !(index === 0 && typeof part === "string" && LOCATION_PREFIXES.has(part)),
    );
    const key = parts.length > 0 ? parts.join(".") : "_";
    result[key] ??= item.msg;
  }
  return result;
}

/** Retry-After is either delta-seconds or an HTTP date. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  if (/^\d+$/.test(value.trim())) return Number.parseInt(value, 10);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

/** Builds an ApiError from a failed response and its (already parsed) body. */
export function apiErrorFromResponse(response: Response, body: unknown): ApiError {
  const problem = isRecord(body) ? body : {};
  const str = (key: string): string | undefined =>
    typeof problem[key] === "string" ? problem[key] : undefined;
  return new ApiError({
    status: response.status,
    title: str("title") ?? (response.statusText || `HTTP ${response.status}`),
    type: str("type"),
    detail: str("detail"),
    requestId: str("request_id") ?? response.headers.get(REQUEST_ID_HEADER) ?? undefined,
    fieldErrors: parseFieldErrors(problem.errors),
    retryAfterSeconds: parseRetryAfter(response.headers.get("Retry-After")),
    extra: Object.fromEntries(
      Object.entries(problem).filter(([key]) => !STANDARD_MEMBERS.has(key)),
    ),
  });
}

export function networkError(cause: unknown): ApiError {
  return new ApiError({ status: 0, title: "Network error", cause });
}
