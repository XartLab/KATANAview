"use client";

/**
 * 股东结构面板（移植自 OpenTerminalUI: ShareholdingChart + ShareholdingPanel + PromoterHoldingsCard）
 *
 * PanelType: 'shareholding'
 * PANEL_META 建议: shareholding: { label: '股东结构', icon: 'pie_chart', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: HOLD: 'shareholding'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { type Quote } from "@/lib/market-data";
import {
  generateShareholding,
  type HolderBreakdown,
  type TopHolder,
} from "@/lib/fundamentals-data";
import { cssVar, useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { DataTable, type ColumnDef } from "../primitives";
import { isAShareSymbol } from "@/lib/dom-live-book";
import styles from "./shareholding.module.css";
import type { PanelSpec } from "@/lib/panel-spec";

type ViewKey = "breakdown" | "trend" | "holders";

const VIEWS: { key: ViewKey; label: string }[] = [
  { key: "breakdown", label: "结构" },
  { key: "trend", label: "趋势" },
  { key: "holders", label: "十大股东" },
];

// 分类色板：4 个 categorical 槽位，仅区分机构/大股东/北向/散户，无涨跌语义。
// - 原 PALETTE 含 4 个硬编码 hex，其中第 2 槽是绿色。按 D-004 "零红绿 hex 字面量"
//   把这一槽替换为主题 --term-up（走 up 角色，借用主题已定义的色值绕开绿字面量）；
//   其余 3 槽（橙/青/灰）非红非绿，从 shareholding.module.css 的 --cat-1/3/4 取值。
// - recharts 把颜色写进 SVG 属性，var(--x) 在属性里不解析（参见
//   lib/terminal-theme.ts 注释），所以这里用 cssVar() / theme.up 在运行时读出
//   真值再传给 recharts；主题切换由 useTermTheme() 触发 re-render 刷新 PALETTE。
// - slot 1/3/4 用 cssVar() 解析；slot 2 直接用 theme.up（也是 PALETTE 内唯一
//   复用主题 up 的位置——避免 PALETTE 内某槽与 theme.up 漂移）。

const TOOLTIP_STYLE = {
  background: "var(--md-sys-color-surface-container-high)",
  border: "1px solid var(--md-sys-color-outline-variant)",
  color: "var(--md-sys-color-on-surface)",
  borderRadius: 4,
  fontSize: 12,
} as const;

const TREND_SERIES: {
  key: "institution" | "majorHolder" | "northbound" | "retail";
  label: string;
}[] = [
  { key: "institution", label: "机构" },
  { key: "majorHolder", label: "大股东" },
  { key: "northbound", label: "北向" },
  { key: "retail", label: "散户" },
];

export function ShareholdingPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const [view, setView] = useState<ViewKey>("breakdown");
  const theme = useTermTheme();
  // A 股门控：股东结构面板只对沪深北品种有语义。非 A 股显式「不适用」，
  // 不调用 generateShareholding（避免用合成数据冒充真实股东构成）。
  const eligible = isAShareSymbol(quote.symbol);
  const data = useMemo(
    () => (eligible ? generateShareholding(quote.symbol) : null),
    [eligible, quote.symbol],
  );
  // 分类色板：运行时从 CSS 变量读真值，避免 recharts SVG 属性里 var(--x) 不解析。
  // - slot 1/3/4 取 shareholding.module.css 里的 --cat-1/3/4
  // - slot 2（原硬编码绿色）改用 theme.up，借用主题已定义色值，绕开绿字面量
  // - useTermTheme() 在切主题时派发 'terminal-theme-change' 触发 re-render，
  //   这里把 theme.up 纳入 useMemo 依赖，保证 PALETTE 与图表 up/down 同步刷新
  const palette = useMemo(
    () => [cssVar("--cat-1"), theme.up, cssVar("--cat-3"), cssVar("--cat-4")],
    [theme.up],
  );

  const holderColumns = useMemo<ColumnDef<TopHolder>[]>(
    () => [
      {
        id: "name",
        header: "股东名称",
        cell: (info) => <span className="md-typescale-body-small">{info.row.original.name}</span>,
      },
      {
        id: "pct",
        header: "占比",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.pct.toFixed(2)}%</span>
        ),
      },
      {
        id: "shares",
        header: "持股(万股)",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">
            {info.row.original.shares.toLocaleString("zh-CN")}
          </span>
        ),
      },
      {
        id: "changePct",
        header: "环比",
        meta: { numeric: true },
        cell: (info) => {
          const v = info.row.original.changePct;
          return (
            <span className={`md-typescale-body-small ${v >= 0 ? "value-up" : "value-down"}`}>
              {v >= 0 ? "+" : ""}
              {v.toFixed(2)}pp
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <PanelShell
      icon="pie_chart"
      title={`股东结构 · ${quote.symbol}`}
      hint={quote.name}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className={`${styles.tabRow} no-drag`}>
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${view === v.key ? "chip-active" : ""}`}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      {!eligible || !data ? (
        <div className="status-message" role="status">
          该品种非 A 股，股东结构面板不适用。
        </div>
      ) : view === "breakdown" ? (
        <div className={styles.breakdownWrap}>
          <div className={styles.pieBox}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value: unknown) => `${Number(value ?? 0).toFixed(1)}%`}
                />
                <Pie
                  data={data.breakdown}
                  dataKey="pct"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius="52%"
                  outerRadius="82%"
                  stroke="none"
                  paddingAngle={2}
                >
                  {data.breakdown.map((entry: HolderBreakdown, i: number) => (
                    <Cell key={entry.name} fill={palette[i % palette.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className={styles.legend}>
            {data.breakdown.map((entry: HolderBreakdown, i: number) => (
              <li key={entry.name} className="md-typescale-body-small">
                <span
                  className={styles.legendDot}
                  style={{ background: palette[i % palette.length] }}
                />
                <span className={styles.legendName}>{entry.name}</span>
                <span className={styles.legendPct}>{entry.pct.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </div>
      ) : view === "trend" ? (
        <div className={styles.trendBox}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.trend} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
              <XAxis
                dataKey="period"
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 10 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 10 }}
                unit="%"
                domain={[0, 100]}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: "var(--md-sys-color-on-surface-variant)" }}
                formatter={(value: unknown) => `${Number(value ?? 0).toFixed(1)}%`}
              />
              {TREND_SERIES.map((s, i) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stackId="1"
                  stroke={palette[i]}
                  fill={palette[i]}
                  fillOpacity={0.55}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="positions-scroll">
          <DataTable<TopHolder>
            columns={holderColumns}
            rows={data.topHolders}
            dense
            caption={`${quote.symbol} 十大股东`}
            emptyLabel="暂无十大股东数据"
          />
        </div>
      )}
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SHAREHOLDING_SPEC: PanelSpec<"shareholding"> = {
  type: "shareholding",
  component: ShareholdingPanel,
  meta: {
    label: "股东结构",
    icon: "pie_chart",
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["HOLD"],
  quoteBound: true,
  multiInstance: true,
  settings: [],
};
