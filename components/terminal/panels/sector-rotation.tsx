"use client";

// PanelType: 'rotation'
// PANEL_META: { label: '板块轮动', icon: 'scatter_plot', w: 5, h: 11, minW: 4, minH: 7 }
// command: 'RRG'
// category: 分析
// Symbol-free — no quote prop required.

import { useMemo, useState } from "react";
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import {
  generateSectorRotation,
  RRG_QUADRANT_LABEL,
  type RrgQuadrant,
  type RrgPoint,
  type RrgSector,
} from "@/lib/quant-data";
import { useTermTheme } from "@/lib/terminal-theme";
import { PanelShell } from "../panel-shell";
import { DataTable, type ColumnDef } from "../primitives";
import styles from "./sector-rotation.module.css";
import type { PanelSpec } from "@/lib/panel-spec";

// RRG 象限语义色（数据语义层：领涨/走弱/落后/改善）。原 tsx 顶层象限表写死 4 个 hex
// （含红/绿），按 D-004 "零红绿 hex 字面量" 全部迁到
// sector-rotation.module.css 的 module-local token（--quadrant-leading/...）。
// 运行时通过 useTermTheme() 读真值给 recharts（var(--x) 在 SVG 属性里不解析）。
// 切主题由 useTermTheme 触发 re-render，quadrantPalette useMemo 依赖 theme.up/down
// 与 seriesAccent，保证 legend/scatter/table 三处色源同步。
type QuadrantRow = RrgSector & { lastX: number; lastY: number };

const QUADRANT_VAR: Record<RrgQuadrant, string> = {
  leading: "var(--quadrant-leading)",
  weakening: "var(--quadrant-weakening)",
  lagging: "var(--quadrant-lagging)",
  improving: "var(--quadrant-improving)",
};

type TrailPoint = { x: number; y: number; symbol: string; step: number };
type CurrentPoint = RrgPoint & Pick<RrgSector, "symbol" | "name" | "quadrant">;

export function SectorRotationPanel({
  onSelect,
  onClose,
}: {
  onSelect?: (symbol: string) => void;
  onClose?: () => void;
}) {
  const sectors = useMemo(() => generateSectorRotation(), []);
  const [hovered, setHovered] = useState<string | null>(null);

  // 象限 token 真值表（recharts SVG 属性不解析 var()，由 useTermTheme 读真值）。
  // useTermTheme 在切主题时触发 re-render；把 theme.up/down/seriesAccent 纳入
  // useMemo 依赖，保证 4 个象限色源与 legend/scatter/table 三处一致。
  const theme = useTermTheme();
  const quadrantPalette = useMemo<Record<RrgQuadrant, string>>(
    () => ({
      leading: theme.up,
      weakening: theme.seriesAccent,
      lagging: theme.down,
      improving: theme.seriesAccent,
    }),
    [theme.up, theme.down, theme.seriesAccent],
  );

  const currentPoints: CurrentPoint[] = sectors.map((s: RrgSector) => {
    const last = s.trail[s.trail.length - 1];
    return { ...last, symbol: s.symbol, name: s.name, quadrant: s.quadrant };
  });

  const trailBySector = useMemo(() => {
    const map = new Map<string, TrailPoint[]>();
    for (const s of sectors) {
      map.set(
        s.symbol,
        s.trail.map((p: RrgPoint, i: number) => ({ ...p, symbol: s.symbol, step: i })),
      );
    }
    return map;
  }, [sectors]);

  const xs = currentPoints.map((p: CurrentPoint) => p.x);
  const ys = currentPoints.map((p: CurrentPoint) => p.y);

  const domainPad = 6;
  const xDomain: [number, number] = [Math.min(...xs) - domainPad, Math.max(...xs) + domainPad];
  const yDomain: [number, number] = [Math.min(...ys) - domainPad, Math.max(...ys) + domainPad];

  // DataTable 表格行：4 列（板块/相对强度/相对动量/象限），数值列右对齐。
  // 象限徽章底色用 color-mix(in srgb, ${token} 20%, transparent) 渲染 20% 透明
  // 版本，绕开原 tsx 里的 `${hex}33` 字面量拼接；前景色直接用 token 真值。
  // 行级点击用 onRowActivate → onSelect(symbol)。
  const sectorRows: QuadrantRow[] = useMemo(
    () =>
      sectors.map((s) => ({
        ...s,
        lastX: s.trail[s.trail.length - 1].x,
        lastY: s.trail[s.trail.length - 1].y,
      })),
    [sectors],
  );

  const columns = useMemo<ColumnDef<QuadrantRow>[]>(
    () => [
      {
        id: "symbol",
        header: "板块",
        cell: (info) => (
          <>
            <span className="cell-symbol md-typescale-label-medium">
              {info.row.original.symbol}
            </span>
            <span className="cell-name md-typescale-body-small">{info.row.original.name}</span>
          </>
        ),
      },
      {
        id: "rs",
        header: "相对强度",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.lastX.toFixed(2)}</span>
        ),
      },
      {
        id: "rm",
        header: "相对动量",
        meta: { numeric: true },
        cell: (info) => (
          <span className="md-typescale-body-small">{info.row.original.lastY.toFixed(2)}</span>
        ),
      },
      {
        id: "quadrant",
        header: "象限",
        cell: (info) => {
          const q = info.row.original.quadrant;
          return (
            <span
              className={styles.quadrantBadge}
              data-quadrant={q}
              style={{
                background: `color-mix(in srgb, ${QUADRANT_VAR[q]} 20%, transparent)`,
                color: QUADRANT_VAR[q],
              }}
            >
              {RRG_QUADRANT_LABEL[q]}
            </span>
          );
        },
      },
    ],
    [],
  );

  return (
    <PanelShell
      icon="scatter_plot"
      title="板块轮动 RRG"
      hint="相对强度 · 相对动量"
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className={`${styles.legend} no-drag`}>
        {(Object.keys(RRG_QUADRANT_LABEL) as RrgQuadrant[]).map((q) => (
          <span key={q} className={`${styles.legendItem} md-typescale-label-small`}>
            <i style={{ background: quadrantPalette[q] }} />
            {RRG_QUADRANT_LABEL[q]}
          </span>
        ))}
      </div>
      <div className={styles.chartArea}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 16, right: 20, bottom: 8, left: 0 }}>
            <CartesianGrid stroke={theme.grid} strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="x"
              domain={xDomain}
              tick={{ fill: theme.text, fontSize: 10 }}
              label={{
                value: "相对强度 RS-Ratio",
                position: "insideBottom",
                offset: -4,
                fill: theme.text,
                fontSize: 10,
              }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={yDomain}
              tick={{ fill: theme.text, fontSize: 10 }}
              label={{
                value: "相对动量 RS-Momentum",
                angle: -90,
                position: "insideLeft",
                fill: theme.text,
                fontSize: 10,
              }}
            />
            <ZAxis range={[80, 80]} />
            <ReferenceLine x={100} stroke={theme.grid} />
            <ReferenceLine y={100} stroke={theme.grid} />
            <Tooltip
              cursor={{ strokeDasharray: "3 3" }}
              contentStyle={{
                background: "var(--md-sys-color-surface-container-high)",
                border: `1px solid ${theme.grid}`,
                fontSize: 12,
              }}
              formatter={(value: unknown, name: unknown) => [
                typeof value === "number" ? value.toFixed(2) : String(value ?? ""),
                name === "x" ? "相对强度" : "相对动量",
              ]}
              labelFormatter={() => ""}
            />
            {sectors.map((s: RrgSector) => (
              <Scatter
                key={`trail-${s.symbol}`}
                data={trailBySector.get(s.symbol)}
                line={{
                  stroke: quadrantPalette[s.quadrant],
                  strokeWidth: 1,
                  strokeOpacity: hovered && hovered !== s.symbol ? 0.15 : 0.5,
                }}
                shape={() => <g />}
                legendType="none"
                isAnimationActive={false}
              />
            ))}
            <Scatter
              data={currentPoints}
              shape={(props: unknown) => {
                const p = props as {
                  cx?: number;
                  cy?: number;
                  payload?: RrgSector & { symbol: string; name: string };
                };
                const cx = p.cx ?? 0;
                const cy = p.cy ?? 0;
                const payload = p.payload;
                if (!payload) return <g />;
                const isHovered = hovered === payload.symbol;
                const isFaded = hovered !== null && !isHovered;
                return (
                  <g
                    opacity={isFaded ? 0.25 : 1}
                    onMouseEnter={() => setHovered(payload.symbol)}
                    onMouseLeave={() => setHovered(null)}
                    style={{ cursor: "pointer" }}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHovered ? 7 : 5}
                      fill={quadrantPalette[payload.quadrant]}
                      stroke="var(--md-sys-color-surface)"
                      strokeWidth={1.5}
                    />
                    <text
                      x={cx + 8}
                      y={cy + 4}
                      fontSize={isHovered ? 12 : 10}
                      fill={theme.text}
                      fontWeight={600}
                    >
                      {payload.symbol}
                    </text>
                  </g>
                );
              }}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className={styles.scroll}>
        <DataTable<QuadrantRow>
          columns={columns}
          rows={sectorRows}
          dense
          caption="板块轮动 RRG 板块列表"
          emptyLabel="暂无板块数据"
          onRowActivate={onSelect ? (row) => onSelect(row.symbol) : undefined}
          // 迁移前表格行的 onMouseEnter/Leave 会淡化散点图其余点，这条跨区联动
          // 不能因为换了表格实现就断掉；DataTable 的 onRowHover 同时接鼠标与焦点，
          // 键盘用户现在也能拿到同一份联动。
          onRowHover={(row) => setHovered(row?.symbol ?? null)}
          getRowClassName={(row) => (hovered === row.symbol ? "is-hovered" : undefined)}
        />
      </div>
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SECTOR_ROTATION_SPEC: PanelSpec<"rotation"> = {
  type: "rotation",
  component: SectorRotationPanel,
  meta: {
    label: "板块轮动",
    icon: "scatter_plot",
    w: 5,
    h: 11,
    minW: 4,
    minH: 8,
    lane: { tier: "SLOW", transport: "query", mode: "FIXTURE" },
  },
  commands: ["RRG"],
  quoteBound: false,
  multiInstance: false,
  settings: [],
};
