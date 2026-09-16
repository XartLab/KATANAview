"use client";

// PanelType: 'optanalytics'
// PANEL_META: { label: '期权分析', icon: 'finance', w: 6, h: 12, minW: 5, minH: 8 }
// command: 'OPTA'
// category: 分析
// Quote-bound — requires `quote` prop.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtPrice, type Quote } from "@/lib/market-data";
import {
  generateGreeks,
  generateIvSmile,
  generateOiProfile,
  generateTermStructure,
  type GreekRow,
} from "@/lib/quant-data";
import { useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { PlotFrame } from "../plot-frame";
import styles from "./options-analytics.module.css";
import type { PanelSpec } from "@/lib/panel-spec";
import { DataTable, type ColumnDef } from "../primitives";

type TabKey = "greeks" | "iv" | "oi" | "term";

const TABS: { key: TabKey; label: string }[] = [
  { key: "greeks", label: "希腊值" },
  { key: "iv", label: "IV微笑" },
  { key: "oi", label: "持仓量" },
  { key: "term", label: "期限结构" },
];

function greekTone(v: number, scale: number): string {
  const abs = Math.min(Math.abs(v) / scale, 1);
  const alpha = (0.1 + abs * 0.35).toFixed(2);
  // D-004：方向色恒由 --role-direction-up/-down 转发主题变量；与 DataTable 的
  // hover/selected 状态层叠时，状态层在上（本表格 td 上盖 --role-state-hover /
  // --role-selected-indicator 边线），底色仍在下层不会互相掩盖到不可辨认。
  return v >= 0
    ? `color-mix(in srgb, var(--role-direction-up) ${Math.round(Number(alpha) * 100)}%, transparent)`
    : `color-mix(in srgb, var(--role-direction-down) ${Math.round(Number(alpha) * 100)}%, transparent)`;
}

export function OptionsAnalyticsPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const [tab, setTab] = useState<TabKey>("greeks");

  const greeks = useMemo(
    () => generateGreeks(quote.symbol, quote.price),
    [quote.symbol, quote.price],
  );
  const ivSmile = useMemo(
    () => generateIvSmile(quote.symbol, quote.price),
    [quote.symbol, quote.price],
  );
  const oiProfile = useMemo(
    () => generateOiProfile(quote.symbol, quote.price),
    [quote.symbol, quote.price],
  );
  const termStructure = useMemo(
    () => generateTermStructure(quote.symbol, quote.price),
    [quote.symbol, quote.price],
  );

  // 三个面板各自的“关键标量”，用于 PlotFrame 右缘 currentValue。
  // atmIv：取 IV 微笑中点（ATM）处的看涨/看跌 IV 平均，作为现 IV；非方向量，tone=flat。
  const atmIv = useMemo(() => {
    if (ivSmile.length === 0) return null;
    const mid = ivSmile[Math.floor(ivSmile.length / 2)];
    return +((mid.callIv + mid.putIv) / 2).toFixed(2);
  }, [ivSmile]);
  // 最大痛点：取 callOi+putOi 之和最大的行权价；非方向量，tone=flat。
  const maxPainStrike = useMemo(() => {
    if (oiProfile.length === 0) return null;
    let best = oiProfile[0];
    for (const row of oiProfile) {
      if (row.callOi + row.putOi > best.callOi + best.putOi) best = row;
    }
    return best.strike;
  }, [oiProfile]);
  // 近月基差：期限结构第一档 basisPct，正负即方向，tone=up/down/flat。
  const frontBasisPct = useMemo(() => {
    if (termStructure.length === 0) return null;
    return termStructure[0].basisPct;
  }, [termStructure]);

  // 涨跌语义恒定：up=--term-up / down=--term-down，红绿由主题决定；
  // useTermTheme 监听 terminal-theme-change，切主题即时重取（修复此前
  // 渲染期一次性快照导致切主题后红绿反接观感的 bug）。
  const { grid, text, up, down } = useTermTheme();
  const tooltipStyle = {
    background: "var(--md-sys-color-surface-container-high)",
    border: `1px solid ${grid}`,
    fontSize: 12,
  };

  // 希腊值表列：6 列（行权价 + 5 个希腊字母）。每列的 cell 单独叠一层 color-mix
  // 底色（greekTone）；DataTable 的 hover/selected 状态层只覆盖 <td> 而不进入 cell
  // 内部的内容层，因此两者层叠时：数据底色 → 内容文字 → 状态层，互不掩盖。
  const greekColumns = useMemo<ColumnDef<GreekRow>[]>(
    () => [
      {
        id: "strike",
        header: "行权价",
        meta: { numeric: true },
        cell: (info) => (
          <span className={`${styles.strikeCol} md-typescale-label-medium`}>
            {fmtPrice(info.row.original.strike)}
          </span>
        ),
      },
      {
        id: "delta",
        header: "Delta",
        meta: { numeric: true },
        cell: (info) => (
          <span
            className="md-typescale-body-small"
            style={{ background: greekTone(info.row.original.delta, 1) }}
          >
            {info.row.original.delta.toFixed(4)}
          </span>
        ),
      },
      {
        id: "gamma",
        header: "Gamma",
        meta: { numeric: true },
        cell: (info) => (
          <span
            className="md-typescale-body-small"
            style={{ background: greekTone(info.row.original.gamma, 0.05) }}
          >
            {info.row.original.gamma.toFixed(4)}
          </span>
        ),
      },
      {
        id: "theta",
        header: "Theta",
        meta: { numeric: true },
        cell: (info) => (
          <span
            className="md-typescale-body-small"
            style={{ background: greekTone(info.row.original.theta, 0.5) }}
          >
            {info.row.original.theta.toFixed(4)}
          </span>
        ),
      },
      {
        id: "vega",
        header: "Vega",
        meta: { numeric: true },
        cell: (info) => (
          <span
            className="md-typescale-body-small"
            style={{ background: greekTone(info.row.original.vega, 1) }}
          >
            {info.row.original.vega.toFixed(4)}
          </span>
        ),
      },
      {
        id: "rho",
        header: "Rho",
        meta: { numeric: true },
        cell: (info) => (
          <span
            className="md-typescale-body-small"
            style={{ background: greekTone(info.row.original.rho, 0.5) }}
          >
            {info.row.original.rho.toFixed(4)}
          </span>
        ),
      },
    ],
    [],
  );
  return (
    <PanelShell
      icon="finance"
      title={`期权分析 · ${quote.symbol}`}
      hint="21DTE"
      status="SYNTHETIC FIXTURE"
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
      {tab === "greeks" && (
        <div className="options-scroll">
          <DataTable<GreekRow>
            columns={greekColumns}
            rows={greeks}
            dense
            caption={`${quote.symbol} 21DTE 希腊值（合成数据）`}
            emptyLabel="暂无希腊值"
            getRowKey={(row) => String(row.strike)}
            getRowClassName={(row) => (row.strike < quote.price ? styles.optItm : undefined)}
          />
        </div>
      )}

      {tab === "iv" && (
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 隐含波动率微笑
            </>
          }
          legend={[
            { label: "看涨 IV", color: up, marker: "line" },
            { label: "看跌 IV", color: down, marker: "line" },
          ]}
          currentValue={
            atmIv !== null
              ? { label: "ATM IV", value: `${atmIv.toFixed(2)}%`, tone: "flat" }
              : undefined
          }
          state={ivSmile.length === 0 ? "empty" : "ready"}
          stateDetail={ivSmile.length === 0 ? "隐含波动率样本为空" : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={ivSmile} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" />
              <XAxis
                dataKey="strike"
                tick={{ fill: text, fontSize: 10 }}
                tickFormatter={(v: number) => fmtPrice(v)}
              />
              <YAxis
                tick={{ fill: text, fontSize: 10 }}
                tickFormatter={(v: number) => `${v.toFixed(0)}%`}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}%`}
                labelFormatter={(v: unknown) => `行权价 ${fmtPrice(Number(v ?? 0))}`}
              />
              <ReferenceLine
                x={quote.price}
                stroke="#f59e0b"
                strokeDasharray="5 5"
                label={{ value: "现价", fill: "#f59e0b", fontSize: 10 }}
              />
              <Line
                type="monotone"
                dataKey="callIv"
                name="看涨 IV"
                stroke={up}
                dot={false}
                strokeWidth={2}
              />
              <Line
                type="monotone"
                dataKey="putIv"
                name="看跌 IV"
                stroke={down}
                dot={false}
                strokeWidth={2}
              />
            </LineChart>
          </ResponsiveContainer>
        </PlotFrame>
      )}
      {tab === "oi" && (
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 持仓量分布
            </>
          }
          legend={[
            { label: "看涨持仓", color: up, marker: "bar" },
            { label: "看跌持仓", color: down, marker: "bar" },
          ]}
          currentValue={
            maxPainStrike !== null
              ? { label: "最大痛点", value: fmtPrice(maxPainStrike), tone: "flat" }
              : undefined
          }
          state={oiProfile.length === 0 ? "empty" : "ready"}
          stateDetail={oiProfile.length === 0 ? "持仓量样本为空" : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={oiProfile} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="strike"
                tick={{ fill: text, fontSize: 10 }}
                tickFormatter={(v: number) => fmtPrice(v)}
              />
              <YAxis tick={{ fill: text, fontSize: 10 }} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(v: unknown) => `行权价 ${fmtPrice(Number(v ?? 0))}`}
              />
              <ReferenceLine
                x={quote.price}
                stroke="#f59e0b"
                strokeDasharray="5 5"
                label={{ value: "现价", fill: "#f59e0b", fontSize: 10 }}
              />
              <Bar dataKey="callOi" name="看涨持仓" fill={up} radius={[2, 2, 0, 0]} />
              <Bar dataKey="putOi" name="看跌持仓" fill={down} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </PlotFrame>
      )}

      {tab === "term" && (
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 期货期限结构
            </>
          }
          legend={[{ label: "期货价", color: "#60a5fa", marker: "line" }]}
          currentValue={
            frontBasisPct !== null
              ? {
                  label: "近月基差",
                  value: `${frontBasisPct > 0 ? "+" : ""}${frontBasisPct.toFixed(2)}%`,
                  tone: frontBasisPct > 0 ? "up" : frontBasisPct < 0 ? "down" : "flat",
                }
              : undefined
          }
          state={termStructure.length === 0 ? "empty" : "ready"}
          stateDetail={termStructure.length === 0 ? "期限结构样本为空" : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={termStructure} margin={{ top: 24, right: 30, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" />
              <XAxis dataKey="expiry" tick={{ fill: text, fontSize: 10 }} />
              <YAxis tick={{ fill: text, fontSize: 10 }} domain={["auto", "auto"]} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: unknown, name: unknown) => {
                  const num = Number(v ?? 0);
                  return [
                    name === "price" ? fmtPrice(num) : `${num.toFixed(2)}%`,
                    name === "price" ? "期货价" : "基差%",
                  ];
                }}
              />
              <ReferenceLine
                y={quote.price}
                stroke="#f59e0b"
                strokeDasharray="8 4"
                label={{
                  value: `现价 ${fmtPrice(quote.price)}`,
                  fill: "#f59e0b",
                  fontSize: 10,
                  position: "right",
                }}
              />
              <Line
                type="monotone"
                dataKey="price"
                name="期货价"
                stroke="#60a5fa"
                strokeWidth={2}
                dot={{ fill: "#60a5fa", r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </PlotFrame>
      )}
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const OPTIONS_ANALYTICS_SPEC: PanelSpec<"optanalytics"> = {
  type: "optanalytics",
  component: OptionsAnalyticsPanel,
  meta: {
    label: "期权分析",
    icon: "finance",
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["OPTA"],
  quoteBound: true,
  multiInstance: true,
  settings: [],
};
