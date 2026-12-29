# Read-only Windows chart through WSL2

Reuse the existing demo-only MQL5 indicator and local file protocol for a
standard Windows installation. The operator selects one terminal directory
and attaches the indicator to a verified XAUUSDm demo chart. WSL reads the
bounded snapshot and can request chart history in the same folder. No
terminal discovery, account identifiers, network listener or execution
credentials enter the dashboard. Mac and synthetic test paths stay separate.

Trust depends on the Windows profile ACLs and the local indicator. WSL file
ownership alone cannot authenticate a broker. Reject missing or redirected
paths, stale snapshots and unsupported symbols. Keep PAPER paused. Native
Python bridge acceptance and order drills remain separate.
