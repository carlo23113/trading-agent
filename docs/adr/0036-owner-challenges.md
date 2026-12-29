# 0036. Persist owner passkey challenges

Store distinct registration and authentication challenges with a 60-second database-clock expiry and a hash binding to a random browser secret. Atomically consume once before attempting verification. Concurrent submissions have one winner. Failures never reset a consumed challenge.

This storage boundary is unmounted. Callers must use an auto-commit connection and commit consumption before verification. Restricted local enrollment, credential persistence, sessions, CSRF checks and browser integration remain prerequisites. No trading authority is granted.
