"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { BaselineData, IChartApi, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { fmtChange, fmtPct, fmtPrice, type Quote } from "@/lib/market-data";
import { generateBacktestResult, type BacktestTrade, type EquityPoint } from "@/lib/backtest-data";
import { PanelShell } from "../panel-shell";
import { PlotFrame } from "../plot-frame";
import type { PanelSpec } from "@/lib/panel-spec";
import { DataTable, type ColumnDef } from "../primitives";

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

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}-${dd}`;
}

const sideLabel = (side: BacktestTrade["side"]) => (side === "long" ? "多" : "空");

export function BacktestPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const result = useMemo(() => generateBacktestResult(quote.symbol), [quote.symbol]);
  const { metrics, meta } = result;

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Baseline"> | null>(null);
  const [ready, setReady] = useState(false);

  // 1) 创建资金曲线图（仅挂载一次，客户端动态加载 —— 同 price-chart 模式）
  useEffect(() => {
    let disposed = false;
    let chart: IChartApi | null = null;

    async function init() {
      const LWC = await import("lightweight-charts");
      if (disposed || !containerRef.current) return;
      const theme = readTheme();

      chart = LWC.createChart(containerRef.current, {
        layout: {
          background: { type: LWC.ColorType.Solid, color: "transparent" },
          textColor: theme.text,
          fontFamily: "var(--font-roboto-mono), monospace",
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.grid },
        timeScale: {
          borderColor: theme.grid,
          timeVisible: false,
          secondsVisible: false,
        },
        crosshair: { mode: LWC.CrosshairMode.Normal },
        autoSize: true,
      });

      // Baseline：以初始资金为基线，之上盈利（CN 红涨）、之下亏损（绿跌）
      const series = chart.addSeries(LWC.BaselineSeries, {
        baseValue: { type: "price", price: meta.initialCapital },
        topLineColor: theme.up,
        topFillColor1: `${theme.up}44`,
        topFillColor2: `${theme.up}11`,
        bottomLineColor: theme.down,
        bottomFillColor1: `${theme.down}11`,
        bottomFillColor2: `${theme.down}44`,
        lineWidth: 2,
        priceLineVisible: false,
      });

      chartRef.current = chart;
      seriesRef.current = series;
      setReady(true);
    }

    init();

    // 主题切换 → 重新取色
    const onThemeChange = () => {
      if (!chartRef.current || !seriesRef.current) return;
      const theme = readTheme();
      chartRef.current.applyOptions({
        layout: { textColor: theme.text },
        grid: {
          vertLines: { color: theme.grid },
          horzLines: { color: theme.grid },
        },
        rightPriceScale: { borderColor: theme.grid },
        timeScale: { borderColor: theme.grid },
      });
      seriesRef.current.applyOptions({
        topLineColor: theme.up,
        topFillColor1: `${theme.up}44`,
        topFillColor2: `${theme.up}11`,
        bottomLineColor: theme.down,
        bottomFillColor1: `${theme.down}11`,
        bottomFillColor2: `${theme.down}44`,
      });
    };
    window.addEventListener("terminal-theme-change", onThemeChange);

    return () => {
      disposed = true;
      window.removeEventListener("terminal-theme-change", onThemeChange);
      chart?.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2) 标的变化 → 重灌资金曲线
  useEffect(() => {
    if (!ready || !seriesRef.current) return;
    const data: BaselineData[] = result.equityCurve.map((p: EquityPoint) => ({
      time: Math.floor(p.time / 1000) as UTCTimestamp,
      value: p.equity,
    }));
    seriesRef.current.setData(data);
    seriesRef.current.applyOptions({
      baseValue: { type: "price", price: meta.initialCapital },
    });
    chartRef.current?.timeScale().fitContent();
  }, [ready, result, meta.initialCapital]);
  const netUp = metrics.netProfit >= 0;

  // 成交列表列：5 列。前 3 列文本/方向，后 3 列数值（标的右对齐 + tabular-nums）。
  // 方向 + 盈亏保留迁移前的 `value-up`/`value-down` 染色（D-004 转发主题变量），
  // 不引入任何红绿 hex 字面量。
  const tradeColumns = useMemo<ColumnDef<BacktestTrade>[]>(
    () => [
      {
        id: "time",
        header: "时间",
        cell: (info) => {
          const t = info.row.original;
          return (
            <>
              <span className="cell-symbol md-typescale-label-medium">{fmtDate(t.entryTime)}</span>
              <span className="cell-name md-typescale-body-small">
                至 {t.exitTime ? fmtDate(t.exitTime) : "持仓中"}
              </span>
            </>
          );
        },
      },
      {
        id: "side",
        header: "方向",
        cell: (info) => {
          const t = info.row.original;
          return (
            <span
              className={`md-typescale-label-medium ${t.side === "long" ? "value-up" : "value-down"}`}
            >
              {sideLabel(t.side)}
            </span>
          );
        },
      },
      {
        id: "price",
        header: "价格",
        meta: { numeric: true },
        cell: (info) => {
          const t = info.row.original;
          return (
            <>
              <span className="md-typescale-body-small">{fmtPrice(t.entryPrice)}</span>
              <span className="cell-name md-typescale-body-small">
                → {t.exitPrice != null ? fmtPrice(t.exitPrice) : "—"}
              </span>
            </>
          );
        },
      },
      {
        id: "qty",
        header: "数量",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.qty}</span>
        ),
      },
      {
        id: "pnl",
        header: "盈亏",
        meta: { numeric: true },
        cell: (info) => {
          const t = info.row.original;
          const win = (t.pnl ?? 0) >= 0;
          return (
            <span
              className={`num md-typescale-body-small ${win ? "value-up" : "value-down"}`}
            >
              <span>{fmtChange(t.pnl ?? 0)}</span>
              <span className="cell-pct">{fmtPct(t.pnlPct ?? 0)}</span>
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <PanelShell
      icon="query_stats"
      title={`策略回测 · ${quote.symbol}`}
      hint={meta.strategyName}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName="chart-body"
    >
      {/* (a) 绩效摘要 */}
      <div className="quote-strip">
        <dl className="quote-stats md-typescale-body-small">
          <div>
            <dt>总收益</dt>
            <dd className={netUp ? "value-up" : "value-down"}>
              {fmtChange(metrics.netProfit)} ({fmtPct(metrics.netProfitPct)})
            </dd>
          </div>
          <div>
            <dt>最大回撤</dt>
            <dd className="value-down">-{fmtPct(metrics.maxDrawdownPct).replace("+", "")}</dd>
          </div>
          <div>
            <dt>夏普</dt>
            <dd>{metrics.sharpe?.toFixed(2) ?? "—"}</dd>
          </div>
          <div>
            <dt>胜率</dt>
            <dd>{metrics.percentProfitable.toFixed(1)}%</dd>
          </div>
          <div>
            <dt>盈亏比</dt>
            <dd>{metrics.profitFactor.toFixed(2)}</dd>
          </div>
          <div>
            <dt>交易次数</dt>
            <dd>{metrics.totalTrades}</dd>
          </div>
        </dl>
      </div>

      {/* (b) 资金曲线 */}
      <PlotFrame
        title={
          <>
            <b>{quote.symbol}</b> · 资金曲线 · 1Y
          </>
        }
        className="chart-area"
        status="SYNTHETIC FIXTURE"
        legend={[{ label: "资金曲线", color: "var(--term-up)", marker: "area" }]}
        currentValue={{
          label: "最新资金",
          value:
            result.equityCurve.length > 0
              ? fmtPrice(result.equityCurve[result.equityCurve.length - 1].equity)
              : "—",
          tone: netUp ? "up" : "down",
        }}
        state={result.equityCurve.length === 0 ? "empty" : "partial"}
        stateDetail={result.equityCurve.length === 0 ? "尚未运行回测" : "当前为合成回测样本"}
      >
        <div
          ref={containerRef}
          className="tv-chart"
          role="img"
          aria-label={`${quote.name} 回测资金曲线`}
        />
      </PlotFrame>
      {/* (c) 成交列表 */}
      <div className="positions-scroll" style={{ maxHeight: "40%", flexShrink: 0 }}>
        <DataTable<BacktestTrade>
          columns={tradeColumns}
          rows={result.trades}
          dense
          caption={`${quote.symbol} 策略回测成交列表（合成数据）`}
          emptyLabel="暂无成交"
        />
      </div>
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const BACKTEST_SPEC: PanelSpec<"backtest"> = {
  type: "backtest",
  component: BacktestPanel,
  meta: {
    label: "策略回测",
    icon: "query_stats",
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["BT"],
  quoteBound: true,
  multiInstance: true,
  settings: [],
};
