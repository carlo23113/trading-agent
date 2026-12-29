# 0037. Owner session persistence

Credential verification and counter advancement occur under a PostgreSQL row lock. Consume the browser-bound challenge before verification, outside the credential transaction. Only successful user-verified assertions can issue a session. Store only the token hash. Session checks enforce credential revocation and a 15-minute expiry, with an optional 60-second recent-authentication requirement.

Logout is idempotent. Credential revocation invalidates every session through the credential join. Audit login, logout and revocation without storing raw tokens. Use a dedicated auto-commit connection for these operations.

These functions remain unmounted pending restricted enrollment, browser routes, CSRF and cookie handling. Session authentication alone cannot approve an intent. Do not use the service tokens as owner credentials.
