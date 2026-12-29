# 0030. Read-only demo valuation

Accepted for Phase 7 diagnostic use. Broker validation pending.

Use the existing explicit Windows demo connection and local confirmation. Verify the flat USD hedging account, both disabled trading paths, instrument, fresh quote and execution prerequisites. Recheck identity and terminal restrictions before each calculation. Reject changed snapshots and unavailable estimates.

For a repeatable hypothetical scenario use the minimum volume, an adverse move of ten ticks and one additional tick of adverse slippage on each side. Buy from ask and exit from bid. Sell from bid and exit from ask. This counts the spread once. Use the exact symbol and terminal-supplied tick size. Do not infer contract size or recommend a position.

[MetaQuotes profit estimation](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcprofit_py) and [margin estimation](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcmargin_py) return account-currency figures. No verified fee or financing inputs exist. The output cannot approve risk, reserve funds, or authorize execution. No new HTTP route or background task is installed.
