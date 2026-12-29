# Guard the final estimate and reconcile order remainders

The offline executor rechecks flat exposure, permissions, account terms,
lease and quote age after broker calculations. A failed final guard halts
the session before submission. A malformed reply after dispatch is uncertain.
Only a definite rejection with zero tickets, volume and price and a fresh
flat observation can take the immediate rejection path.

Compare order state, setup time and remaining volume with deal history.
An active partial fill keeps its lock. A closed position alone cannot prove
that the unfilled quantity was cancelled. Require consistent cancellation
or expiry evidence before reporting a partially filled entry as closed.
The reported single-deal price and quantity must match history. Multiple
deals still require both history views and a consistent total quantity.

SQLite BEGIN IMMEDIATE serializes epoch verification with nonce consumption
and journal updates. A superseded writer cannot replace newer evidence.
This does not make the terminal call atomic with the journal. Dispatch
uncertainty still requires reconciliation and never triggers a resend.
Existing tables and historical events remain unchanged.

Evidence is synthetic. Broker acceptance remains open. No execution service
is started and the execution symbol allowlist is unchanged.
