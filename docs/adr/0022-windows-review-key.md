# Windows review key location

On a private Windows checkout the operator may store OPENAI_API_KEY in
the ignored root .env. The Windows application loader removes the key
before populating its environment. The isolated WSL review process reads
only that setting via an explicit private file reference. Keep the existing
private single-key file as the default on macOS and Linux.

The Windows file is plaintext. Projects, editor extensions, WSL users and
tools with local file access may read it. Protect it with Windows ACLs,
keep WSL single-user, and exclude it from shared backups and logs.
Windows drive mounts can report broad Unix modes. The private reference
must still be user-owned and mode 0600. No automatic paid opt-in.
