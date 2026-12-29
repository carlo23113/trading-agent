# Distinguish the Python restriction from global Algo Trading

The Experts tab can show a greyed, unchecked external Python checkbox
while global trading is off. Report the two observations of the MT5
tradeapi_disabled flag separately from the global permission. Only two
explicit true readings pass. An unset flag does not prove that orders
are possible. Never enable trading to investigate the checkbox.

Keep the existing boolean checks and require the one-time client to
validate the new status against them. The prompt confirms global shutdown
without asking the operator to attest to the flag being investigated.
