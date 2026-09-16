"use client";

// PanelType: 'portanalytics'
// PANEL_META: { label: '组合分析', icon: 'donut_large', w: 6, h: 12, minW: 5, minH: 8 }
// command: 'PORTA'  (NOTE: 'PORT' is already taken by the existing 'order' panel — integrator should
//                     wire this under a non-colliding command such as 'PORTA' / 'PFOLIO'.)
// category: 交易
// Symbol-free — fake portfolio sourced from INITIAL_POSITIONS in lib/terminal-data.ts.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { INITIAL_POSITIONS } from "@/lib/terminal-data";
import {
  generateAttribution,
  generateBenchmarkOverlay,
  generatePortfolioAllocation,
  generateRiskMetrics,
  type AllocationSlice,
  type AttributionRow,
  type BenchmarkPoint,
  type RiskMetrics,
} from "@/lib/quant-data";
import { useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { DataTable, type ColumnDef } from "../primitives";
import { PlotFrame } from "../plot-frame";
import styles from "./portfolio-analytics.module.css";
import type { PanelSpec } from "@/lib/panel-spec";

type TabKey = "allocation" | "risk" | "benchmark" | "attribution";

const TABS: { key: TabKey; label: string }[] = [
  { key: "allocation", label: "配置" },
  { key: "risk", label: "风险" },
  { key: "benchmark", label: "对比基准" },
  { key: "attribution", label: "归因" },
];

const SLICE_COLORS = ["#5aa9ff", "#00c176", "#fbbf24", "#ef4444", "#9b59b6", "#1abc9c"];

export function PortfolioAnalyticsPanel({ onClose }: { onClose?: () => void }) {
  const [tab, setTab] = useState<TabKey>("allocation");
  const allocation = useMemo<AllocationSlice[]>(() => generatePortfolioAllocation(), []);
  const risk = useMemo<RiskMetrics>(() => generateRiskMetrics(), []);
  const benchmark = useMemo<BenchmarkPoint[]>(() => generateBenchmarkOverlay(), []);
  const attribution = useMemo<AttributionRow[]>(() => generateAttribution(), []);

  // 板块配置表列定义：sector 用 chip + 板块色，pct/value/pnlPct 均为数值列右对齐
  // pnlPct 维持迁移前的 value-up/value-down 涨跌染色（D-004：--term-up/--term-down 转发）
  const allocationColumns = useMemo<ColumnDef<AllocationSlice>[]>(
    () => [
      {
        id: "sector",
        header: "板块",
        cell: (info) => {
          const idx = allocation.findIndex((r) => r.sector === info.row.original.sector);
          const color = SLICE_COLORS[(idx >= 0 ? idx : 0) % SLICE_COLORS.length];
          return (
            <span className="signal-badge" style={{ background: `${color}33`, color }}>
              {info.row.original.sector}
            </span>
          );
        },
      },
      {
        id: "pct",
        header: "占比",
        meta: { numeric: true },
        cell: (info) => (
          <span className="num md-typescale-body-small">{info.row.original.pct.toFixed(1)}%</span>
        ),
      },
      {
        id: "value",
        header: "市值",
        meta: { numeric: true },
        cell: (info) => (
          <span className="num md-typescale-body-small">
            {info.row.original.value.toLocaleString("en-US")}
          </span>
        ),
      },
      {
        id: "pnlPct",
        header: "盈亏%",
        meta: { numeric: true },
        cell: (info) => {
          const pnl = info.row.original.pnlPct;
          const tone = pnl >= 0 ? "value-up" : "value-down";
          return (
            <span className={`num md-typescale-body-small ${tone}`}>
              {pnl >= 0 ? "+" : ""}
              {pnl.toFixed(2)}%
            </span>
          );
        },
      },
    ],
    [allocation],
  );

  // useTermTheme 监听 terminal-theme-change，切主题即时重取（原渲染期快照不会刷新）
  const { grid, text, up } = useTermTheme();
  const tooltipStyle = {
    background: "var(--md-sys-color-surface-container-high)",
    border: `1px solid ${grid}`,
    fontSize: 12,
  };

  const totalValue = INITIAL_POSITIONS.reduce((a, p) => a + p.qty * p.avgCost, 0);
  const latestBenchmark = benchmark.length > 0 ? benchmark[benchmark.length - 1] : null;
  const totalAttribution = attribution.reduce((acc, row) => acc + row.total, 0);

  return (
    <PanelShell
      icon="donut_large"
      title="组合分析"
      hint={`总市值 ${totalValue.toLocaleString("en-US", { maximumFractionDigits: 0 })}`}
      status="PAPER · SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className="screener-filters no-drag">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${tab === t.key ? "chip-active" : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "allocation" && (
        <>
          <div className="chart-area" style={{ flex: "0 0 55%" }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocation}
                  dataKey="value"
                  nameKey="sector"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={84}
                  paddingAngle={2}
                  stroke="var(--md-sys-color-surface)"
                  strokeWidth={1.5}
                >
                  {allocation.map((row, idx) => (
                    <Cell key={row.sector} fill={SLICE_COLORS[idx % SLICE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(value: unknown, _name: unknown, item: unknown) => {
                    const p = (item as { payload?: { pct?: number; pnlPct?: number } } | undefined)
                      ?.payload;
                    const num = Number(value ?? 0);
                    return [
                      `${num.toLocaleString("en-US")} (${(p?.pct ?? 0).toFixed(1)}%) · P&L ${(p?.pnlPct ?? 0).toFixed(2)}%`,
                      "",
                    ];
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="positions-scroll">
            <DataTable<AllocationSlice>
              columns={allocationColumns}
              rows={allocation}
              dense
              caption="组合板块配置"
              emptyLabel="尚无板块配置数据"
            />
          </div>
        </>
      )}

      {tab === "risk" && (
        <div className={styles.riskCards}>
          {[
            { label: "夏普比率", value: risk.sharpe.toFixed(2) },
            { label: "索提诺比率", value: risk.sortino.toFixed(2) },
            { label: "最大回撤", value: `${risk.maxDrawdownPct.toFixed(2)}%`, down: true },
            { label: "Beta", value: risk.beta.toFixed(2) },
            {
              label: "Alpha",
              value: `${risk.alphaPct >= 0 ? "+" : ""}${risk.alphaPct.toFixed(2)}%`,
              tone: risk.alphaPct >= 0,
            },
            { label: "VaR (95%)", value: `${risk.var95Pct.toFixed(2)}%`, down: true },
            { label: "年化波动率", value: `${risk.volatilityPct.toFixed(2)}%` },
          ].map((c) => (
            <div className={styles.riskCard} key={c.label}>
              <span className={`${styles.riskCardLabel} md-typescale-label-small`}>{c.label}</span>
              <span
                className={`${styles.riskCardValue} md-typescale-title-medium ${
                  c.down
                    ? "value-down"
                    : c.tone === true
                      ? "value-up"
                      : c.tone === false
                        ? "value-down"
                        : ""
                }`}
              >
                {c.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {tab === "benchmark" && (
        <div className="chart-area">
          <PlotFrame
            title="组合 vs 基准 · 累计收益"
            legend={[
              { label: "组合", color: up, marker: "line" },
              { label: "基准 (SPX)", color: text, marker: "line" },
            ]}
            currentValue={
              latestBenchmark
                ? {
                    label: "组合累计",
                    value: `${latestBenchmark.portfolio >= 0 ? "+" : ""}${latestBenchmark.portfolio.toFixed(2)}%`,
                    tone:
                      latestBenchmark.portfolio > 0
                        ? "up"
                        : latestBenchmark.portfolio < 0
                          ? "down"
                          : "flat",
                  }
                : undefined
            }
            state={benchmark.length === 0 ? "empty" : "ready"}
            stateDetail={
              benchmark.length === 0
                ? "尚未生成基准叠加序列（generateBenchmarkOverlay 返回空数组）"
                : undefined
            }
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={benchmark} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
                <CartesianGrid stroke={grid} strokeDasharray="3 3" />
                <XAxis dataKey="t" hide />
                <YAxis
                  tick={{ fill: text, fontSize: 10 }}
                  tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}%`}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: text }} />
                <Line
                  type="monotone"
                  dataKey="portfolio"
                  name="组合"
                  stroke={up}
                  dot={false}
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="benchmark"
                  name="基准 (SPX)"
                  stroke={text}
                  dot={false}
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          </PlotFrame>
        </div>
      )}

      {tab === "attribution" && (
        <div className="chart-area">
          <PlotFrame
            title="Brinson 归因 · 配置/选股/交互"
            legend={[
              { label: "配置贡献", color: "#5aa9ff", marker: "bar" },
              { label: "选股贡献", color: up, marker: "bar" },
              { label: "交互贡献", color: "#fbbf24", marker: "bar" },
            ]}
            currentValue={
              attribution.length > 0
                ? {
                    label: "总归因",
                    value: `${totalAttribution >= 0 ? "+" : ""}${totalAttribution.toFixed(2)}%`,
                    tone: totalAttribution > 0 ? "up" : totalAttribution < 0 ? "down" : "flat",
                  }
                : undefined
            }
            state={attribution.length === 0 ? "empty" : "ready"}
            stateDetail={
              attribution.length === 0
                ? "尚未生成 Brinson 归因序列（generateAttribution 返回空数组）"
                : undefined
            }
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={attribution} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
                <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="sector" tick={{ fill: text, fontSize: 10 }} />
                <YAxis
                  tick={{ fill: text, fontSize: 10 }}
                  tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}%`}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: text }} />
                <Bar dataKey="allocation" name="配置贡献" stackId="attr" fill="#5aa9ff" />
                <Bar dataKey="selection" name="选股贡献" stackId="attr" fill={up} />
                <Bar dataKey="interaction" name="交互贡献" stackId="attr" fill="#fbbf24" />
              </BarChart>
            </ResponsiveContainer>
          </PlotFrame>
        </div>
      )}
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const PORTFOLIO_ANALYTICS_SPEC: PanelSpec<"portanalytics"> = {
  type: "portanalytics",
  component: PortfolioAnalyticsPanel,
  meta: {
    label: "组合分析",
    icon: "donut_large",
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["PORTA"],
  quoteBound: false,
  multiInstance: false,
  settings: [],
};
