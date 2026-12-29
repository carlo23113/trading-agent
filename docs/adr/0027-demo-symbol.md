# 0027. Exact XAUUSDm preflight scope

Accepted for offline Phase 7. This updates the symbol restrictions in 0015 and 0026.

Allow XAUUSDm as an exact, separately pinned name for synthetic approval, reservation and mock preflight. Never normalize a suffix or borrow the unsuffixed instrument specification. Recheck the returned name, visibility and XAU/USD currencies during estimation. Reject XAUUSDm execution before journal consumption. The executor stays unmounted and no terminal permissions change.

The synthetic reservation lifecycle cannot establish broker acceptance. Keep the dispatcher disconnected pending protected owner consent, independent risk evidence, terminal safeguards and explicit supervised authorization.

See MetaQuotes [symbol information](https://www.mql5.com/en/docs/python_metatrader5/mt5symbolinfo_py) and [order checks](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercheck_py).
