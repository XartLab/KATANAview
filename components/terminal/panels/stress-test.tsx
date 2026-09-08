"use client";

// PanelType: 'stresstest'
// PANEL_META: { label: '压力测试', icon: 'warning', w: 5, h: 10, minW: 4, minH: 7 }
// command: 'STRESS'
// category: 交易
// Symbol-free — stresses the fake portfolio from INITIAL_POSITIONS.

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { generateStressImpact, STRESS_SCENARIOS } from "@/lib/quant-data";
import type { StressHoldingImpact, StressResult } from "@/lib/quant-data";
import { useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { PlotFrame } from "../plot-frame";
import styles from "./stress-test.module.css";
import type { PanelSpec } from "@/lib/panel-spec";

const SEVERITY_LABEL: Record<string, string> = {
  medium: "中度",
  high: "高度",
  extreme: "极端",
};

export function StressTestPanel({ onClose }: { onClose?: () => void }) {
  const [scenarioId, setScenarioId] = useState(STRESS_SCENARIOS[0].id);
  const result = useMemo<StressResult>(() => generateStressImpact(scenarioId), [scenarioId]);

  // useTermTheme 监听 terminal-theme-change，切主题即时重取（原渲染期快照不会刷新）
  const { grid, text, up, down } = useTermTheme();

  return (
    <PanelShell
      icon="warning"
      title="压力测试"
      hint={result.scenario.name}
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className={styles.chips}>
        {STRESS_SCENARIOS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`chip-btn md-typescale-label-medium ${scenarioId === s.id ? "chip-active" : ""}`}
            onClick={() => setScenarioId(s.id)}
            title={s.description}
          >
            {s.name}
            <span className={styles.severityTag}>{SEVERITY_LABEL[s.severity]}</span>
          </button>
        ))}
      </div>

      <div className="quote-strip">
        <dl className="quote-stats md-typescale-body-small">
          <div>
            <dt>组合总冲击</dt>
            <dd className={result.totalImpactPct >= 0 ? "value-up" : "value-down"}>
              {result.totalImpactPct >= 0 ? "+" : ""}
              {result.totalImpactPct.toFixed(2)}%
            </dd>
          </div>
          <div>
            <dt>金额冲击</dt>
            <dd className={result.totalImpactValue >= 0 ? "value-up" : "value-down"}>
              {result.totalImpactValue >= 0 ? "+" : ""}
              {result.totalImpactValue.toLocaleString("en-US")}
            </dd>
          </div>
          <div>
            <dt>情景严重度</dt>
            <dd>{SEVERITY_LABEL[result.scenario.severity]}</dd>
          </div>
        </dl>
      </div>

      <div className="chart-area" style={{ flex: "0 0 42%" }}>
        <PlotFrame
          title="持仓冲击 %"
          status={`情景${SEVERITY_LABEL[result.scenario.severity] ?? result.scenario.severity}`}
          legend={[
            { label: "正向冲击", color: up, marker: "bar" },
            { label: "负向冲击", color: down, marker: "bar" },
          ]}
          currentValue={{
            label: "合计冲击",
            value: `${result.totalImpactValue >= 0 ? "+" : ""}${result.totalImpactValue.toLocaleString("en-US")}`,
            tone: result.totalImpactValue >= 0 ? "up" : "down",
          }}
          state={result.holdings.length === 0 ? "empty" : "ready"}
          stateDetail={result.holdings.length === 0 ? "当前情景无持仓冲击数据" : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={result.holdings}
              layout="vertical"
              margin={{ top: 20, right: 20, left: 8, bottom: 4 }}
            >
              <CartesianGrid stroke={grid} strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: text, fontSize: 10 }}
                tickFormatter={(v: number) => `${v}%`}
              />
              <YAxis
                type="category"
                dataKey="symbol"
                tick={{ fill: text, fontSize: 10 }}
                width={64}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--md-sys-color-surface-container-high)",
                  border: `1px solid ${grid}`,
                  fontSize: 12,
                }}
                formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}%`}
              />
              <Bar dataKey="impactPct" radius={[0, 3, 3, 0]}>
                {result.holdings.map((h: StressHoldingImpact) => (
                  <Cell key={h.symbol} fill={h.impactPct >= 0 ? up : down} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </PlotFrame>
      </div>

      <div className="positions-scroll" style={{ flex: 1 }}>
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-small">
              <th scope="col">标的</th>
              <th scope="col" className="num">
                当前市值
              </th>
              <th scope="col" className="num">
                冲击%
              </th>
              <th scope="col" className="num">
                冲击金额
              </th>
            </tr>
          </thead>
          <tbody>
            {result.holdings.map((h: StressHoldingImpact) => (
              <tr key={h.symbol}>
                <td>
                  <span className="cell-symbol md-typescale-label-medium">{h.symbol}</span>
                  <span className="cell-name md-typescale-body-small">{h.name}</span>
                </td>
                <td className="num md-typescale-body-small">
                  {h.currentValue.toLocaleString("en-US")}
                </td>
                <td
                  className={`num md-typescale-body-small ${h.impactPct >= 0 ? "value-up" : "value-down"}`}
                >
                  {h.impactPct >= 0 ? "+" : ""}
                  {h.impactPct.toFixed(2)}%
                </td>
                <td
                  className={`num md-typescale-body-small ${h.impactValue >= 0 ? "value-up" : "value-down"}`}
                >
                  {h.impactValue >= 0 ? "+" : ""}
                  {h.impactValue.toLocaleString("en-US")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const STRESS_TEST_SPEC: PanelSpec<"stresstest"> = {
  type: "stresstest",
  component: StressTestPanel,
  meta: {
    label: "压力测试",
    icon: "warning",
    w: 5,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["STRESS"],
  quoteBound: false,
  multiInstance: false,
  settings: [],
};
