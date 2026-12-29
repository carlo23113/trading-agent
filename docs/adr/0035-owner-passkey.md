# 0035. Local passkey verification boundary

Use pinned SimpleWebAuthn server verification with mandatory authenticator user verification. Bind enrollment and login to localhost and http://localhost:3000. No remote origin or alternate IP is accepted. Public attestation is not requested.

This module is unmounted. Persistent single-use challenges, restricted first-owner enrollment, credential persistence, revocation, secure sessions, CSRF handling, audit and browser UI remain prerequisites to owner sign-in. A verifier result alone cannot authorize trading. Existing synthetic demo proofs remain synthetic.

Reference https://simplewebauthn.dev/docs/packages/server.
