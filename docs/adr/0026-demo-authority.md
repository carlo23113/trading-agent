# 0026. Offline demo authorization and risk reservations

Accepted for synthetic Phase 7 tests only.

The reader provides no authority to trade. Require independent Ed25519 owner and risk signatures over the same intent and synthetic assessment, separated by role. Pin both public keys and account, session, policy, instrument and limits outside the request. Default to no authority. Reject broker evidence and XAUUSDm at this boundary. Test keys exist only in memory.

Serialize decisions on one PostgreSQL authority row. Check database time after locking and enforce a write cutoff. Allow one outstanding reservation for a flat account. Require loss including costs within 0.25% of equity and all signed budgets, net reward of at least twice that loss and sufficient margin. Values are synthetic attestations, with no broker valuation engine connected.

Append events and reject reuse of intent, risk check or signal. An identical active hold is idempotent. Expiring an unsent hold advances the epoch. STOP blocks new holds. Consumption permanently locks the reservation, including after STOP, because a future transport failure could leave an unknown outcome. There is no dispatcher, automatic release or rearm.

Before supervised acceptance, integrate authenticated owner consent, protected key provisioning, independent broker risk evidence, stop propagation, private authenticated transport and reconciliation. Keep execution disabled pending separate authorization and both terminal restrictions.
