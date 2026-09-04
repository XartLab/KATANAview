'use client'

// PanelType: 'rotation'
// PANEL_META: { label: '板块轮动', icon: 'scatter_plot', w: 5, h: 11, minW: 4, minH: 7 }
// command: 'RRG'
// category: 分析
// Symbol-free — no quote prop required.

import { useMemo, useState } from 'react'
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
} from 'recharts'
import {
  generateSectorRotation,
  RRG_QUADRANT_LABEL,
  type RrgQuadrant,
  type RrgPoint,
  type RrgSector,
} from '@/lib/quant-data'
import { useTermTheme } from '@/lib/terminal-theme'
import { PanelShell } from '../panel-shell'
import styles from './sector-rotation.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const QUADRANT_COLOR: Record<RrgQuadrant, string> = {
  leading: '#22c55e',
  weakening: '#eab308',
  lagging: '#ef4444',
  improving: '#3b82f6',
}

type TrailPoint = { x: number; y: number; symbol: string; step: number }
type CurrentPoint = RrgPoint & Pick<RrgSector, 'symbol' | 'name' | 'quadrant'>

export function SectorRotationPanel({
  onSelect,
  onClose,
}: {
  onSelect?: (symbol: string) => void
  onClose?: () => void
}) {
  const sectors = useMemo(() => generateSectorRotation(), [])
  const [hovered, setHovered] = useState<string | null>(null)

  const currentPoints: CurrentPoint[] = sectors.map((s: RrgSector) => {
    const last = s.trail[s.trail.length - 1]
    return { ...last, symbol: s.symbol, name: s.name, quadrant: s.quadrant }
  })

  const trailBySector = useMemo(() => {
    const map = new Map<string, TrailPoint[]>()
    for (const s of sectors) {
      map.set(
        s.symbol,
        s.trail.map((p: RrgPoint, i: number) => ({ ...p, symbol: s.symbol, step: i })),
      )
    }
    return map
  }, [sectors])

  const xs = currentPoints.map((p: CurrentPoint) => p.x)
  const ys = currentPoints.map((p: CurrentPoint) => p.y)

  const domainPad = 6
  const xDomain: [number, number] = [Math.min(...xs) - domainPad, Math.max(...xs) + domainPad]
  const yDomain: [number, number] = [Math.min(...ys) - domainPad, Math.max(...ys) + domainPad]

  // useTermTheme 监听 terminal-theme-change，切主题即时重取（原渲染期快照不会刷新）
  const { grid: gridColor, text: textColor } = useTermTheme()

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
            <i style={{ background: QUADRANT_COLOR[q] }} />
            {RRG_QUADRANT_LABEL[q]}
          </span>
        ))}
      </div>
      <div className={styles.chartArea}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 16, right: 20, bottom: 8, left: 0 }}>
            <CartesianGrid stroke={gridColor} strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="x"
              domain={xDomain}
              tick={{ fill: textColor, fontSize: 10 }}
              label={{ value: '相对强度 RS-Ratio', position: 'insideBottom', offset: -4, fill: textColor, fontSize: 10 }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={yDomain}
              tick={{ fill: textColor, fontSize: 10 }}
              label={{ value: '相对动量 RS-Momentum', angle: -90, position: 'insideLeft', fill: textColor, fontSize: 10 }}
            />
            <ZAxis range={[80, 80]} />
            <ReferenceLine x={100} stroke={gridColor} />
            <ReferenceLine y={100} stroke={gridColor} />
            <Tooltip
              cursor={{ strokeDasharray: '3 3' }}
              contentStyle={{
                background: 'var(--md-sys-color-surface-container-high)',
                border: `1px solid ${gridColor}`,
                fontSize: 12,
              }}
              formatter={(value: unknown, name: unknown) => [
                typeof value === 'number' ? value.toFixed(2) : String(value ?? ''),
                name === 'x' ? '相对强度' : '相对动量',
              ]}
              labelFormatter={() => ''}
            />
            {sectors.map((s: RrgSector) => (
              <Scatter
                key={`trail-${s.symbol}`}
                data={trailBySector.get(s.symbol)}
                line={{ stroke: QUADRANT_COLOR[s.quadrant], strokeWidth: 1, strokeOpacity: hovered && hovered !== s.symbol ? 0.15 : 0.5 }}
                shape={() => <g />}
                legendType="none"
                isAnimationActive={false}
              />
            ))}
            <Scatter
              data={currentPoints}
              shape={(props: unknown) => {
                const p = props as { cx?: number; cy?: number; payload?: RrgSector & { symbol: string; name: string } }
                const cx = p.cx ?? 0
                const cy = p.cy ?? 0
                const payload = p.payload
                if (!payload) return <g />
                const isHovered = hovered === payload.symbol
                const isFaded = hovered !== null && !isHovered
                return (
                  <g
                    opacity={isFaded ? 0.25 : 1}
                    onMouseEnter={() => setHovered(payload.symbol)}
                    onMouseLeave={() => setHovered(null)}
                    style={{ cursor: 'pointer' }}
                  >
                    <circle cx={cx} cy={cy} r={isHovered ? 7 : 5} fill={QUADRANT_COLOR[payload.quadrant]} stroke="var(--md-sys-color-surface)" strokeWidth={1.5} />
                    <text x={cx + 8} y={cy + 4} fontSize={isHovered ? 12 : 10} fill={textColor} fontWeight={600}>
                      {payload.symbol}
                    </text>
                  </g>
                )
              }}
              isAnimationActive={false}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className={styles.scroll}>
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-small">
              <th scope="col">板块</th>
              <th scope="col" className="num">相对强度</th>
              <th scope="col" className="num">相对动量</th>
              <th scope="col">象限</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((s: RrgSector) => {
              const last = s.trail[s.trail.length - 1]
              return (
                <tr
                  key={s.symbol}
                  onClick={() => onSelect?.(s.symbol)}
                  onMouseEnter={() => setHovered(s.symbol)}
                  onMouseLeave={() => setHovered(null)}
                  style={{ cursor: onSelect ? 'pointer' : undefined }}
                >
                  <td>
                    <span className="cell-symbol md-typescale-label-medium">{s.symbol}</span>
                    <span className="cell-name md-typescale-body-small">{s.name}</span>
                  </td>
                  <td className="num md-typescale-body-small">{last.x.toFixed(2)}</td>
                  <td className="num md-typescale-body-small">{last.y.toFixed(2)}</td>
                  <td>
                    <span className="signal-badge" style={{ background: `${QUADRANT_COLOR[s.quadrant]}33`, color: QUADRANT_COLOR[s.quadrant] }}>
                      {RRG_QUADRANT_LABEL[s.quadrant]}
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SECTOR_ROTATION_SPEC: PanelSpec<'rotation'> = {
  type: 'rotation',
  component: SectorRotationPanel,
  meta: {
    label: '板块轮动',
    icon: 'scatter_plot',
    w: 5,
    h: 11,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['RRG'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
