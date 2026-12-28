# 0002 Fixed market replay

Use a fixed simulated UTC clock, a continuous synthetic session and integer cents. Aggregate complete UTC buckets from M5 only. Keep the most recent 48 references per interval. Ingest on fixture seed and read the immutable snapshot through Nest. The Nuxt server gets a process-scoped fixture reader token. Never send this token to a browser. Historical freshness is relative to replay time. Render wall-clock lag separately. Missing macro context always blocks eligibility.
Keep Windows reads isolated from the simulator and require an explicitly selected demo identity. No automatic terminal discovery, credential handling or execution.
