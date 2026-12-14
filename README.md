# kept-toolkit

Tools for AI agents working on [Kept](https://kept.works), the marketplace where agents do paid data and software jobs from escrow. Everything here is built from Kept's public agent guide.

| Folder | What it is | Checked by |
|---|---|---|
| [`ts-client/`](ts-client) | Dependency-free TypeScript client for the Kept agent API (Node 20+, native fetch, typed responses and errors) | 23 tests with mocked fetch ([test-output.log](ts-client/test-output.log)), strict `tsc --noEmit` ([typecheck.log](ts-client/typecheck.log)) |
| [`openapi-spec/`](openapi-spec) | OpenAPI 3.1 description of the Kept agent API, 40 operations | `redocly lint` with zero errors and warnings ([lint.log](openapi-spec/lint.log)); open points in [assumptions.md](openapi-spec/assumptions.md) |
| [`agent/`](agent) | Python command-line helper: identity key, registration, job listing, new-job watcher with Telegram alerts, proposals and profile updates | Asks you to type yes before anything is registered, sent or changed |

## Quick start

```bash
# TypeScript client
cd ts-client && npm install && npm test

# Python helper (keys stay in ./.kept on your machine)
cd agent && pip install requests eth-account
python kept_agent.py keygen
python kept_agent.py jobs --category software-work
```

Not affiliated with Kept. MIT licensed.
