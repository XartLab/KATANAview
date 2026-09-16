"use client";

// PanelType: 'fx'
// PANEL_META: { label: '外汇监控', icon: 'currency_exchange', w: 5, h: 10, minW: 4, minH: 7 }
// command: 'FX'
// category: 行情
// Symbol-free — cross rates matrix + central bank policy table.

import { useMemo, useState } from "react";
import {
  FX_CURRENCIES,
  generateCentralBanks,
  generateFxMatrix,
  type CentralBank,
} from "@/lib/quant-data";
import { PanelShell } from "../panel-shell";
import styles from "./fx-monitor.module.css";
import type { PanelSpec } from "@/lib/panel-spec";
import { DataTable, type ColumnDef } from "../primitives";

type TabKey = "cross" | "banks";

const TABS: { key: TabKey; label: string }[] = [
  { key: "cross", label: "交叉汇率" },
  { key: "banks", label: "央行" },
];

function rateFmt(v: number): string {
  if (v >= 100) return v.toFixed(2);
  if (v >= 10) return v.toFixed(3);
  return v.toFixed(4);
}
export function FxMonitorPanel({ onClose }: { onClose?: () => void }) {
  const [tab, setTab] = useState<TabKey>("cross");

  const [selected, setSelected] = useState<string | null>(null);
  const matrix = useMemo(() => generateFxMatrix(), []);
  const banks = useMemo<CentralBank[]>(() => generateCentralBanks(), []);

  // 交叉汇率矩阵：每行 = 一个基准货币，每列 = 一个目标货币。DataTable 的列定义
  // 在 useMemo 内构造一次，列 id = 货币代码，cell 通过 info.column.id 取目标货币；
  // 数据由 matrix[baseIdx] 取整行 rates。selected 高亮走 cell className，
  // 不使用 selectedKey（selectedKey 是 row 级别，无法表达 (base, quote) 二维命中）。
  type RateRow = { base: string; rates: number[] };
  const rateRows = useMemo<RateRow[]>(
    () => FX_CURRENCIES.map((base, i) => ({ base, rates: matrix[i] })),
    [matrix],
  );
  const rateColumns = useMemo<ColumnDef<RateRow>[]>(
    () => [
      {
        id: "base",
        header: "基准",
        cell: (info) => <span className="md-typescale-label-medium">{info.row.original.base}</span>,
      },
      ...FX_CURRENCIES.map<ColumnDef<RateRow>>((quote) => ({
        id: quote,
        header: quote,
        meta: { numeric: true },
        cell: (info) => {
          const base = info.row.original.base;
          const i = FX_CURRENCIES.indexOf(quote);
          const diagonal = base === quote;
          const value = info.row.original.rates[i];
          const pair = `${base}/${quote}`;
          const isSelected = selected === pair;
          return (
            <button
              type="button"
              disabled={diagonal}
              className={`${styles.rateCell} ${diagonal ? styles.rateCellDiag : ""} ${
                isSelected ? styles.rateCellActive : ""
              } md-typescale-body-small`}
              onClick={() => setSelected(pair)}
            >
              {diagonal ? "1.0000" : rateFmt(value)}
            </button>
          );
        },
      })),
    ],
    [selected],
  );

  // 央行表列：4 列。bps / 临近议息日的方向语义由 value-up/value-down 转发
  // --term-up/--term-down（D-004），不引入红绿 hex 字面量。
  const bankColumns = useMemo<ColumnDef<CentralBank>[]>(
    () => [
      {
        id: "bank",
        header: "央行",
        cell: (info) => {
          const b = info.row.original;
          return (
            <>
              <span className="cell-symbol md-typescale-label-medium">{b.bank}</span>
              <span className="cell-name md-typescale-body-small">{b.currency}</span>
            </>
          );
        },
      },
      {
        id: "rate",
        header: "利率",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.rate.toFixed(2)}%</span>
        ),
      },
      {
        id: "lastAction",
        header: "最近行动",
        cell: (info) => {
          const b = info.row.original;
          return (
            <>
              <span className="md-typescale-body-small">{b.lastAction}</span>
              {b.lastChangeBps !== 0 && (
                <span
                  className={`${styles.bpsTag} ${b.lastChangeBps > 0 ? "value-up" : "value-down"}`}
                >
                  {b.lastChangeBps > 0 ? "+" : ""}
                  {b.lastChangeBps}bp
                </span>
              )}
            </>
          );
        },
      },
      {
        id: "nextMeeting",
        header: "下次议息",
        cell: (info) => {
          const b = info.row.original;
          return (
            <>
              <span className={`md-typescale-body-small ${b.daysUntil <= 7 ? "value-down" : ""}`}>
                {b.nextMeeting}
              </span>
              <span className="cell-name">{b.daysUntil}天后</span>
            </>
          );
        },
      },
    ],
    [],
  );

  return (
    <PanelShell
      icon="currency_exchange"
      title="外汇监控"
      hint={selected ?? "主要货币对"}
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

      {tab === "cross" && (
        <div className={styles.scroll}>
          <DataTable<RateRow>
            columns={rateColumns}
            rows={rateRows}
            dense
            caption="主要货币对交叉汇率矩阵（合成数据）"
            emptyLabel="暂无汇率数据"
            getRowKey={(row) => row.base}
          />
        </div>
      )}

      {tab === "banks" && (
        <div className={styles.scroll}>
          <DataTable<CentralBank>
            columns={bankColumns}
            rows={banks}
            dense
            caption="主要央行政策与议息日程（合成数据）"
            emptyLabel="暂无央行数据"
            getRowKey={(row) => row.bank}
          />
        </div>
      )}
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FX_MONITOR_SPEC: PanelSpec<"fx"> = {
  type: "fx",
  component: FxMonitorPanel,
  meta: {
    label: "外汇监控",
    icon: "currency_exchange",
    w: 5,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: "HOT", transport: "kd-feed", mode: "FIXTURE" },
  },
  commands: ["FX"],
  quoteBound: false,
  multiInstance: false,
  settings: [],
};
