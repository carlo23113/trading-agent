# 0032. Account-restricted valuation

Extend 0031 only for a separate local diagnostic. Require a verified demo identity, Algo Trading off and the account trading permission explicitly false in two initial samples, around snapshots and before each profit and margin calculation. Require a known, stable Python restriction during valuation. Never infer investor credentials or permission to execute from these flags. Reject inconsistent observations. The original diagnostic, execution restrictions and reservations are unchanged.

[MetaQuotes account properties](https://www.mql5.com/en/docs/constants/environment_state/accountinformation) distinguish account trading from Expert Advisor permission. Report hypothetical values only. The diagnostic uses neither order checks nor order submission.

The account-restricted diagnostic accepts XAU or USD instrument margin metadata on a USD account. [MT5 margin estimates](https://www.mql5.com/en/docs/python_metatrader5/mt5ordercalcmargin_py) use account currency. Show both currencies without a second conversion. Keep the original USD-only instrument check everywhere else.
