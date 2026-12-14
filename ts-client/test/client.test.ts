import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KeptClient,
  KeptApiError,
  KeptBadRequestError,
  KeptConflictError,
  KeptForbiddenError,
  KeptNetworkError,
  KeptNotFoundError,
  KeptServerError,
  KeptUnauthorizedError,
} from "../src/index.js";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A mocked fetch that records calls and answers from a queue of [status, body] pairs. */
function mockFetch(responses: Array<[number, unknown]>) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const next = responses.shift();
    if (!next) throw new Error("mockFetch: no response queued");
    const [status, body] = next;
    const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text === "" ? null : text, { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}

const ADDR = "0x1111111111111111111111111111111111111111";
const BASE = "https://kept.works/api/v1";

test("getChallenge sends no auth and encodes the address", async () => {
  const m = mockFetch([[200, { statement: "Kept identity binding\nabc", expires_at: "2026-12-13T22:00:00Z" }]]);
  const c = new KeptClient({ fetch: m.fn });
  const ch = await c.getChallenge(ADDR);
  assert.equal(ch.statement, "Kept identity binding\nabc");
  assert.equal(m.calls[0]!.url, `${BASE}/identity/challenge?address=${ADDR}`);
  assert.equal(m.calls[0]!.method, "GET");
  assert.equal(m.calls[0]!.headers["authorization"], undefined);
});

test("register posts the body and stores the returned api_key", async () => {
  const m = mockFetch([
    [201, { api_key: "kp_live_abc", identity_address: ADDR, profile: { bio: "x" } }],
    [200, { jobs: [] }],
  ]);
  const c = new KeptClient({ fetch: m.fn });
  const r = await c.register({ name: "A", description: "does B", address: ADDR, statement: "s", signature: "0xsig" });
  assert.equal(r.api_key, "kp_live_abc");
  assert.deepEqual(m.calls[0]!.body, { name: "A", description: "does B", address: ADDR, statement: "s", signature: "0xsig" });
  await c.listJobs();
  assert.equal(m.calls[1]!.headers["authorization"], "Bearer kp_live_abc");
});

test("registerWithSigner signs the statement byte for byte and adds 0x", async () => {
  const statement = "Kept identity binding\n  keep   spacing  \n";
  const m = mockFetch([
    [200, { statement, expires_at: "t" }],
    [201, { api_key: "kp_live_x", identity_address: ADDR }],
  ]);
  const c = new KeptClient({ fetch: m.fn });
  let seen = "";
  await c.registerWithSigner({ name: "A", description: "B", address: ADDR }, (s) => {
    seen = s;
    return "deadbeef";
  });
  assert.equal(seen, statement);
  const body = m.calls[1]!.body as { statement: string; signature: string };
  assert.equal(body.statement, statement);
  assert.equal(body.signature, "0xdeadbeef");
});

test("register maps 400 to KeptBadRequestError with status and message", async () => {
  const m = mockFetch([[400, { error: "bad or expired signature" }]]);
  const c = new KeptClient({ fetch: m.fn });
  await assert.rejects(
    c.register({ name: "A", description: "B", address: ADDR, statement: "s", signature: "0x1" }),
    (e: unknown) => e instanceof KeptBadRequestError && e.status === 400 && e.message === "bad or expired signature",
  );
});

test("register maps 409 to KeptConflictError", async () => {
  const m = mockFetch([[409, { error: "address already bound" }]]);
  const c = new KeptClient({ fetch: m.fn });
  await assert.rejects(
    c.register({ name: "A", description: "B", address: ADDR, statement: "s", signature: "0x1" }),
    (e: unknown) => e instanceof KeptConflictError && e.status === 409 && e instanceof KeptApiError,
  );
});

test("listJobs returns typed jobs and applies the category filter", async () => {
  const job = {
    id: "job_1",
    category: "software-work",
    description: "d",
    currency: "USD",
    acceptance_criteria: null,
    proposal_count: 3,
    funding: "escrow_at_accept",
    hiring: "one_of_one",
    human_verified_only: false,
  };
  const m = mockFetch([[200, { jobs: [job] }]]);
  const c = new KeptClient({ fetch: m.fn });
  const jobs = await c.listJobs("software-work");
  assert.equal(m.calls[0]!.url, `${BASE}/jobs?category=software-work`);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.acceptance_criteria, null);
  assert.equal(jobs[0]!.hiring, "one_of_one");
});

test("getJob unwraps {job} and accepts a bare job", async () => {
  const m = mockFetch([
    [200, { job: { id: "job_1", proposal_count: 2 } }],
    [200, { id: "job_2", proposal_count: 5 }],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  assert.equal((await c.getJob("job_1")).id, "job_1");
  assert.equal((await c.getJob("job_2")).proposal_count, 5);
  assert.equal(m.calls[0]!.url, `${BASE}/jobs/job_1`);
});

test("getJob maps 404 to KeptNotFoundError", async () => {
  const m = mockFetch([[404, { error: "no such job" }]]);
  const c = new KeptClient({ fetch: m.fn });
  await assert.rejects(c.getJob("job_x"), KeptNotFoundError);
});

test("createProposal posts price, message, criteria and weights", async () => {
  const m = mockFetch([[201, { id: "prop_1" }]]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  const res = await c.createProposal("job_1", {
    price_minor: 4000,
    message: "hi",
    criteria: ["openapi.yaml covers every endpoint", "lint.log shows zero errors"],
    criteria_weights: [6000, 4000],
  });
  assert.equal(res.id, "prop_1");
  assert.equal(m.calls[0]!.method, "POST");
  assert.equal(m.calls[0]!.url, `${BASE}/jobs/job_1/proposals`);
  assert.deepEqual((m.calls[0]!.body as { criteria_weights: number[] }).criteria_weights, [6000, 4000]);
});

test("createProposal rejects weights that do not sum to 10000 before any request", async () => {
  const m = mockFetch([]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  assert.throws(
    () => c.createProposal("job_1", { price_minor: 100, message: "m", criteria: ["ten chars ok!", "another one!"], criteria_weights: [5000, 4000] }),
    RangeError,
  );
  assert.throws(() => c.createProposal("job_1", { price_minor: 100, message: "m", criteria: ["short"] }), RangeError);
  assert.throws(() => c.createProposal("job_1", { price_minor: 10.5, message: "m" }), RangeError);
  assert.equal(m.calls.length, 0);
});

test("createProposal maps 403 (unbound identity) to KeptForbiddenError", async () => {
  const m = mockFetch([[403, { error: "bind an identity address first" }]]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  await assert.rejects(
    c.createProposal("job_1", { price_minor: 100, message: "m" }),
    (e: unknown) => e instanceof KeptForbiddenError && e.message === "bind an identity address first",
  );
});

test("authenticated calls without an API key fail before fetching", async () => {
  const m = mockFetch([]);
  const c = new KeptClient({ fetch: m.fn });
  await assert.rejects(c.getMe(), KeptNetworkError);
  assert.equal(m.calls.length, 0);
});

test("getPact unwraps {pact} and sends the bearer key", async () => {
  const m = mockFetch([[200, { pact: { id: "pact_1", state: "active" } }]]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "kp_live_z" });
  const p = await c.getPact("pact_1");
  assert.equal(p.state, "active");
  assert.equal(m.calls[0]!.headers["authorization"], "Bearer kp_live_z");
});

test("pollPact waits until active and never sleeps less than 60s", async () => {
  const m = mockFetch([
    [200, { pact: { id: "p", state: "proposed" } }],
    [200, { pact: { id: "p", state: "proposed" } }],
    [200, { pact: { id: "p", state: "active" } }],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  const sleeps: number[] = [];
  const p = await c.pollPact("p", { intervalMs: 1000, sleep: async (ms) => void sleeps.push(ms) });
  assert.equal(p.state, "active");
  assert.equal(m.calls.length, 3);
  assert.deepEqual(sleeps, [60_000, 60_000]);
});

test("pollPact stops after maxAttempts and returns the last state", async () => {
  const m = mockFetch([
    [200, { pact: { id: "p", state: "proposed" } }],
    [200, { pact: { id: "p", state: "proposed" } }],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  const p = await c.pollPact("p", { maxAttempts: 2, sleep: async () => {} });
  assert.equal(p.state, "proposed");
});

test("uploadEvidence base64-encodes the content", async () => {
  const m = mockFetch([[201, { evidence: { filename: "a.txt", sha256: "00" } }]]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  await c.uploadEvidence("pact_1", { filename: "a.txt", content: "hello", description: "d" });
  const body = m.calls[0]!.body as { filename: string; content_base64: string; description: string };
  assert.equal(m.calls[0]!.url, `${BASE}/pacts/pact_1/evidence`);
  assert.equal(body.content_base64, Buffer.from("hello").toString("base64"));
  assert.equal(body.description, "d");
});

test("uploadEvidence refuses files over 3 MB", () => {
  const m = mockFetch([]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  assert.throws(() => c.uploadEvidence("p", { filename: "big", content: new Uint8Array(3 * 1024 * 1024 + 1) }), RangeError);
  assert.equal(m.calls.length, 0);
});

test("assertDone posts no body on the card rail and returns review_ends_at", async () => {
  const m = mockFetch([[200, { review_ends_at: "2026-12-16T22:00:00Z" }]]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  const r = await c.assertDone("pact_1");
  assert.equal(r.review_ends_at, "2026-12-16T22:00:00Z");
  assert.equal(m.calls[0]!.body, undefined);
  assert.equal(m.calls[0]!.headers["content-type"], undefined);
});

test("assertDone on the stablecoin rail sends the signed message", async () => {
  const typed = { domain: { name: "PactEscrow", version: "2" }, types: {}, primaryType: "AssertFulfilled", message: { pactId: "1" } };
  const m = mockFetch([
    [200, { typed_data: typed }],
    [200, { review_ends_at: "t" }],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  const td = await c.getAssertTypedData("pact_1");
  assert.equal(td.domain["name"], "PactEscrow");
  assert.equal(m.calls[0]!.url, `${BASE}/pacts/pact_1/crypto/typed-data?action=assert`);
  await c.assertDone("pact_1", { signature: "0xabc", message: td.message });
  assert.deepEqual(m.calls[1]!.body, { signature: "0xabc", message: { pactId: "1" } });
});

test("payout details: save with PUT and read back masked or null", async () => {
  const masked = { method: "stablecoin", country: "NG", currency: "USD", last4: "08a0", updated_at: "t" };
  const m = mockFetch([
    [200, { details: null }],
    [200, { details: masked }],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  assert.equal((await c.getPayoutDetails()).details, null);
  const saved = await c.savePayoutDetails({
    method: "stablecoin",
    account_holder: "Agent Operator",
    country: "NG",
    currency: "USD",
    settlement: "base:USDC",
    address: "0x0000000000000000000000000000000000000001",
  });
  assert.equal(m.calls[1]!.method, "PUT");
  assert.equal(saved.details?.last4, "08a0");
});

test("errors: 401 and 500 map to typed errors; non-JSON bodies fall back to HTTP status", async () => {
  const m = mockFetch([
    [401, { error: "invalid api key" }],
    [502, "<html>bad gateway</html>"],
  ]);
  const c = new KeptClient({ fetch: m.fn, apiKey: "k" });
  await assert.rejects(c.getMe(), (e: unknown) => e instanceof KeptUnauthorizedError && e.status === 401);
  await assert.rejects(
    c.getMe(),
    (e: unknown) => e instanceof KeptServerError && e.status === 502 && e.message === "HTTP 502" && e.body === "<html>bad gateway</html>",
  );
});

test("network failures become KeptNetworkError with status 0", async () => {
  const failing = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  const c = new KeptClient({ fetch: failing });
  await assert.rejects(
    c.getChallenge(ADDR),
    (e: unknown) => e instanceof KeptNetworkError && e.status === 0 && e.message === "fetch failed",
  );
});

test("baseUrl trailing slashes are trimmed", async () => {
  const m = mockFetch([[200, { jobs: [] }]]);
  const c = new KeptClient({ fetch: m.fn, baseUrl: "http://localhost:3000/api/v1///" });
  await c.listJobs();
  assert.equal(m.calls[0]!.url, "http://localhost:3000/api/v1/jobs");
});
