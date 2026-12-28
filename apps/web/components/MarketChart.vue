<script setup lang="ts">
import type {
  IChartApi,
  ISeriesMarkersPluginApi,
  ISeriesApi,
  UTCTimestamp,
  Time,
} from "lightweight-charts";
import type { paths } from "../../../packages/contracts/client";
type View =
  paths["/api/v1/market/snapshot/latest"]["get"]["responses"][200]["content"]["application/json"];
const props = defineProps<{
  series: Record<
    string,
    {
      openAt: string;
      closeAt: string;
      open: string;
      high: string;
      low: string;
      close: string;
      tickVolume: number;
    }[]
  >;
  demoDigits?: number;
  analysis: View["analysis"];
  calendar:
    | paths["/api/v1/calendar"]["get"]["responses"][200]["content"]["application/json"]
    | null;
}>();
const tf = ref("M5");
const zone = ref("Asia/Manila");
const host = ref<HTMLDivElement>();
const error = ref(false);
let markers: ISeriesMarkersPluginApi<Time> | undefined;
let chart: IChartApi | undefined;
let candles: ISeriesApi<"Candlestick"> | undefined;
const bars = computed(() => props.series[tf.value] ?? []);
const format = computed(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone.value,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
);
const publications = computed(() =>
  bars.value.flatMap((bar) => {
    const labels = props.calendar?.events
      .filter(
        ({ current: e }) =>
          e.releasedAt &&
          e.releasedAt >= bar.openAt &&
          e.releasedAt < bar.closeAt,
      )
      .map(({ current: e }) => e.eventType);
    return labels?.length
      ? [
          {
            time: (Date.parse(bar.openAt) / 1000) as UTCTimestamp,
            position: "aboveBar" as const,
            color: "#efc378",
            shape: "circle" as const,
            text: labels.join(" · "),
          },
        ]
      : [];
  }),
);
function draw(fit = true) {
  if (!chart || !candles) return;
  const formatter = format.value;
  const timeLabel = (time: Time) => formatter.format(Number(time) * 1000);
  chart.applyOptions({
    localization: { timeFormatter: timeLabel },
    timeScale: {
      timeVisible: true,
      secondsVisible: false,
      tickMarkFormatter: timeLabel,
    },
  });
  candles.setData(
    bars.value.map((b) => ({
      time: (Date.parse(b.openAt) / 1000) as UTCTimestamp,
      open: Number(b.open),
      high: Number(b.high),
      low: Number(b.low),
      close: Number(b.close),
    })),
  );
  markers?.setMarkers(publications.value);
  if (fit) chart.timeScale().fitContent();
}
watch([tf, zone], () => draw());
watch(
  () => props.series,
  () => draw(false),
);
onMounted(async () => {
  try {
    const { createChart, CandlestickSeries, ColorType, createSeriesMarkers } =
      await import("lightweight-charts");
    if (!host.value) return;
    chart = createChart(host.value, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#101a22" },
        textColor: "#c6d3dc",
      },
      grid: {
        vertLines: { color: "#1e2a34" },
        horzLines: { color: "#23313d" },
      },
    });
    candles = chart.addSeries(CandlestickSeries, {
      ...(props.demoDigits === undefined
        ? {}
        : {
            priceFormat: {
              type: "price" as const,
              precision: props.demoDigits,
              minMove: 10 ** -props.demoDigits,
            },
          }),
      upColor: "#45ccae",
      downColor: "#f58076",
      wickUpColor: "#45ccae",
      wickDownColor: "#f58076",
      borderVisible: false,
    });
    markers = createSeriesMarkers(candles, []);
    const setup = props.analysis?.candidates[0];
    if (setup) {
      for (const [title, price, color] of [
        ["Entry min", setup.entryMin, "#efc378"],
        ["Entry max", setup.entryMax, "#efc378"],
        ["Stop", setup.stopLoss, "#fa9581"],
        ["Target", setup.takeProfit, "#56d6b5"],
      ] as const)
        candles.createPriceLine({
          title,
          price: Number(price),
          color,
          lineWidth: 1,
        });
    }
    draw();
  } catch {
    error.value = true;
  }
});
onBeforeUnmount(() => chart?.remove());
</script>
<template>
  <div class="tools">
    <button
      v-for="key in ['M5', 'M15', 'H1', 'H4']"
      :key="key"
      :aria-pressed="tf === key"
      @click="tf = key"
    >
      {{ key }}
    </button>
    <select v-model="zone" aria-label="Time zone">
      <option value="Asia/Manila">Manila (PHT)</option>
      <option>UTC</option>
    </select>
  </div>
  <p aria-live="polite">
    <template v-if="demoDigits !== undefined"
      >{{ bars.length - 1 }} closed {{ tf }} bars · Forming candle
      opened</template
    >
    <template v-else
      >{{ bars.length }} closed {{ tf }} bars · Last close</template
    >
    {{
      format.format(
        Date.parse(
          (demoDigits !== undefined
            ? bars.at(-1)?.openAt
            : bars.at(-1)?.closeAt) ?? "",
        ),
      )
    }}
    {{ zone === "UTC" ? "UTC" : "PHT" }}
  </p>
  <div
    ref="host"
    class="plot"
    role="img"
    :aria-label="
      (demoDigits !== undefined ? 'MT5 demo XAUUSD ' : 'Simulated XAUUSD ') +
      tf +
      ' candles'
    "
  ></div>
  <p v-if="publications.length" data-testid="release-markers">
    Synthetic releases on chart ·
    {{ publications.map((p) => p.text).join(", ") }}
  </p>
  <p v-if="error">Chart unavailable</p>
  <details>
    <summary>
      {{
        demoDigits === undefined
          ? "Closed candle data"
          : "Candle data · Last row forming"
      }}
    </summary>
    <table>
      <thead>
        <tr>
          <th
            v-for="label in [
              'Open time',
              'Open',
              'High',
              'Low',
              'Close',
              'Ticks',
            ]"
            :key="label"
          >
            {{ label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="bar in bars" :key="bar.openAt">
          <td>{{ format.format(Date.parse(bar.openAt)) }}</td>
          <td>{{ bar.open }}</td>
          <td>{{ bar.high }}</td>
          <td>{{ bar.low }}</td>
          <td>{{ bar.close }}</td>
          <td>{{ bar.tickVolume }}</td>
        </tr>
      </tbody>
    </table>
  </details>
  <a href="https://www.tradingview.com/" rel="noreferrer"
    >Lightweight Charts™ © TradingView, Inc.</a
  >
</template>
<style scoped>
.tools {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
button,
select {
  background: transparent;
  color: var(--ink);
  border: 1px solid var(--line);
  padding: 9px 13px;
  cursor: pointer;
  border-radius: 6px;
}
button[aria-pressed="true"] {
  background: var(--accent);
  color: var(--bg);
}
select {
  margin-left: auto;
}
.plot {
  height: clamp(280px, 40vh, 460px);
  border-radius: 8px;
  overflow: hidden;
}
details {
  overflow: auto;
  margin: 14px 0;
}
summary {
  cursor: pointer;
}
table {
  width: 100%;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
td,
th {
  padding: 6px;
  white-space: nowrap;
}
a,
p {
  font-size: 13px;
}
</style>
