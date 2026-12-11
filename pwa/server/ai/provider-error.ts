// Errors from paid providers, classified by whether the provider may have charged for the request. Messages are
// written for the owner and never include credentials or request bodies.

export type ChargeCertainty = "none" | "unknown";

export class ProviderError extends Error {
  readonly provider: string;
  readonly code: string;
  readonly status?: number;
  /** none: the provider rejected the request before doing paid work. unknown: it may have charged. */
  readonly charge: ChargeCertainty;
  readonly retryable: boolean;

  constructor(provider: string, code: string, message: string, options: { status?: number; charge: ChargeCertainty; retryable?: boolean }) {
    super(message);
    this.name = "ProviderError";
    this.provider = provider;
    this.code = code;
    this.status = options.status;
    this.charge = options.charge;
    this.retryable = options.retryable ?? false;
  }
}

/** Classifies an HTTP error response without echoing its body, which may contain request text. */
export async function httpError(provider: string, response: Response) {
  let detail = "";
  try {
    const body = await response.json() as { error?: { message?: unknown; code?: unknown; type?: unknown }; detail?: { message?: unknown; status?: unknown } };
    const candidate = body.error?.code ?? body.error?.type ?? body.detail?.status;
    if (typeof candidate === "string" && /^[\w.-]{1,64}$/u.test(candidate)) detail = ` (${candidate})`;
  } catch {
    // The body is not JSON; the status is enough.
  }
  const status = response.status;
  if (status === 401 || status === 403) {
    return new ProviderError(provider, "PROVIDER_AUTH", `${provider} rejected the credentials${detail}. Check the API key.`, { status, charge: "none" });
  }
  if (status === 429) {
    return new ProviderError(provider, "PROVIDER_RATE_LIMIT", `${provider} is rate limiting or out of quota${detail}.`, { status, charge: "none", retryable: true });
  }
  if (status >= 400 && status < 500) {
    return new ProviderError(provider, "PROVIDER_REJECTED", `${provider} rejected the request with HTTP ${status}${detail}.`, { status, charge: "none" });
  }
  return new ProviderError(provider, "PROVIDER_UNAVAILABLE", `${provider} failed with HTTP ${status}${detail}.`, { status, charge: "unknown", retryable: true });
}

/** Wraps a network failure or timeout. The request may have reached the provider, so a charge is possible. */
export function networkError(provider: string, error: unknown) {
  const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  return new ProviderError(
    provider,
    timeout ? "PROVIDER_TIMEOUT" : "PROVIDER_NETWORK",
    timeout ? `${provider} did not answer in time.` : `${provider} could not be reached.`,
    { charge: "unknown", retryable: true },
  );
}
