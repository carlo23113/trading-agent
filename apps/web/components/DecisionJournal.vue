<script setup lang="ts">
import type { paths } from "../../../packages/contracts/client";
type Page =
  paths["/api/v1/accounts/{id}/decisions"]["get"]["responses"][200]["content"]["application/json"];
const props = defineProps<{ page: Page | null; snapshotId: string }>();
const current = computed(() =>
  props.page?.items.find(
    (item) => item.decision.snapshotId === props.snapshotId,
  ),
);
</script>
<template>
  <article aria-label="Decision journal">
    <small>SIMULATED · READ ONLY</small>
    <h2>Decision journal</h2>
    <p v-if="!current" role="status">
      No verified decision for this snapshot. Entries stay paused. Refresh after
      the worker finishes.
    </p>
    <div v-for="item in page?.items" :key="item.id" class="entry">
      <div class="headline">
        <strong>{{ item.decision.action }}</strong>
        <span>{{ item.decision.reasonCode.replaceAll("_", " ") }}</span>
        <time>{{ item.asOf }}</time>
      </div>
      <p>{{ item.decision.summary }}</p>
      <p v-if="item.status === 'SKIPPED'">
        Model skipped · Deterministic check
      </p>
      <p v-else-if="item.status === 'FALLBACK'">
        Safety fallback · {{ item.errorCode }}
      </p>
      <p v-else>Validated research proposal · No execution</p>
      <div class="usage">
        <div>
          Model calls <strong>{{ item.modelCalls }}</strong>
        </div>
        <div>
          Tools <strong>{{ item.calls.length }}</strong>
        </div>
        <div>
          Latency <strong>{{ item.latencyMs }} ms</strong>
        </div>
        <div>
          Est. USD
          <strong>{{
            item.costEstimateUsd === null
              ? "Unknown"
              : Number(item.costEstimateUsd)
          }}</strong>
        </div>
      </div>
      <details>
        <summary>Validation and evidence</summary>
        <p>Snapshot {{ item.decision.snapshotId }} · {{ item.status }}</p>
        <p>
          Model {{ item.modelId }} · Prompt {{ item.promptVersion }} · Schema
          {{ item.schemaVersion }}
        </p>
        <p>
          Tokens recorded · {{ item.inputTokens }} input /
          {{ item.outputTokens }} output
        </p>
        <p>
          Candidate {{ item.decision.candidateId ?? "none" }} · Evidence
          {{ item.decision.evidenceIds.join(", ") || "none" }}
        </p>
        <p v-for="(call, index) in item.calls" :key="index">
          {{ index + 1 }}. {{ call.toolName }} · {{ call.latencyMs }} ms ·
          Request {{ call.argsHash }} · Result {{ call.resultHash }}
        </p>
        <p>Journaled {{ item.createdAt }} · Run {{ item.runId }}</p>
      </details>
    </div>
  </article>
</template>
<style scoped>
h2 {
  margin: 8px 0 18px;
}
.entry {
  padding: 16px 0;
  border-top: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.headline,
.usage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.headline strong {
  border: 1px solid var(--accent);
  border-radius: 6px;
  padding: 5px 12px;
  color: var(--accent);
}
time {
  margin-left: auto;
  font-size: 13px;
  color: var(--muted);
}
.usage {
  color: var(--muted);
  font-size: 14px;
  margin-bottom: 18px;
  gap: 18px;
}
.usage strong {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
details {
  font-size: 14px;
}
summary {
  cursor: pointer;
}
</style>
