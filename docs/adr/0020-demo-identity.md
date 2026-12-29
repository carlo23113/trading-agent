# Optional saved Windows demo identity

Amend ADR 0018 to allow the operator to save the expected login number
and exact server once. The Windows diagnostic reads a dedicated plaintext
file under LocalAppData, outside the project. It accepts exactly two
unquoted values and does no interpolation. Windows ACLs limit ordinary
file access to the creating user. Other programs under that user can
still read or modify the file.

Missing files retain manual prompts. Reject malformed files, links and
additional keys. Keep per-run confirmation, independent terminal identity
checks and ephemeral TLS credentials. The file cannot set a password,
select a trading mode or start the bridge. The shared application and
fixed-port service do not load it.
