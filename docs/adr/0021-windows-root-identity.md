# Optional demo identity in the Windows checkout

Allow the Windows one-time diagnostic to read two unquoted identity fields
from the ignored root .env. Both blank or both absent retains the private
profile and manual prompt behavior from ADR 0020. Reject malformed pairs,
unexpected bridge settings and conflicting identities. Keep per-run DEMO
confirmation and verification against the terminal.

Filter the two file settings before populating the application environment.
Continue rejecting inherited bridge variables. The Windows file is plaintext
and readable by tools with checkout access. Do not sync it to Ubuntu or
store passwords, bridge secrets or provider keys there.
