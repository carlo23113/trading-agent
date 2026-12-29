# 0034. Explicit POSIX shell for stack children

The stack uses POSIX unset commands to restrict service credentials. Concurrently defaults to cmd.exe on Windows even when its parent runs through sh. Explicitly select sh for every child. Preserve the existing environment filtering without changing global npm configuration.

Native Windows startup requires Git sh, Node 24 and the installed pnpm workspace dependencies. WSL and macOS continue using their existing POSIX shell.
