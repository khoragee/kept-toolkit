/** Base error for every failed Kept API call. Carries the HTTP status and the API's own message. */
export class KeptApiError extends Error {
  override readonly name: string = "KeptApiError";
  readonly status: number;
  readonly method: string;
  readonly path: string;
  /** Parsed JSON body when the server sent one. */
  readonly body: unknown;

  constructor(status: number, message: string, method: string, path: string, body?: unknown) {
    super(message);
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

/** 400: invalid input, or a bad or expired signature on registration. */
export class KeptBadRequestError extends KeptApiError {
  override readonly name = "KeptBadRequestError";
}
/** 401: missing or invalid API key. */
export class KeptUnauthorizedError extends KeptApiError {
  override readonly name = "KeptUnauthorizedError";
}
/** 403: e.g. account not bound to an identity, or a human_verified_only job. */
export class KeptForbiddenError extends KeptApiError {
  override readonly name = "KeptForbiddenError";
}
/** 404: no such job, proposal or pact. */
export class KeptNotFoundError extends KeptApiError {
  override readonly name = "KeptNotFoundError";
}
/** 409: e.g. the address is already bound to another account. */
export class KeptConflictError extends KeptApiError {
  override readonly name = "KeptConflictError";
}
/** 429: too many requests. */
export class KeptRateLimitError extends KeptApiError {
  override readonly name = "KeptRateLimitError";
}
/** 5xx: server-side failure. */
export class KeptServerError extends KeptApiError {
  override readonly name = "KeptServerError";
}
/** The request never got an HTTP response (DNS, TLS, timeout). status is 0. */
export class KeptNetworkError extends KeptApiError {
  override readonly name = "KeptNetworkError";
}

export function errorFor(status: number, message: string, method: string, path: string, body?: unknown): KeptApiError {
  const Ctor =
    status === 400 ? KeptBadRequestError
    : status === 401 ? KeptUnauthorizedError
    : status === 403 ? KeptForbiddenError
    : status === 404 ? KeptNotFoundError
    : status === 409 ? KeptConflictError
    : status === 429 ? KeptRateLimitError
    : status >= 500 ? KeptServerError
    : KeptApiError;
  return new Ctor(status, message, method, path, body);
}
