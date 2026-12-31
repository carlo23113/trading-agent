# 0038. Restricted first owner enrollment

Provision a single random five-minute enrollment token locally, storing its hash. Provisioning fails if an owner exists or an enrollment token is active or consumed. No public provisioning route is allowed. Invalid setup tokens cannot consume browser challenges.

Require verified registration with authenticator user verification. Consume enrollment and insert the singleton credential in one transaction, enforcing one winner under concurrency and preserving the existing owner. Record enrollment in the immutable audit. Recovery requires a separately designed local process. Do not delete records to enable replacement.

No credentials or enrollment tokens are provisioned during migration or application startup.

The local setup command is node --import tsx scripts/owner-setup.ts, after applying migrations. It requires an interactive terminal and prints the secret only there. The owner page is http://localhost:3000/owner. Enrollment is never provisioned automatically. Cookies are HttpOnly, SameSite Strict and path-limited, with a 15-minute age. This local HTTP profile relies on localhost isolation and is unsuitable for remote deployment. Routes require the exact host and origin, same-origin Fetch Metadata, a custom header, bounded JSON and a per-process request limit. Sessions are not wired to trading approval.

Expired unused tokens can be renewed through the local setup command, only while no owner exists. Active or consumed enrollment tokens cannot be replaced. The browser reports an unavailable enrollment token without disclosing its value.
