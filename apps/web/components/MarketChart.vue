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
type HistoryPage =
  paths["/api/v1/market/demo-history"]["get"]["responses"][200]["content"]["application/json"];
const frames: HistoryPage["tf"][] = [
  "M1",
  "M2",
  "M3",
  "M4",
  "M5",
  "M6",
  "M10",
  "M12",
  "M15",
  "M20",
  "M30",
  "H1",
  "H2",
  "H3",
  "H4",
  "H6",
  "H8",
  "H12",
  "D1",
  "W1",
  "MN1",
];
const props = defineProps<{
  demoSymbol?: string;
  fresh?: boolean;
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
const history = shallowRef<HistoryPage["bars"]>([]);
const more = ref(false),
  loading = ref(false),
  all = ref(false),
  issue = ref(false),
  tableOpen = ref(false);
const bars = computed(() => {
  const recent = props.series[tf.value] ?? [];
  if (!history.value.length) return recent;
  if (!recent.length) return history.value;
  return [
    ...history.value.filter((b) => b.openAt < recent[0].openAt),
    ...recent,
  ];
});
let generation = 0;
let refresh: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
async function load(older = false) {
  if (disposed || !props.demoSymbol || !props.fresh || loading.value) return;
  clearTimeout(refresh);
  const selected = tf.value,
    version = generation;
  const before =
    older && history.value.length
      ? Date.parse(history.value[0].openAt) / 1000
      : 0;
  loading.value = true;
  try {
    const page = await $fetch<HistoryPage>("/api/demo-history", {
      headers: { "X-Chart-Reader": "dashboard" },
      query: { tf: selected, before },
      timeout: 5500,
      retry: 0,
      cache: "no-store",
    });
    if (
      disposed ||
      version !== generation ||
      page.tf !== selected ||
      page.symbol !== props.demoSymbol
    )
      return;
    issue.value = false;
    const first = !history.value.length;
    if (older) {
      history.value = [...page.bars, ...history.value];
      more.value = page.more;
    } else if (first) {
      history.value = page.bars;
      more.value = page.more;
    } else if (page.bars.length) {
      history.value = [
        ...history.value.filter((b) => b.openAt < page.bars[0].openAt),
        ...page.bars,
      ];
    }
    if (older) windowSize.value = 0;
    if (first || older) draw();
    else draw(false, true);
    if (!more.value) all.value = false;
  } catch {
    if (version === generation) {
      issue.value = true;
      all.value = false;
    }
  } finally {
    if (!disposed && version === generation) {
      loading.value = false;
      if (all.value && more.value)
        refresh = setTimeout(() => void load(all.value), 1800);
      else
        refresh = setTimeout(
          () => void load(),
          props.series[selected] && !issue.value ? 60000 : 4500,
        );
    }
  }
}
watch(tf, () => {
  generation++;
  clearTimeout(refresh);
  history.value = [];
  loading.value = false;
  all.value = false;
  more.value = false;
  issue.value = false;
  void load();
});
watch(
  () => props.fresh,
  (v) => {
    if (v) void load();
  },
);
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
  props.calendar
    ? bars.value.flatMap((bar) => {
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
      })
    : [],
);
const windowSize = ref(250);
const visible = ref(0);
let fitFrame = 0;
function showCandles(size: number) {
  windowSize.value = size;
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => {
    const count = bars.value.length;
    if (!chart || !count || disposed) return;
    const width = Math.min(count, size || count);
    chart
      .timeScale()
      .setVisibleLogicalRange({ from: count - width, to: count - 1 });
  });
}
function draw(fit = true, replace = false) {
  if (!chart || !candles) return;
  const formatter = format.value;
  const timeLabel = (time: Time) => formatter.format(Number(time) * 1000);
  if (fit)
    chart.applyOptions({
      localization: { timeFormatter: timeLabel },
      timeScale: {
        minBarSpacing: 0.001,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: timeLabel,
      },
    });
  const points = bars.value;
  const point = (b: (typeof points)[number]) => ({
    time: (Date.parse(b.openAt) / 1000) as UTCTimestamp,
    open: Number(b.open),
    high: Number(b.high),
    low: Number(b.low),
    close: Number(b.close),
  });
  if (
    !fit &&
    !replace &&
    points.length > 0 &&
    props.demoSymbol &&
    candles.data().length > 0 &&
    Number(candles.data().at(-1)?.time) <=
      Date.parse(points.at(-1)!.openAt) / 1000
  ) {
    candles.update(point(points.at(-1)!));
  } else candles.setData(points.map(point));
  markers?.setMarkers(publications.value);
  if (fit) {
    if (props.demoSymbol) showCandles(windowSize.value);
    else chart.timeScale().fitContent();
  }
}
watch([tf, zone], () => draw());
watch(
  () => bars.value,
  () => draw(false),
);
onMounted(async () => {
  void load();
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
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      visible.value = range
        ? Math.max(
            0,
            Math.min(bars.value.length, Math.floor(range.to + 0.001) + 1) -
              Math.max(0, Math.ceil(range.from - 0.001)),
          )
        : 0;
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
onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(refresh);
  cancelAnimationFrame(fitFrame);
  chart?.remove();
});
</script>
<template>
  <div class="tools">
    <button
      v-for="key in demoDigits === undefined
        ? ['M5', 'M15', 'H1', 'H4']
        : frames"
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
  <div class="tools" v-if="demoSymbol">
    <button
      v-for="size in [100, 250, 500, 1000]"
      :key="size"
      :aria-pressed="visible === size"
      @click="showCandles(size)"
    >
      {{ size }} candles
    </button>
    <button @click="showCandles(0)">Fit loaded</button>
    <button
      v-if="more"
      :disabled="loading || all || !fresh"
      @click="load(true)"
    >
      Load older
    </button>
    <button
      v-if="more"
      :disabled="!fresh"
      @click="
        all = !all;
        if (all) load(true);
      "
    >
      {{ all ? "Stop loading" : "Load all" }}
    </button>
    <p v-if="loading">Loading {{ tf }} history…</p>
    <p v-else-if="issue">
      History unavailable. Check GoldDemoFeed v1.02 in MT5.
    </p>
    <p v-else-if="history.length && !more">All available MT5 history loaded</p>
  </div>
  <p v-if="bars.length" aria-live="polite">
    <template v-if="demoDigits !== undefined"
      >{{ visible }} visible · {{ bars.length - 1 }} closed {{ tf }} bars ·
      Forming candle opened</template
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
  <details @toggle="tableOpen = ($event.target as HTMLDetailsElement).open">
    <summary>
      {{
        demoDigits === undefined
          ? "Closed candle data"
          : "Candle data · Last row forming"
      }}
    </summary>
    <table v-if="tableOpen">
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
