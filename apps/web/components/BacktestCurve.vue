<script setup lang="ts">
import type { paths } from "../../../packages/contracts/client";
type Trials =
  paths["/api/v1/backtests/{id}"]["get"]["responses"][200]["content"]["application/json"]["results"];
const props = defineProps<{ trials: Trials }>();
const selected = ref("BASELINE");
const field = ref<"equity" | "drawdown">("equity");
const active = computed(() =>
  props.trials.find((t) => t.trial === selected.value),
);
const chart = computed(() => {
  const marks = active.value?.metrics.equity ?? [];
  const values = marks.map((m) => Number(m[field.value]));
  const top = Math.max(...values),
    bottom = Math.min(...values);
  const points = values.map((v, i) => {
    const x = 12 + (i * 676) / Math.max(1, values.length - 1);
    const y = top === bottom ? 62 : 112 - (100 * (v - bottom)) / (top - bottom);
    return { x, y, at: marks[i].at, value: v.toFixed(2) };
  });
  return {
    top,
    bottom,
    points,
    line: points.map((pt) => [pt.x, pt.y].join(",")).join(" "),
  };
});
</script>
<template>
  <section v-if="active" aria-label="Synthetic trial details">
    <header>
      <label
        >Trial
        <select v-model="selected">
          <option v-for="t in trials" :key="t.trial" :value="t.trial">
            {{ t.trial.replaceAll("_", " ") }}
          </option>
        </select>
      </label>
      <label
        >Measure
        <select v-model="field">
          <option value="equity">Equity</option>
          <option value="drawdown">Drawdown</option>
        </select>
      </label>
    </header>
    <p v-if="chart.top === chart.bottom">
      Flat at USD {{ chart.top.toFixed(2) }}
    </p>
    <p v-else>
      USD {{ chart.bottom.toFixed(2) }} to {{ chart.top.toFixed(2) }} ·
      {{ chart.points.length }} observations
    </p>
    <svg
      viewBox="0 0 700 124"
      role="img"
      :aria-label="selected + ' ' + field + ' by observation'"
    >
      <path
        d="M12 12H688M12 62H688M12 112H688"
        stroke="currentColor"
        opacity=".12"
      />
      <polyline
        :points="chart.line"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      />
      <circle
        v-for="p in chart.points"
        :key="p.at"
        :cx="p.x"
        :cy="p.y"
        r="3"
        fill="currentColor"
      >
        <title>{{ p.at }} · USD {{ p.value }}</title>
      </circle>
    </svg>
    <p>
      {{
        Object.entries(active.metrics.splits.reason)
          .map(
            ([key, value]) =>
              key.replaceAll("_", " ") + " " + value.observations,
          )
          .join(" · ")
      }}
    </p>
  </section>
</template>
<style scoped>
section {
  padding: 1rem;
  margin-bottom: 1.5rem;
  border: 1px solid #87959b55;
}
header {
  display: flex;
  gap: 1rem;
  flex-wrap: wrap;
}
select {
  font: inherit;
  background: transparent;
  color: inherit;
  padding: 0.35rem;
  border: 1px solid #87959b;
  margin-left: 0.25rem;
}
svg {
  display: block;
  width: 100%;
  color: #986200;
}
p {
  font-size: 0.9rem;
}
</style>
