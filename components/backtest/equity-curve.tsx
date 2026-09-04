'use client'

import { useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  fmtPctSigned,
  type EquityPoint,
} from '@/lib/backtest-lab-data'

type Props = {
  data: EquityPoint[]
  /** 是否显示基准线 */
  showBenchmark?: boolean
  height?: number
}

// SVG 视图坐标（viewBox 单位），响应式由外层容器缩放
const VW = 800
const EQ_H = 220
const DD_H = 90
const GAP = 14
const PAD_L = 8
const PAD_R = 8
const PAD_T = 10

function buildPath(
  values: number[],
  min: number,
  max: number,
  w: number,
  h: number,
  ox: number,
  oy: number,
): string {
  const n = values.length
  if (n === 0) return ''
  const span = max - min || 1
  return values
    .map((v, i) => {
      const x = ox + (i / (n - 1)) * w
      const y = oy + h - ((v - min) / span) * h
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`
    })
    .join(' ')
}

export function EquityCurve({ data, showBenchmark = true, height = 340 }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const model = useMemo(() => {
    const eq = data.map((d) => d.equity)
    const bench = data.map((d) => d.benchmark)
    const dd = data.map((d) => d.drawdown)
    const allMax = Math.max(...eq, ...(showBenchmark ? bench : eq))
    const allMin = Math.min(...eq, ...(showBenchmark ? bench : eq))
    // 上下留白
    const pad = (allMax - allMin) * 0.08
    const eqMin = allMin - pad
    const eqMax = allMax + pad
    const ddMin = Math.min(...dd)

    const plotW = VW - PAD_L - PAD_R
    const eqPath = buildPath(eq, eqMin, eqMax, plotW, EQ_H, PAD_L, PAD_T)
    const benchPath = buildPath(bench, eqMin, eqMax, plotW, EQ_H, PAD_L, PAD_T)
    // 权益填充区
    const eqArea =
      eqPath +
      ` L${(PAD_L + plotW).toFixed(2)},${(PAD_T + EQ_H).toFixed(2)}` +
      ` L${PAD_L.toFixed(2)},${(PAD_T + EQ_H).toFixed(2)} Z`

    const ddTop = PAD_T + EQ_H + GAP
    const ddPath = buildPath(dd, ddMin, 0, plotW, DD_H, PAD_L, ddTop)
    const ddArea =
      ddPath +
      ` L${(PAD_L + plotW).toFixed(2)},${ddTop.toFixed(2)}` +
      ` L${PAD_L.toFixed(2)},${ddTop.toFixed(2)} Z`

    return { eq, bench, dd, eqMin, eqMax, ddMin, plotW, eqPath, benchPath, eqArea, ddPath, ddArea, ddTop }
  }, [data, showBenchmark])

  const totalH = PAD_T + EQ_H + GAP + DD_H + PAD_T

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const rel = (e.clientX - rect.left) / rect.width
    const idx = Math.round(rel * (data.length - 1))
    setHover(Math.max(0, Math.min(data.length - 1, idx)))
  }

  const hoverX =
    hover !== null ? PAD_L + (hover / (data.length - 1)) * model.plotW : null
  const hoverPt = hover !== null ? data[hover] : null

  // Y 轴刻度（净值）
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = model.eqMin + t * (model.eqMax - model.eqMin)
    const y = PAD_T + EQ_H - t * EQ_H
    return { y, label: val.toFixed(2) }
  })

  const first = data[0]
  const last = data[data.length - 1]

  return (
    <div className="bt-equity" style={{ height }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VW} ${totalH}`}
        preserveAspectRatio="none"
        className="bt-equity-svg"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label="权益曲线与回撤图"
      >
        <defs>
          <linearGradient id="bt-eq-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--term-up)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--term-up)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="bt-dd-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--term-down)" stopOpacity="0.05" />
            <stop offset="100%" stopColor="var(--term-down)" stopOpacity="0.34" />
          </linearGradient>
        </defs>

        {/* 网格 */}
        {yTicks.map((t, i) => (
          <line
            key={i}
            x1={PAD_L}
            y1={t.y}
            x2={VW - PAD_R}
            y2={t.y}
            className="bt-grid-line"
          />
        ))}
        {/* 基准净值 1.0 参考线 */}
        {(() => {
          const y =
            PAD_T + EQ_H - ((1 - model.eqMin) / (model.eqMax - model.eqMin)) * EQ_H
          return <line x1={PAD_L} y1={y} x2={VW - PAD_R} y2={y} className="bt-base-line" />
        })()}

        {/* 权益填充 + 线 */}
        <path d={model.eqArea} fill="url(#bt-eq-fill)" />
        {showBenchmark && (
          <path d={model.benchPath} className="bt-bench-line" fill="none" />
        )}
        <path d={model.eqPath} className="bt-eq-line" fill="none" />

        {/* 回撤子图 */}
        <path d={model.ddArea} fill="url(#bt-dd-fill)" />
        <path d={model.ddPath} className="bt-dd-line" fill="none" />
        <line
          x1={PAD_L}
          y1={model.ddTop}
          x2={VW - PAD_R}
          y2={model.ddTop}
          className="bt-grid-line"
        />

        {/* 悬停十字线 */}
        {hoverX !== null && (
          <line
            x1={hoverX}
            y1={PAD_T}
            x2={hoverX}
            y2={model.ddTop + DD_H}
            className="bt-cross-line"
          />
        )}
      </svg>

      {/* Y 轴标签（HTML 叠加，避免非等比缩放变形） */}
      <div className="bt-eq-axis">
        {yTicks.map((t, i) => (
          <span
            key={i}
            className="md-typescale-label-small"
            style={{ top: `${(t.y / totalH) * 100}%` }}
          >
            {t.label}
          </span>
        ))}
      </div>

      {/* 图例 */}
      <div className="bt-eq-legend md-typescale-label-small">
        <span className="bt-legend-item">
          <i className="bt-swatch bt-swatch-eq" /> 策略净值
        </span>
        {showBenchmark && (
          <span className="bt-legend-item">
            <i className="bt-swatch bt-swatch-bench" /> 基准(买入持有)
          </span>
        )}
        <span className="bt-legend-item">
          <i className="bt-swatch bt-swatch-dd" /> 回撤
        </span>
      </div>

      {/* 起止日期 */}
      <div className="bt-eq-dates md-typescale-label-small">
        <span>{first.date}</span>
        <span>{last.date}</span>
      </div>

      {/* 悬停浮层 */}
      {hoverPt && hoverX !== null && (
        <div
          className="bt-eq-tooltip md-typescale-label-small"
          style={{
            left: `${(hoverX / VW) * 100}%`,
            transform:
              hoverX > VW * 0.6 ? 'translateX(-100%) translateX(-8px)' : 'translateX(8px)',
          }}
        >
          <div className="bt-tt-date">{hoverPt.date}</div>
          <div className="bt-tt-row">
            <span>净值</span>
            <b>{hoverPt.equity.toFixed(3)}</b>
          </div>
          <div className="bt-tt-row">
            <span>收益</span>
            <b className={hoverPt.equity >= 1 ? 'up' : 'down'}>
              {fmtPctSigned(hoverPt.equity - 1)}
            </b>
          </div>
          {showBenchmark && (
            <div className="bt-tt-row">
              <span>基准</span>
              <b>{fmtPctSigned(hoverPt.benchmark - 1)}</b>
            </div>
          )}
          <div className="bt-tt-row">
            <span>回撤</span>
            <b className="down">{fmtPctSigned(hoverPt.drawdown)}</b>
          </div>
        </div>
      )}
    </div>
  )
}
