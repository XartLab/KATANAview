"use client";

/**
 * 股息面板（移植自 OpenTerminalUI: portfolio/DividendTracker）
 *
 * PanelType: 'dividends'
 * PANEL_META 建议: dividends: { label: '股息', icon: 'payments', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: DIV: 'dividends'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useMemo } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { type Quote } from "@/lib/market-data";
import { generateDividends, type DividendRecord } from "@/lib/fundamentals-data";
import { useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { DataTable, type ColumnDef } from "../primitives";
import { isAShareSymbol } from "@/lib/dom-live-book";
import styles from "./dividends.module.css";
import type { PanelSpec } from "@/lib/panel-spec";

const TOOLTIP_STYLE = {
  background: "var(--md-sys-color-surface-container-high)",
  border: "1px solid var(--md-sys-color-outline-variant)",
  color: "var(--md-sys-color-on-surface)",
  borderRadius: 4,
  fontSize: 12,
} as const;

export function DividendsPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const theme = useTermTheme();
  // A 股门控：股息面板只对沪深北品种有语义。非 A 股品种显式「不适用」，
  // 不调用 generateDividends（避免用合成数据冒充真实派息历史）。
  const eligible = isAShareSymbol(quote.symbol);
  const data = useMemo(
    () => (eligible ? generateDividends(quote.symbol) : null),
    [eligible, quote.symbol],
  );
  const historyDesc = useMemo(() => (data ? [...data.history].reverse() : []), [data]);
  const latest = data ? data.history[data.history.length - 1] : null;

  const columns = useMemo<ColumnDef<DividendRecord>[]>(
    () => [
      {
        id: "year",
        header: "年度",
        cell: (info) => (
          <span className="cell-symbol md-typescale-label-medium">
            FY{String(info.row.original.year).slice(-2)}
          </span>
        ),
      },
      {
        id: "perShare",
        header: "每股派息(元)",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.perShare.toFixed(3)}</span>
        ),
      },
      {
        id: "yieldPct",
        header: "股息率",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small value-up">
            {info.row.original.yieldPct.toFixed(2)}%
          </span>
        ),
      },
      {
        id: "payoutRatio",
        header: "派息率",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">
            {info.row.original.payoutRatio.toFixed(1)}%
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <PanelShell
      icon="payments"
      title={`股息 · ${quote.symbol}`}
      hint={quote.name}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName="chart-body"
    >
      {/* 摘要 */}
      <div className="quote-strip">
        <dl className="quote-stats md-typescale-body-small">
          <div>
            <dt>5年累计派息</dt>
            <dd>{data ? `${data.totalPaidPerShare5y.toFixed(2)} 元/股` : "—"}</dd>
          </div>
          <div>
            <dt>5年平均股息率</dt>
            <dd className="value-up">{data ? `${data.avgYield5y.toFixed(2)}%` : "—"}</dd>
          </div>
          <div>
            <dt>最新派息率</dt>
            <dd>{latest ? `${latest.payoutRatio.toFixed(1)}%` : "—"}</dd>
          </div>
        </dl>
      </div>

      {!eligible ? (
        <div className="status-message" role="status">
          该品种非 A 股，股息面板不适用。
        </div>
      ) : (
        <>
          {/* 派息 + 股息率趋势（柱 + 线复合图） */}
          <div className={styles.chartBox}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={data!.history}
                margin={{ top: 8, right: 0, bottom: 0, left: -14 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
                <XAxis
                  dataKey="year"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: theme.text, fontSize: 10 }}
                />
                <YAxis
                  yAxisId="amount"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: theme.text, fontSize: 10 }}
                />
                <YAxis
                  yAxisId="yield"
                  orientation="right"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: theme.text, fontSize: 10 }}
                  unit="%"
                  width={36}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  labelStyle={{ color: "var(--md-sys-color-on-surface-variant)" }}
                  cursor={{ fill: "transparent" }}
                />
                <Bar
                  yAxisId="amount"
                  dataKey="perShare"
                  name="每股派息(元)"
                  fill={theme.seriesAccent}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={26}
                />
                <Line
                  yAxisId="yield"
                  type="monotone"
                  dataKey="yieldPct"
                  name="股息率(%)"
                  stroke={theme.up}
                  strokeWidth={2}
                  dot={{ r: 3, fill: theme.up, strokeWidth: 0 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* 历史派息表 */}
          <div className="positions-scroll">
            <DataTable<DividendRecord>
              columns={columns}
              rows={historyDesc}
              dense
              caption={`${quote.symbol} 历史派息`}
              emptyLabel="暂无派息记录"
            />
          </div>
        </>
      )}
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const DIVIDENDS_SPEC: PanelSpec<"dividends"> = {
  type: "dividends",
  component: DividendsPanel,
  meta: {
    label: "股息",
    icon: "payments",
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["DIV"],
  quoteBound: true,
  multiInstance: true,
  settings: [],
};
