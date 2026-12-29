# 0028. Independent owner authentication for synthetic demo approvals

Accepted for offline Phase 7. Extends 0026. No identity provider or signing service is installed.

Require a separately pinned issuer to attest the pseudonymous owner subject, OWNER role, recent MFA, exact owner public key, intent and assessment. The owner and risk authorities each sign the terms including the authentication claims. All three keys must differ. Version 2 rejects older approvals. Market and AI review tokens confer no authority here.

Use a provisional 60-second maximum authentication lifetime. Authentication must precede or coincide with intent issuance. Check expiry during reservation and consumption and at the database write. Existing shorter quote and intent deadlines still apply. Expired authentication cannot release risk or prevent a stop.

Only synthetic claims are accepted. Test fixtures simulate the issuer with ephemeral keys. Signature verification cannot establish actual MFA without a trusted issuer, secure enrollment, revocation and authenticated operator interaction. Keep those integrations and the dispatcher offline pending review.
