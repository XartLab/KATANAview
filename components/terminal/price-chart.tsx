"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  fmtChange,
  fmtPct,
  fmtPrice,
  fmtVolume,
  type Candle,
  type Quote,
  type Timeframe,
} from "@/lib/market-data";
import { VrvpPrimitive, readVrvpTheme } from "@/lib/vrvp-primitive";
import { DrawingsPrimitive, readDrawingsTheme } from "@/lib/drawings-primitive";
import {
  createDrawing,
  parseDrawings,
  readDrawingsFromString,
  serializeDrawings,
  type Drawing,
  type DrawingType,
} from "@/lib/drawing-model";
import { downloadDrawingsJson, DrawingsToolbar } from "./drawing-toolbar";
import { PlotFrame } from "./plot-frame";
import type { ChartEngineAdapter } from "@/lib/chart-engine";
import { chartAdapters, createFallbackAdapter } from "@/lib/chart-adapters";
import { LightweightChartsAdapter } from "@/lib/lightweight-charts-adapter";
import { subscribeOrderflowSummary, type OrderflowSummary } from "@/lib/kd-feed";
import { getHistoricalReplayState, subscribeHistoricalReplay } from "@/lib/historical-replay";
import {
  aggregateRealtimeQuote,
  createRealtimeCandleState,
  type RealtimeCandleState,
} from "@/lib/realtime-candle";
import { getIndicatorDefinition } from "@/lib/indicators/catalog";
import { PanelShell } from "./panel-shell";
import { eventDirectionLabel, newsMarkerStyle } from "./news-feed";
import type { AlternativeDataStore } from "./alternative-data-context";
import { createMarketDataReadPort } from "@/lib/market-data-read-port";
import { SettingsPopover, FieldSpecForm } from "./settings-drawer";
import { IndicatorSettingsPanel, type IndicatorInstanceConfig } from "./indicator-settings-panel";
import type { PanelSpec, FieldSpec } from "@/lib/panel-spec";
import {
  PRICE_CHART_DISPLAY_FIELD_SPECS,
  readPriceChartDisplaySettings,
} from "@/lib/price-chart-settings";

/** Match event barTime (UTC seconds) to the rendered candle, preferring exact bars then nearest bar. */
export function alignedMarkerCandleIndex(barTime: number, candles: readonly Candle[]): number {
  if (candles.length === 0) return 0;
  let nearest = 0;
  let distance = Math.abs(candles[0].time - barTime);
  for (let index = 1; index < candles.length; index += 1) {
    const nextDistance = Math.abs(candles[index].time - barTime);
    if (nextDistance < distance) {
      nearest = index;
      distance = nextDistance;
    }
  }
  return nearest;
}

export function selectChartCandles(
  alternativeCandles: readonly Candle[] | undefined,
  fallbackCandles: readonly Candle[],
): Candle[] {
  return alternativeCandles?.length ? [...alternativeCandles] : [...fallbackCandles];
}
function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function readTheme() {
  return {
    up: cssVar("--term-up") || "#26a69a",
    down: cssVar("--term-down") || "#ef5350",
    text: cssVar("--term-chart-text") || "#9598a1",
    grid: cssVar("--term-chart-grid") || "#2a2e39",
  };
}
// Timeframe（时间范围/horizon）→ TV Resolution（bar 步长）与跨度；与 lib/market-data TIMEFRAME_STEP_SEC 一一对应。
// 两套图表引擎共用同一 port：lightweight-charts 说的是 horizon，TV 说的是 resolution，翻译只在这里发生一次。
const RESOLUTION_FOR_TIMEFRAME: Record<Timeframe, string> = {
  "1D": "5",
  "5D": "30",
  "1M": "1D",
  "1Y": "1D",
};
const RANGE_SPAN_SEC: Record<Timeframe, number> = {
  "1D": 86_400,
  "5D": 5 * 86_400,
  "1M": 31 * 86_400,
  "1Y": 366 * 86_400,
};
export function portBarsRequestFor(
  timeframe: Timeframe,
  nowSec: number,
): { range: { from: number; to: number }; resolution: string } {
  return {
    range: { from: nowSec - RANGE_SPAN_SEC[timeframe], to: nowSec },
    resolution: RESOLUTION_FOR_TIMEFRAME[timeframe],
  };
}

const TIMEFRAMES: Timeframe[] = ["1D", "5D", "1M", "1Y"];

// K线面板设置 schema：非空 settings 数组是 panel-registry.tsx 判断"该面板需要 config/onConfigChange
// prop"的唯一信号（见 withSettingsProps）。'indicators' 占位项（issue #19）保留——指标目录本身的 UI
// 不是通用 FieldSpec 表单能表达的形状（变长的指标实例列表，每条还各自嵌一份 FieldSpec 参数），
// 真正渲染走 headerExtra 里的 IndicatorSettingsPanel 自定义抽屉；timeframe/candleStyle（issue #8 收尾）
// 是两个真正的标量字段，由 FieldSpecForm 通用渲染器在同一个抽屉里渲染（见下方 headerExtra JSX）。
const CHART_SETTINGS: FieldSpec[] = [
  {
    key: "indicators",
    label: "指标目录（自定义抽屉渲染，非通用表单字段）",
    kind: "boolean",
    default: true,
  },
  ...PRICE_CHART_DISPLAY_FIELD_SPECS,
];

// 指标叠加线固定色板（按添加顺序循环取色，避免和涨跌色 --term-up/--term-down 混淆——
// 那两个变量语义是"涨跌"专用，不能拿来给指标线上色）。CVD 单独用一个专属色，永远排最后。
const INDICATOR_PALETTE = ["#f5a623", "#7c9eff", "#c77dff", "#4ecdc4", "#ff8fa3"];
const CVD_COLOR = "#9ca3af";

function paletteColor(index: number): string {
  return INDICATOR_PALETTE[index % INDICATOR_PALETTE.length];
}

type ChartConfig = { indicators?: IndicatorInstanceConfig[] };

function readIndicators(config: Record<string, unknown> | undefined): IndicatorInstanceConfig[] {
  const c = config as ChartConfig | undefined;
  return Array.isArray(c?.indicators) ? c!.indicators! : [];
}

export function PriceChart({
  quote,
  onClose,
  config,
  onConfigChange,
  alternativeData,
}: {
  quote: Quote;
  onClose?: () => void;
  /** Shared terminal provider; chart and NewsFeed consume the same cached slice. */
  alternativeData?: AlternativeDataStore;
  /** 指标目录挂载状态（issue #19），走 PanelInstance.config 随工作区持久化；未传入时按无指标处理。 */
  config?: Record<string, unknown>;
  onConfigChange?: (next: Record<string, unknown>) => void;
}) {
  // 周期/样式（issue #8 收尾）：从 config 读取，替代迁移前的纯组件内 tfIndex useState——
  // 刷新后不再回落到 1D，两个 chart 实例可各自保留不同周期/样式。
  const display = readPriceChartDisplaySettings(config);
  const timeframe = display.timeframe;
  const displayRef = useRef(display);
  useEffect(() => {
    displayRef.current = display;
  }, [display]);

  const containerRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<ChartEngineAdapter | null>(null);
  const lastCandleRef = useRef<Candle | null>(null);
  const realtimeCandleStateRef = useRef<RealtimeCandleState>(createRealtimeCandleState());
  const candlesRef = useRef<Candle[]>([]);
  const vrvpRef = useRef<VrvpPrimitive | null>(null);
  const drawingsPrimitiveRef = useRef<DrawingsPrimitive | null>(null);
  const [ready, setReady] = useState(false);
  const [showVP, setShowVP] = useState(true);
  const [usingFallback, setUsingFallback] = useState(false);

  // Phase 4.1 绘图：drawings 走 PanelInstance.config（config.drawings = serializeDrawings JSON 串）随
  // 工作区持久化；activeTool 为当前激活工具，激活后点击图表放置锚点（trendline 两次点击）。
  const [drawings, setDrawings] = useState<Drawing[]>(() =>
    readDrawingsFromString(config?.drawings),
  );
  const drawingsRef = useRef(drawings);
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);
  const [activeTool, setActiveTool] = useState<DrawingType | null>(null);
  // trendline 两次点击的中间态：首锚点已落但未完成。**不持久化**——只存在于内存，
  // 渲染层把它作为 1 锚点 draft 画起点圆点，等第二击完成后再提交为完整 Drawing。
  const [draftAnchor, setDraftAnchor] = useState<{ time: number; price: number } | null>(null);
  // draftAnchor 走 ref 供订阅中的 click handler 读取（handler 闭包持有的是订阅时那次 render 的快照）
  const draftAnchorRef = useRef(draftAnchor);
  useEffect(() => {
    draftAnchorRef.current = draftAnchor;
  }, [draftAnchor]);

  function commitDrawings(next: Drawing[]) {
    setDrawings(next);
    onConfigChange?.({ ...(config ?? {}), drawings: serializeDrawings(next) });
  }
  const commitDrawingsRef = useRef(commitDrawings);
  useEffect(() => {
    commitDrawingsRef.current = commitDrawings;
  });

  function selectTool(tool: DrawingType | null) {
    setActiveTool(tool);
    setDraftAnchor(null); // 任何工具切换都丢弃未完成的 trendline draft
  }

  function placeDrawing(tool: DrawingType, time: number, price: number) {
    const cur = drawingsRef.current;
    if (tool === "trendline") {
      const pending = draftAnchorRef.current;
      if (!pending) {
        setDraftAnchor({ time, price }); // 首击：只落 draft，不提交（避免非法的 1 锚点趋势线入库）
        return;
      }
      commitDrawingsRef.current([...cur, createDrawing("trendline", [pending, { time, price }])]);
      setDraftAnchor(null);
      return;
    }
    const d = createDrawing(tool, [{ time, price }]);
    commitDrawingsRef.current([...cur, d]);
  }

  // Phase 3.2 历史回放：全局会话与本面板 quote.symbol 匹配时，回放窗口 K 线覆盖
  // alternative/fallback 数据；realtime 增量 effect 在回放态停用（两套时钟不混）。
  const replayState = useSyncExternalStore(subscribeHistoricalReplay, getHistoricalReplayState);
  const replayActive =
    (replayState.status === "ready" || replayState.status === "playing") &&
    replayState.symbol === quote.symbol;
  const alternativeResource = alternativeData?.get(quote.symbol, timeframe) ?? {
    status: "idle" as const,
  };
  const alternativeSlice = alternativeResource.slice;
  const [selectedAlternativeEventId, setSelectedAlternativeEventId] = useState<string | null>(null);
  useEffect(() => {
    const onSelected = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (id) setSelectedAlternativeEventId(id);
    };
    window.addEventListener("news-event-selected", onSelected);
    return () => window.removeEventListener("news-event-selected", onSelected);
  }, []);
  useEffect(() => {
    alternativeData?.request(quote.symbol, timeframe);
  }, [alternativeData, quote.symbol, timeframe]);

  // 设置齿轮 + 指标目录抽屉（issue #19）+ 周期/样式（issue #8 收尾）
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const indicators = readIndicators(config);
  const indicatorsRef = useRef(indicators);
  useEffect(() => {
    indicatorsRef.current = indicators;
  }, [indicators]);

  function setIndicators(next: IndicatorInstanceConfig[]) {
    onConfigChange?.({ ...(config ?? {}), indicators: next });
  }

  function setDisplay(patch: Partial<{ timeframe: Timeframe; candleStyle: string }>) {
    onConfigChange?.({ ...(config ?? {}), ...patch });
  }

  // CVD（issue #19）：不重算，直接订阅 kd-feed 已有聚合（OrderflowSummary.cvd），按 bar 时间戳对齐
  // 成一条独立面板线——同一根 bar 内多次 tick 只更新最后一个点，跨 bar 追加新点。
  const cvdSeriesRef = useRef<{ time: number; value: number }[]>([]);
  const renderedIndicatorSeriesRef = useRef<Set<string>>(new Set());
  const cvdEnabled = indicators.some((i) => i.indicatorId === "cvd");

  // 重算全部非 CVD 指标并写入 adapter。realtimeSafe:false 的指标类型目前目录里没有（6 个内置全是
  // realtimeSafe:true），但接线预留判断——bar 收盘（appendBar=true）时不论标记都重算一次；
  // 逐 tick 场景（appendBar=false）只重算 realtimeSafe:true 的指标，避免"重指标逐 tick 全量重算"。
  function recomputeIndicators(bars: Candle[], appendBar: boolean) {
    const adapter = adapterRef.current;
    if (!adapter || bars.length === 0) return;
    const inputBars = bars.map((b) => ({
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
    }));
    const nextSeries = new Set<string>();
    for (const inst of indicatorsRef.current) {
      if (inst.indicatorId === "cvd") continue; // CVD 走独立订阅路径，不进这条 compute 管线
      const def = getIndicatorDefinition(inst.indicatorId);
      if (!def || !def.compute) continue;
      if (!appendBar && !def.realtimeSafe) continue;
      const lines = def.compute(inputBars, inst.params);
      lines.forEach((line, lineIdx) => {
        const seriesId = `${inst.id}:${line.id}`;
        nextSeries.add(seriesId);
        const points = line.values
          .map((value, i) => ({ time: inputBars[i].time, value }))
          .filter((p) => Number.isFinite(p.value));
        adapter.upsertIndicatorSeries(
          seriesId,
          points,
          { color: paletteColor(lineIdx) },
          line.pane,
        );
      });
    }
    if (appendBar) {
      for (const seriesId of renderedIndicatorSeriesRef.current) {
        if (!nextSeries.has(seriesId)) adapter.removeIndicatorSeries(seriesId);
      }
      renderedIndicatorSeriesRef.current = nextSeries;
    }
  }

  // 指标实例增删 / 参数改动 → 用当前已加载的 K 线全量重算一次（含窗口期回填，参数变了必须整段重画）
  useEffect(() => {
    if (!ready) return;
    recomputeIndicators(candlesRef.current, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, JSON.stringify(indicators)]);

  // CVD 订阅：独立于 compute 管线，直接消费 kd-feed 已有聚合；启用时按 candlesRef 的 bar 时间戳
  // 对齐（同一 bar 内多次 tick 更新最后一点，跨 bar 追加新点），移除指标时清空该 series。
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!ready || !adapter) return;
    if (!cvdEnabled) {
      adapter.removeIndicatorSeries("cvd:cvd");
      cvdSeriesRef.current = [];
      return;
    }
    const unsub = subscribeOrderflowSummary(quote.symbol, (summary: OrderflowSummary) => {
      const bars = candlesRef.current;
      const lastBar = bars[bars.length - 1];
      if (!lastBar) return;
      const series = cvdSeriesRef.current;
      const lastPoint = series[series.length - 1];
      if (lastPoint && lastPoint.time === lastBar.time) {
        series[series.length - 1] = { time: lastBar.time, value: summary.cvd };
      } else {
        series.push({ time: lastBar.time, value: summary.cvd });
      }
      adapter.upsertIndicatorSeries("cvd:cvd", series, { color: CVD_COLOR }, "separate");
    });
    return unsub;
  }, [ready, cvdEnabled, quote.symbol]);

  // 1) 创建图表（仅挂载一次，经 ChartEngineAdapter——业务组件不直绑 lightweight-charts）
  useEffect(() => {
    let disposed = false;

    async function init() {
      if (!containerRef.current) return;
      const theme = readTheme();
      const entry = chartAdapters.lightweight;
      let adapter: ChartEngineAdapter;
      let fellBack = false;

      // vendor 初始化失败 → 换 ChartAdapterFallback，仍出基本K线（issue #11 验收标准）
      try {
        if (entry.status !== "active") throw new Error("lightweight adapter not active");
        adapter = entry.create();
        await adapter.create(containerRef.current, theme);
      } catch (err) {
        console.error("[price-chart] LightweightChartsAdapter init failed, falling back", err);
        adapter = createFallbackAdapter();
        await adapter.create(containerRef.current, theme);
        fellBack = true;
      }

      if (disposed) {
        adapter.destroy();
        return;
      }

      adapter.applyCandleStyle(displayRef.current.candleStyle);
      adapterRef.current = adapter;
      setUsingFallback(fellBack);
      setReady(true);
    }

    init();

    // 主题切换 → 重新取色（沿用仓内既有 'terminal-theme-change' 约定）
    const onThemeChange = () => {
      const adapter = adapterRef.current;
      if (!adapter) return;
      const theme = readTheme();
      vrvpRef.current?.updateTheme(readVrvpTheme());
      drawingsPrimitiveRef.current?.updateTheme(readDrawingsTheme());
      adapter.applyTheme(theme);
    };
    window.addEventListener("terminal-theme-change", onThemeChange);

    return () => {
      disposed = true;
      window.removeEventListener("terminal-theme-change", onThemeChange);
      adapterRef.current?.destroy();
      adapterRef.current = null;
      vrvpRef.current = null;
      drawingsPrimitiveRef.current = null;
    };
  }, []);

  // 蜡烛样式变化 → 立即应用（issue #8：纯 applyCandleStyle 调用，无额外节流，对齐"改动即时生效"验收标准）
  useEffect(() => {
    if (!ready) return;
    adapterRef.current?.applyCandleStyle(display.candleStyle);
  }, [ready, display.candleStyle]);

  // 2) 标的 / 时间范围变化 → 由行情读 port 重新载入权威 K 线并更新 VRVP。
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!ready || !adapter) return;
    let disposed = false;
    // port 只做读端聚合、不持订阅状态：在 effect 内按本次渲染的 slice 创建，闭包不读 ref
    const sliceCandles = alternativeSlice?.candles;
    const marketDataPort = createMarketDataReadPort({
      candleSource: () =>
        sliceCandles?.length ? sliceCandles.map((candle) => ({ ...candle })) : undefined,
    });
    const ref = { venue: quote.market, symbolCode: quote.symbol };
    void marketDataPort
      .resolve(ref)
      .then((inst) => {
        if (!inst || disposed) return null;
        // 面板的 Timeframe 是「时间范围」，port 的 Resolution 是 TV 的 bar 步长：这里做翻译，range 决定日 K 跨度
        const request = portBarsRequestFor(timeframe, Math.floor(Date.now() / 1000));
        return marketDataPort.bars(inst, request.range, request.resolution);
      })
      .then((loaded) => {
        if (!loaded || disposed) return;
        const candles = loaded.map((candle) => ({ ...candle, volume: candle.volume ?? 0 }));
        adapter.setCandles(candles);
        lastCandleRef.current = candles[candles.length - 1] ?? null;
        candlesRef.current = candles;
        realtimeCandleStateRef.current = createRealtimeCandleState();
        cvdSeriesRef.current = []; // 切标的/周期后 bar 时间戳全变，CVD 对齐缓冲需要重来

        if (adapter instanceof LightweightChartsAdapter) {
          const series = adapter.getSeriesForVendorExtensions();
          if (series) {
            if (!vrvpRef.current) {
              const prim = new VrvpPrimitive(candles, readVrvpTheme());
              if (showVP) series.attachPrimitive(prim);
              vrvpRef.current = prim;
            } else {
              vrvpRef.current.updateData(candles);
            }
            // Phase 4.1：DrawingsPrimitive 挂同一逃生舱（渲染层，数据由 [drawings] effect 更新）
            if (!drawingsPrimitiveRef.current) {
              const drawingsPrim = new DrawingsPrimitive(drawingsRef.current, readDrawingsTheme());
              series.attachPrimitive(drawingsPrim);
              drawingsPrimitiveRef.current = drawingsPrim;
            } else {
              drawingsPrimitiveRef.current.updateDrawings(drawingsRef.current);
            }
          }
        }

        // 新 K 线数组等同"全部 bar 收盘重算一次"（issue #19 验收标准：非 realtime-safe 指标只在 bar
        // 收盘时重算，切标的/周期本身就是最彻底的一次收盘边界）
        recomputeIndicators(candles, true);
      })
      .catch((error: unknown) => {
        if (!disposed) console.error("[price-chart] market data load failed", error);
      });
    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ready,
    replayActive,
    replayState.sequence,
    quote.market,
    quote.symbol,
    timeframe,
    alternativeSlice?.provenance.resultHash,
  ]);

  // 3) 读 port 的报价 → 更新最后一根 K 线 + realtime-safe 指标增量重算。
  //    replayActive 时不建立报价订阅；回放游标由 bars() 的同一权威路径重喂整窗 K 线。
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!ready || !adapter || replayActive) return;
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    const marketDataPort = createMarketDataReadPort();
    const ref = { venue: quote.market, symbolCode: quote.symbol };
    void marketDataPort
      .resolve(ref)
      .then((inst) => {
        if (!inst || disposed) return;
        unsubscribe = marketDataPort.subscribeQuote(inst, (portQuote) => {
          if (disposed || candlesRef.current.length === 0) return;
          const previousCandles = candlesRef.current;
          const result = aggregateRealtimeQuote(
            previousCandles,
            timeframe,
            portQuote,
            realtimeCandleStateRef.current,
          );
          realtimeCandleStateRef.current = result.state;
          candlesRef.current = result.candles;
          const updated = result.candles[result.candles.length - 1];
          lastCandleRef.current = updated;
          if (!updated) return;
          if (result.candles.length !== previousCandles.length) {
            adapter.setCandles(result.candles);
          } else {
            adapter.updateLastCandle(updated);
          }
          recomputeIndicators(result.candles, result.candles.length !== previousCandles.length);
        });
      })
      .catch((error: unknown) => {
        if (!disposed) console.error("[price-chart] market quote subscription failed", error);
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [ready, replayActive, quote.market, quote.symbol, timeframe]);

  // Phase 4.1：drawings / draftAnchor 变化 → 更新 primitive（渲染层数据源是宿主状态，非 primitive 内部持有）。
  // draftAnchor 以 1 锚点 trendline 形式只做渲染（起点圆点），绝不进入 commitDrawings/持久化。
  useEffect(() => {
    const renderList: Drawing[] = draftAnchor
      ? [
          ...drawings,
          {
            id: "draft-trendline",
            type: "trendline",
            anchors: [draftAnchor],
            createdAt: 0,
          } as Drawing,
        ]
      : drawings;
    drawingsPrimitiveRef.current?.updateDrawings(renderList);
  }, [drawings, draftAnchor]);

  // Phase 4.1：激活绘图工具时订阅图表点击放置锚点（trendline 两次点击；单锚工具单击完成）。
  // 走 LightweightChartsAdapter 逃生舱；fallback 渲染器无此能力，工具栏点击会被忽略。
  useEffect(() => {
    if (!ready || !activeTool) return;
    const adapter = adapterRef.current;
    if (!(adapter instanceof LightweightChartsAdapter)) return;
    const unsub = adapter.subscribeChartClick(({ time, price }) => {
      if (time === null || price === null) return;
      placeDrawing(activeTool, time, price);
    });
    return unsub;
  }, [ready, activeTool]);

  // Phase 4.1：Esc 退出绘图并丢弃未完成 draft（与 ofc 引擎的 Esc 语义对齐）
  useEffect(() => {
    if (!activeTool) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveTool(null);
        setDraftAnchor(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTool]);

  const change = quote.price - quote.prevClose;
  const pct = (change / quote.prevClose) * 100;
  const up = change >= 0;
  const trendClass = up ? "value-up" : "value-down";

  return (
    <PanelShell
      icon="candlestick_chart"
      title={`${quote.symbol} · ${quote.name}`}
      hint={quote.market}
      onClose={onClose}
      bodyClassName="chart-body"
      toolbar={
        <DrawingsToolbar
          activeTool={activeTool}
          onSelectTool={selectTool}
          onClear={() => {
            setDraftAnchor(null);
            commitDrawings([]);
          }}
          onExport={() =>
            downloadDrawingsJson(serializeDrawings(drawingsRef.current), quote.symbol)
          }
          onImportText={(text) => {
            try {
              commitDrawings(parseDrawings(text));
            } catch {
              // 非法绘图 JSON：忽略，保持现有绘图
            }
          }}
        />
      }
      headerExtra={
        <>
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? " active" : ""}`}
            aria-label="指标设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v: boolean) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover
              anchorRef={settingsBtnRef}
              onRequestClose={() => setSettingsOpen(false)}
            >
              <FieldSpecForm
                schema={PRICE_CHART_DISPLAY_FIELD_SPECS}
                values={display as unknown as Record<string, boolean | string | number>}
                onChange={(next) =>
                  setDisplay(next as Partial<{ timeframe: Timeframe; candleStyle: string }>)
                }
              />
              <IndicatorSettingsPanel instances={indicators} onChange={setIndicators} />
            </SettingsPopover>
          )}
        </>
      }
    >
      <div className="quote-strip">
        <div className="quote-price-block">
          <span className={`quote-last md-typescale-headline-medium ${trendClass}`}>
            {fmtPrice(quote.price)}
          </span>
          <span className={`md-typescale-body-medium ${trendClass}`}>
            {fmtChange(change)} ({fmtPct(pct)}) {up ? "▲" : "▼"}
          </span>
        </div>
        <dl className="quote-stats md-typescale-body-small">
          <div>
            <dt>开盘</dt>
            <dd>{fmtPrice(quote.open)}</dd>
          </div>
          <div>
            <dt>最高</dt>
            <dd className="value-up">{fmtPrice(quote.high)}</dd>
          </div>
          <div>
            <dt>最低</dt>
            <dd className="value-down">{fmtPrice(quote.low)}</dd>
          </div>
          <div>
            <dt>昨收</dt>
            <dd>{fmtPrice(quote.prevClose)}</dd>
          </div>
          <div>
            <dt>成交量</dt>
            <dd>{fmtVolume(quote.volume)}</dd>
          </div>
          <div>
            <dt>成交额</dt>
            <dd>{quote.amount === undefined ? "—" : fmtVolume(quote.amount)}</dd>
          </div>
        </dl>
      </div>

      <md-tabs
        class="chart-tabs"
        active-tab-index={TIMEFRAMES.indexOf(timeframe)}
        aria-label="时间范围"
        onchange={(e: Event) => {
          const idx = (e.target as HTMLElement & { activeTabIndex: number }).activeTabIndex;
          setDisplay({ timeframe: TIMEFRAMES[idx] });
        }}
      >
        {TIMEFRAMES.map((tf) => (
          <md-secondary-tab key={tf}>{tf}</md-secondary-tab>
        ))}
      </md-tabs>

      <PlotFrame
        className="chart-area"
        title={
          <>
            <b>{quote.symbol}</b> · {timeframe} · K线
          </>
        }
        ohlc={`开 ${fmtPrice(quote.open)} 高 ${fmtPrice(quote.high)} 低 ${fmtPrice(quote.low)} 昨收 ${fmtPrice(quote.prevClose)}`}
        status={
          <>
            ALT {alternativeSlice?.provenance.sourceMode ?? "FIXTURE PLAYBACK"} ·{" "}
            {alternativeSlice?.quality.status ?? alternativeResource.status}
            {replayActive && (
              <>
                {" · "}REPLAY {replayState.interval} {replayState.cursor + 1}/
                {replayState.candles.length}
              </>
            )}
          </>
        }
        currentValue={{
          label: "最新",
          value: fmtPrice(quote.price),
          tone: pct > 0 ? "up" : pct < 0 ? "down" : "flat",
        }}
        state={usingFallback ? "partial" : "ready"}
        stateDetail={usingFallback ? "图表引擎初始化失败，已切换到兜底渲染器" : undefined}
      >
        {!usingFallback && (
          <button
            className={`vp-toggle md-typescale-label-small${showVP ? " active" : ""}`}
            title="切换成交量分布 (VRVP)"
            onClick={() => {
              const next = !showVP;
              setShowVP(next);
              const adapter = adapterRef.current;
              if (vrvpRef.current && adapter instanceof LightweightChartsAdapter) {
                const series = adapter.getSeriesForVendorExtensions();
                if (series) {
                  if (!next) series.detachPrimitive(vrvpRef.current);
                  else series.attachPrimitive(vrvpRef.current);
                }
              }
            }}
          >
            VP
          </button>
        )}
        <div className="news-chart-markers" aria-label="K线新闻事件标记" role="list">
          {alternativeSlice?.markers.map((marker) => {
            const observation = alternativeSlice.observations.find(
              (item) => item.id === marker.eventId,
            );
            if (!observation) return null;
            const index = alignedMarkerCandleIndex(marker.barTime, alternativeSlice?.candles ?? []);
            const style = newsMarkerStyle(
              { candleIndex: index },
              alternativeSlice?.candles?.length ?? 0,
            );
            const title = observation.headline ?? `${observation.category} · ${observation.id}`;
            return (
              <button
                key={marker.eventId}
                className={`news-chart-marker ${observation.direction}${selectedAlternativeEventId === marker.eventId ? " is-selected" : ""}`}
                style={style}
                aria-label={`${title}，${eventDirectionLabel(observation.direction)}`}
                title={`${title} · ${new Date(marker.eventTime).toISOString()} · bar ${marker.barTime}`}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("news-event-selected", { detail: { id: marker.eventId } }),
                  )
                }
              >
                {observation.direction === "bullish"
                  ? "▲"
                  : observation.direction === "bearish"
                    ? "▼"
                    : "•"}
              </button>
            );
          })}
        </div>
        <div
          ref={containerRef}
          className="tv-chart"
          role="img"
          aria-label={`${quote.name} ${timeframe} K线走势图`}
        />
      </PlotFrame>
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const PRICE_CHART_SPEC: PanelSpec<"chart"> = {
  type: "chart",
  component: PriceChart,
  meta: {
    label: "K线图表",
    icon: "candlestick_chart",
    w: 6,
    h: 13,
    minW: 3,
    minH: 8,
    lane: { tier: "HOT", transport: "kd-feed", mode: "FIXTURE" },
  },
  commands: ["CHART", "GP"],
  quoteBound: true,
  multiInstance: true,
  settings: CHART_SETTINGS,
};
