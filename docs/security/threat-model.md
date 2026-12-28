# Local security boundary

Treat the local OS user and Docker daemon as trusted. Keep all ports on loopback. The randomly initialized database owner is for migrations and local fixtures only. Redis is unauthenticated. Other local processes may read it or impersonate health probes. Do not deploy this profile on shared hosts. Never publish .env, generated caches or logs. Rotate the database role password and both local environment fields together while services are stopped.

Only process probes are public. Nest rejects every undecorated route and rate limits requests. No sessions, account data, HTML injection, model tools, queue consumers or writes to a terminal exist. Unknown service state cannot arm entries. Fixture examples are untrusted data and confer no authorization. Zod performs semantic checks beyond the generated structural schemas. Lockfiles constrain dependency drift but cannot prevent compromised releases. Review scan findings before upgrades.

Before protected routes, implement verified sessions, account-scoped RBAC, MFA, secure cookies, CSRF and audit. Before distributed operation, isolate identities and networks, use mTLS, least privilege database roles, request limits and secret rotation. Treat news and model text as hostile. Require snapshot validation, freshness, immutable evidence, transaction locks, idempotency, signed expiring commands, account checks and reconciliation before any demo execution. Halt on uncertain state, feed loss or terminal failure. See README sections 7–10 and 17 for release gates.

## Dependency review

The initial production audit returned 24 high, 18 moderate and 3 low advisories in the Nuxt 3 tree. Affected dependencies include Nitro, Vite builder, schema, tar, minimatch, css-what, parse5 and domutils. Fixes listed require major changes or are unavailable. Do not force incompatible transitive overrides. Review Nuxt 3 support and retest a patched stack before deployment. Run pnpm audit --prod for detailed findings. CI currently blocks critical advisories.

## Phase 1 additions

The dashboard may present synthetic bars to any local viewer. Nest restricts market reads to the temporary fixture reader and the hard-coded PAPER scope. The server launcher generates a fresh credential per run. Never pass that credential to a client or reuse it for Windows. The optional bridge requires loopback, mTLS, separate bearer authentication, exact account and server checks and demo trade mode before and after each serialized read. Compromised local administrators, a terminal switch during a read and untrusted broker clocks remain risks. No bridge data enters the PAPER ledger.

## Phase 2 additions

The development launcher issues a separate temporary worker token for POST /internal/v1/analyze. The endpoint accepts a bounded simulated snapshot projection without account identity, credentials, policy changes or execution capabilities. Python checks frozen bar timing and validates the request shape. The worker checks the response against the original snapshot, version, evidence, tick alignment and expiration. The API reads the linked historical report after integrity validation. The database rejects row edits and any candidate status other than RESEARCH_ONLY.

Loopback bearer authorization assumes trusted local processes. A compromised analysis process can still misstate measurements. Content hashes detect accidental changes and bind versions but do not authenticate a malicious author. Keep the worker and analysis isolated before deployment. Live, demo execution and model tools remain unavailable.

## Phase 3 additions

Calendar access uses the server-only fixture reader. Limit input sizes and query windows. Recompute policy from linked version payloads and health before returning evidence. Never interpret a filtered list or unverified health as permission to enter. Render source labels as text. Provider hashes protect replay consistency, without proving source authenticity. Before adding a remote source, verify licensing, service authentication, polling limits, source timestamps and independent coverage. The simulated calendar cannot detect unexpected real news.

## Decision service

A compromised model can fabricate IDs, request forbidden operations or consume budget. Only the authenticated worker supplies a bounded frozen context. Exclude raw headlines and account identifiers. Constrain numeric facts and summaries, authorize exact tool arguments, disable parallel calls and validate candidate binding, evidence and tool hashes again in the worker. Journal hashes and fixed summaries only. Errors fail closed to WAIT. The local worker token is a trust boundary. Context digests identify content and provide no authentication. A stolen token could incur costs with paid configuration. Keep mock defaults and isolate the analysis process and provider credential. See the [decision runbook](../runbooks/decisions.md).

## Simulated execution boundary

The browser can read a scoped ledger. Only a local process with database access can request pause or halt. The model has no risk, outbox or control tools. The seeded account has no start operation. Test-only leases require a disposable schema and expire against simulated time. The database owner can bypass application safeguards. Keep credentials isolated and require separate least-privilege roles, operator authentication, independent audit export and broker-side verification before extending this boundary. See [risk procedures](../runbooks/risk.md).

## Offline replay

Treat the local Git checkout, fixture generator and locked Python environment as trusted inputs. The mock batch receives an isolated environment and no provider credentials. Replay accepts no web uploads or job submissions. Report readers require the fixture token. Run digests and immutable database triggers help detect accidental drift. A privileged database or filesystem owner can still replace evidence. Never load a private broker export or identify a real account in these fixture reports.

## Demo bridge staging

The separate Windows offline package includes no configured connection. Treat settings, the terminal, SQLite journal and any operator or signing material as sensitive. The reader never mounts the executor. HMAC and replay checks do not establish client certificate identity or independent risk approval. Do not host the executor without mTLS enforcement, a dedicated operator-authorized DEMO risk ledger, identity isolation and independent reconciliation. A terminal can switch accounts between calls, so require a dedicated restricted Windows user and no other account sessions. SQLite cannot make broker submission atomic. Recovery preserves ambiguity and blocks further entries. See [Windows offline checks](../runbooks/demo-bridge.md).

## Local Mac demo chart

The indicator reads terminal identity locally to stop on a demo account switch. Its fixed local export contains quotes, time metadata, symbol and candles only. The API rejects unknown fields, invalid prices, unexpected symbols, stale timestamps, oversized files and final-path symlinks. The same-user file is not authenticated broker evidence. Anyone with local write access could fabricate a display. Never use it to approve an order. A loopback-only same-origin dashboard relay serves this price-only data and keeps the internal bearer server-side. No broker credentials, account balances or tickets flow to the browser.

A local writer can also influence demo technical indicators. The worker submits only closed bars to authenticated local analysis. A separate append-only table isolates the observations from paper and broker workflows. The mock review has no tools or external provider and can only return WAIT. Evidence hashes bind the results to the displayed history without authenticating the original file.

The local Auto AI review control assumes a trusted single-user Mac. The relay checks browser origin and uses a separate ephemeral control token. Local processes can forge browser headers. Do not expose the development stack to other users or through a proxy. The private analysis dotenv is unencrypted on disk. Same-user processes can read it. The dashboard never receives the saved provider key. Historical page requests use fixed filenames and bounded fields. The terminal accepts no order, symbol, external URL or arbitrary path through these files.
