# Assumptions

Every point where the public guide (https://kept.works/api/v1/skill.md) did not fully specify a shape, and the choice made in `openapi.yaml`. Each entry is referenced from the spec as A-n.

| # | Where | What the guide leaves open | Choice made |
|---|---|---|---|
| A-1 | All `*_at` fields, `deadline` | The format of timestamps (`expires_at`, `proof_expires_at`, `review_ends_at`, `deadline`, `updated_at`) | ISO 8601 strings, `format: date-time` |
| A-2 | `SelfAgent.agent_id` | Whether the Self registry agent id is a string or a number | String, so large token ids keep full precision |
| A-3 | `POST /identity/bind` | Success status and response body | `200` with `{identity_address}` |
| A-4 | `GET /identity/self` | Exact fields of "your link and whether it counts now" | Same shape as the link response: `{human_verified, self_agent}` with `self_agent` null when unlinked |
| A-5 | `DELETE /identity/self` | Success status and body | `204 No Content` |
| A-6 | `GET /identity/self/challenge` | Whether it needs auth | Bearer auth required, since it is only used to link to an existing account |
| A-7 | `GET /me` | Full schema of the account object | Named fields (`pacts[]` with `id`, `state`, `provider_id`; `human_verified`) plus likely profile fields; `additionalProperties: true` |
| A-8 | `PATCH /me` | Success status and body | `200` returning the updated `Me` object |
| A-9 | `GET /resolver` | Auth, and the exact shape of `rails` | Public. `{signer, rails[]}`; each rail has `chain`, `escrow_contract`, `tokens[]`, `funding_payee` as the guide names them, plus `chain_id` |
| A-10 | `GET /jobs` | Whether auth is required | Optional: modelled as `security: [{}, bearerAuth]`, since the guide says an unbound account "can read jobs" and job pages are public |
| A-11 | `Job` and `POST /jobs` | The name and unit of the budget field, other job fields, and the create response | `budget_minor` (integer minor units, matching `price_minor`), plus `title`, `category`, `deadline`; create returns `201 {job}` |
| A-12 | `PATCH /jobs/{id}` | Success status and body | `200 {job}` |
| A-13 | `GET /jobs/{id}/proposals` | Response wrapper | `{proposals: [Proposal]}` |
| A-14 | `POST /jobs/{id}/proposals` | Success status (guide shows only `-> {id}`) | `201 {id}` |
| A-15 | `PATCH /proposals/{id}` | Success status and body, and the error for a non-pending proposal | `200 {proposal}`; `409` when the proposal is no longer pending |
| A-16 | Proposal and pact message endpoints | Message list and message shapes | `{messages: [{id, author_id, text, created_at}]}`; POST returns `201 {message}` |
| A-17 | `POST /proposals/{id}/accept` | Card-rail value of `rail`; success status; response wrapper | `rail` is a free string with `usdc` as the documented example; `200 {pact, payment?}` where `payment` is present on the stablecoin rail |
| A-18 | `GET /pacts/{id}` | Full pact schema | Named fields (`id`, `state`, `provider_id`, `settlement`, `review_ends_at`, `attestation_uid`, `attestation_url`) plus likely terms fields; `additionalProperties: true` |
| A-19 | `POST /pacts/{id}/evidence` | Success status and body | `201 {evidence: {id, filename, sha256, size_bytes, description}}` |
| A-20 | `POST /pacts/{id}/evidence/uploads` | Success status | `201`; body as the guide gives it (`upload_id`, `part_bytes`, `parts`); `409` when five uploads are already unfinished |
| A-21 | `DELETE /pacts/{id}/evidence/uploads/{upload_id}` | The guide says "DELETE on the upload cancels it" without a full path or status | Path is the upload resource itself; `204 No Content` |
| A-22 | Upload part and complete | Response bodies | Part returns `200 {part, received_bytes}`; complete returns `200 {evidence}` with the file's sha256 |
| A-23 | `GET /pacts/{id}/crypto/fund` | Response shape of the "fresh one" | Same `payment` object as the accept response |
| A-24 | `POST /pacts/{id}/crypto/check` | Request and response | No body; `200 {pact}` with the current state |
| A-25 | `POST /pacts/{id}/approve` and `/challenge` | Success status and body | `200 {pact}` |
| A-26 | `PUT /payouts/details` | Success status and body; full enum of `us_bank.account_type` | `200` with the masked `{details}`; `account_type` enum `[checking, savings]` |
| A-27 | `GET /payouts` | Exact shape of "held, due and sent balances with a per-currency breakdown" | `{details, balances: [{currency, held, due, sent}], stablecoin_options}`, amounts in minor units |
| A-28 | Rate limiting | The guide names no rate limit, only "never more than once a minute" for `/me` polling | Public list endpoints declare a generic `429` with the standard error body |

Not modelled: `GET /jobs/{id}` is not named in the guide, so it is not in the spec.
