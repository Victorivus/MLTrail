import { describe, expect, it } from "vitest";

import { apiErrorFromResponse, networkError, parseRetryAfter } from "./errors";

function response(status: number, headers: Record<string, string> = {}) {
  return new Response(null, { status, headers });
}

describe("apiErrorFromResponse", () => {
  it("parses an RFC 9457 problem", () => {
    const error = apiErrorFromResponse(response(422), {
      type: "about:blank",
      title: "The request is invalid.",
      status: 422,
      detail: "Fix the highlighted fields.",
      request_id: "abc123",
      errors: [
        { loc: ["body", "new_password"], msg: "Too short" },
        { loc: ["body", "new_password"], msg: "Second message is ignored" },
        { loc: ["body", "items", 0, "name"], msg: "Required" },
        { loc: ["query", "limit"], msg: "Too large" },
      ],
    });
    expect(error.status).toBe(422);
    expect(error.title).toBe("The request is invalid.");
    expect(error.detail).toBe("Fix the highlighted fields.");
    expect(error.requestId).toBe("abc123");
    expect(error.fieldErrors).toEqual({
      new_password: "Too short",
      "items.0.name": "Required",
      limit: "Too large",
    });
  });

  it("keeps non-standard problem members in extra", () => {
    const error = apiErrorFromResponse(response(409), {
      type: "https://mltrail.app/problems/training-in-flight",
      title: "A training is already queued or running.",
      status: 409,
      model_id: "6f1c2a52-8d0b-4c1e-9a43-2f7d1e0b9c41",
    });
    expect(error.type).toBe("https://mltrail.app/problems/training-in-flight");
    expect(error.extra).toEqual({ model_id: "6f1c2a52-8d0b-4c1e-9a43-2f7d1e0b9c41" });
    expect(apiErrorFromResponse(response(500), "not json").extra).toEqual({});
  });

  it("falls back to the X-Request-ID header and the status text", () => {
    const error = apiErrorFromResponse(
      new Response(null, {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "X-Request-ID": "r-1" },
      }),
      "<html>proxy error</html>",
    );
    expect(error.title).toBe("Bad Gateway");
    expect(error.requestId).toBe("r-1");
    expect(error.fieldErrors).toEqual({});
  });

  it("reads Retry-After", () => {
    const error = apiErrorFromResponse(response(429, { "Retry-After": "120" }), {
      title: "Too many",
      status: 429,
    });
    expect(error.retryAfterSeconds).toBe(120);
  });
});

describe("parseRetryAfter", () => {
  it("accepts seconds and HTTP dates", () => {
    const now = Date.parse("2026-10-07T12:00:00Z");
    expect(parseRetryAfter("30", now)).toBe(30);
    expect(parseRetryAfter("Wed, 07 Oct 2026 12:01:30 GMT", now)).toBe(90);
    expect(parseRetryAfter("Wed, 07 Oct 2026 11:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
  });
});

describe("networkError", () => {
  it("has status 0", () => {
    const error = networkError(new TypeError("Failed to fetch"));
    expect(error.isNetworkError).toBe(true);
    expect(error.cause).toBeInstanceOf(TypeError);
  });
});
