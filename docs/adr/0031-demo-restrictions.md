# 0031. Check demo restrictions before valuation

The local risk diagnostic verifies the demo identity and both terminal restrictions twice before accessing market data. This makes a blocked result observable even outside market hours. Missing, inconsistent or unsafe settings stop the check before valuation. A passing sample confers no authority. The valuation path still verifies restrictions and checks the age of the original quote immediately before each profit and margin request. No dashboard or execution route changes.
