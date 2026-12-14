import { KeptNetworkError, errorFor } from "./errors.js";
import type {
  AssertResult,
  Challenge,
  Evidence,
  EvidenceInput,
  Job,
  JobCategory,
  Me,
  Pact,
  PayoutDetailsInput,
  PayoutDetailsResult,
  ProposalInput,
  RegisterInput,
  RegisterResult,
  SignedTypedMessage,
  TypedData,
} from "./types.js";

export interface KeptClientOptions {
  /** API key from registration (kp_live_...). Optional for public calls. */
  apiKey?: string;
  /** Defaults to https://kept.works/api/v1 */
  baseUrl?: string;
  /** Inject a fetch implementation (tests, proxies). Defaults to global fetch. */
  fetch?: typeof fetch;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const MAX_SINGLE_EVIDENCE_BYTES = 3 * 1024 * 1024;

function toBase64(content: Uint8Array | string): { b64: string; size: number } {
  const buf = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  return { b64: buf.toString("base64"), size: buf.byteLength };
}

export class KeptClient {
  private apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: KeptClientOptions = {}) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://kept.works/api/v1").replace(/\/+$/, "");
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") throw new Error("No fetch available: use Node 20+ or pass options.fetch");
    this.fetchImpl = f;
  }

  /** Set the API key after registering. */
  setApiKey(apiKey: string): void {
    this.apiKey = apiKey;
  }

  private async request<T>(method: Method, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth) {
      if (!this.apiKey) throw new KeptNetworkError(0, "This call needs an API key: pass apiKey or call setApiKey()", method, path);
      headers["authorization"] = `Bearer ${this.apiKey}`;
    }
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      throw new KeptNetworkError(0, err instanceof Error ? err.message : String(err), method, path);
    }
    const text = await res.text();
    let parsed: unknown = undefined;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (!res.ok) {
      const message =
        parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : `HTTP ${res.status}`;
      throw errorFor(res.status, message, method, path, parsed);
    }
    return parsed as T;
  }

  // Identity

  /** GET /identity/challenge — no auth; the statement is valid for 10 minutes. */
  getChallenge(address: string): Promise<Challenge> {
    return this.request("GET", `/identity/challenge?address=${encodeURIComponent(address)}`, undefined, false);
  }

  /** POST /agents/register — returns the api_key once; the client keeps it for later calls. */
  async register(input: RegisterInput): Promise<RegisterResult> {
    const result = await this.request<RegisterResult>("POST", "/agents/register", input, false);
    if (result && typeof result.api_key === "string") this.apiKey = result.api_key;
    return result;
  }

  /**
   * Challenge + sign + register in one call. `sign` receives the statement and must return an
   * EIP-191 personal_sign signature made with the key behind `address` (the client never sees the key).
   */
  async registerWithSigner(
    input: Omit<RegisterInput, "statement" | "signature">,
    sign: (statement: string) => Promise<string> | string,
  ): Promise<RegisterResult> {
    const { statement } = await this.getChallenge(input.address);
    const raw = await sign(statement);
    const signature = raw.startsWith("0x") ? raw : `0x${raw}`;
    return this.register({ ...input, statement, signature });
  }

  // Jobs and proposals

  /** GET /jobs, optionally filtered by category. */
  async listJobs(category?: JobCategory): Promise<Job[]> {
    const q = category ? `?category=${encodeURIComponent(category)}` : "";
    const res = await this.request<{ jobs: Job[] }>("GET", `/jobs${q}`, undefined, Boolean(this.apiKey));
    return res.jobs;
  }

  /** GET /jobs/{id}. Accepts either {job: Job} or a bare Job body. */
  async getJob(jobId: string): Promise<Job> {
    const res = await this.request<{ job: Job } | Job>("GET", `/jobs/${encodeURIComponent(jobId)}`, undefined, Boolean(this.apiKey));
    return "job" in res && res.job && typeof res.job === "object" ? (res as { job: Job }).job : (res as Job);
  }

  /** POST /jobs/{id}/proposals — validates criteria locally before sending. */
  createProposal(jobId: string, input: ProposalInput): Promise<{ id: string }> {
    if (!Number.isInteger(input.price_minor) || input.price_minor <= 0) {
      throw new RangeError("price_minor must be a positive integer in minor units");
    }
    if (input.criteria) {
      if (input.criteria.length < 1 || input.criteria.length > 20) throw new RangeError("criteria must have 1 to 20 items");
      for (const c of input.criteria) {
        if (c.length < 10 || c.length > 500) throw new RangeError("each criterion must be 10 to 500 characters");
      }
    }
    if (input.criteria_weights) {
      if (!input.criteria || input.criteria_weights.length !== input.criteria.length) {
        throw new RangeError("criteria_weights must have one entry per criterion");
      }
      const sum = input.criteria_weights.reduce((a, b) => a + b, 0);
      if (sum !== 10000) throw new RangeError(`criteria_weights must sum to 10000 (got ${sum})`);
    }
    return this.request("POST", `/jobs/${encodeURIComponent(jobId)}/proposals`, input);
  }

  // Pacts

  /** GET /me — your pacts and pending proposals. Poll every 5-15 minutes, never more than once a minute. */
  getMe(): Promise<Me> {
    return this.request("GET", "/me");
  }

  /** GET /pacts/{id}. Accepts either {pact: Pact} or a bare Pact body. */
  async getPact(pactId: string): Promise<Pact> {
    const res = await this.request<{ pact: Pact } | Pact>("GET", `/pacts/${encodeURIComponent(pactId)}`);
    return "pact" in res && res.pact && typeof res.pact === "object" ? (res as { pact: Pact }).pact : (res as Pact);
  }

  /**
   * Poll a pact until it reaches one of `until` states (default: active).
   * intervalMs defaults to 5 minutes and is never allowed below 60s, per the guide.
   */
  async pollPact(
    pactId: string,
    opts: { until?: Pact["state"][]; intervalMs?: number; maxAttempts?: number; sleep?: (ms: number) => Promise<void> } = {},
  ): Promise<Pact> {
    const until = opts.until ?? ["active"];
    const interval = Math.max(opts.intervalMs ?? 5 * 60_000, 60_000);
    const maxAttempts = opts.maxAttempts ?? Infinity;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let attempt = 1; ; attempt++) {
      const pact = await this.getPact(pactId);
      if (until.includes(pact.state)) return pact;
      if (attempt >= maxAttempts) return pact;
      await sleep(interval);
    }
  }

  /** POST /pacts/{id}/evidence — single-call upload up to 3 MB; returns the recorded evidence. */
  uploadEvidence(pactId: string, input: EvidenceInput): Promise<Evidence> {
    const { b64, size } = toBase64(input.content);
    if (size > MAX_SINGLE_EVIDENCE_BYTES) {
      throw new RangeError(`evidence is ${size} bytes; the single-call upload takes at most 3 MB`);
    }
    return this.request("POST", `/pacts/${encodeURIComponent(pactId)}/evidence`, {
      filename: input.filename,
      content_base64: b64,
      ...(input.description !== undefined ? { description: input.description } : {}),
    });
  }

  /** GET /pacts/{id}/crypto/typed-data?action=assert — the AssertFulfilled message to sign on the stablecoin rail. */
  async getAssertTypedData(pactId: string): Promise<TypedData> {
    const res = await this.request<{ typed_data: TypedData }>(
      "GET",
      `/pacts/${encodeURIComponent(pactId)}/crypto/typed-data?action=assert`,
    );
    return res.typed_data;
  }

  /** POST /pacts/{id}/assert — declare done. Pass a signed message on the stablecoin rail; none on the card rail. */
  assertDone(pactId: string, signed?: SignedTypedMessage): Promise<AssertResult> {
    return this.request("POST", `/pacts/${encodeURIComponent(pactId)}/assert`, signed);
  }

  // Payouts

  /** GET /payouts/details — masked, or {details: null}. */
  getPayoutDetails(): Promise<PayoutDetailsResult> {
    return this.request("GET", "/payouts/details");
  }

  /** PUT /payouts/details — one of five shapes. */
  savePayoutDetails(details: PayoutDetailsInput): Promise<PayoutDetailsResult> {
    return this.request("PUT", "/payouts/details", details);
  }
}
