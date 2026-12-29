# One-time Windows demo diagnostic

Run a short-lived instance of the authenticated read-only application on a
kernel-assigned IPv4 loopback port. Use independent server and client leaf
keys, an ephemeral CA, a fresh bearer and a user-only temporary directory.
Delete the CA signing key before serving. No system trust store changes.
Both peers run as the same user. This verifies the local protocol and does
not establish isolation against other processes running as that user.

The explicit interactive demo command requires locally entered identity,
the pinned terminal install and separate operator confirmation. MT5 may
reuse cached credentials. The operator must independently verify the demo
terminal first. Print only allowlisted checks and provenance, exit on any
failed check and close the MT5 session. Forced termination can leave
temporary files. The synthetic command checks transport only.

The fixed-port reader remains separate. No persistent reader identity,
executor, risk approval, broker order or account migration is introduced.
