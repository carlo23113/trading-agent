# 0029. Loopback mutual TLS for demo preflight

Accepted for synthetic Phase 7 verification.

Test a real TLS connection on an ephemeral IPv4 loopback port. Use a fresh isolated test CA, distinct server and client certificates, server IP verification, mandatory client authentication and TLS 1.2 or newer. Disable proxy headers. Require the existing bearer and signed, time-limited, single-use command. Reject every action except preflight before dispatch.

The client accepts only a bounded, non-cacheable, strictly typed CHECKED result. It makes one request and never redirects or retries. Failure leaves the caller without approval. A successful estimate cannot authorize an order.

The test owns the listener lifetime and temporary credentials. No runtime mount, signer, dashboard integration or terminal connection is added. Production provisioning, certificate rotation, peer authorization and broker acceptance remain pending. Never reuse reader certificates or tokens.

References include [Python TLS contexts](https://docs.python.org/3.12/library/ssl.html) and [Uvicorn settings](https://uvicorn.dev/settings/).
