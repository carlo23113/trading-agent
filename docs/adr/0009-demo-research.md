# Read-only demo research

Accepted. Reuse the pinned pure trend calculation with a dedicated, validated demo snapshot. Keep the worker credential out of the API. Save inputs and results in an isolated append-only table keyed by closed history, forming intervals and trigger expiry state. The API verifies the snapshot and evidence against fresh local data before display.

Availability is the observation time of the export. Broker history may contain gaps and the current UTC offset can distort historical times. Price precision is only a proxy for tick size. Missing calendar and account evidence preclude entry. The deterministic mock reports trend direction and always waits. No provider, broker tools, backtest or order path receives these observations.
