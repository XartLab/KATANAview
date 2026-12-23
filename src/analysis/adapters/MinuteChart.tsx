// SPDX-License-Identifier: AGPL-3.0-only
import { SESSION_CLOCKS } from '@katanaview/market/cn-minute-features'
import { useLingui } from '@lingui/react/macro'
import { useId, useState, type MouseEvent } from 'react'
import type { MinuteRowView } from '../minute-signals-model'

// 「分钟信号 · 今天」的走势小图（#3043）：A 股分时的画法——横轴是 240 个交易分钟（午休不占位，中间一道竖线分上下午），
// 价与分时均价两条线，昨收一条虚线，价在昨收之上的面积填涨色、之下填跌色（--pnl-up-area / --pnl-down-area，随「红涨绿跌」设置）；
// 下面一条 1 分钟放量比的竖条（≥ 3 倍用琥珀标出，跟回放默认的条件一致）。悬停读那一分钟，点一下选中（表里同一行亮起、图表跳过去）。
// 线用 vector-effect: non-scaling-stroke，图跟着格子宽窄拉伸、线不变粗。行情类的面不加装饰动效。

const SLOTS = SESSION_CLOCKS.length
const SLOT = new Map(SESSION_CLOCKS.map((clock, index) => [clock, index]))
/** 放量比条到几倍顶格：5 倍（再大的也顶格，读数写在悬停里）。 */
const VOL_CAP = 5
/** 放量比几倍以上标琥珀：3 倍，同回放默认条件（minute-signals-model.ts 的 DEFAULT_CONDITIONS.volRatio1）。 */
const VOL_HOT = 3
/** 价区上下各留的空：价区高的 8%，推导（线不贴边）。 */
const PAD = 0.08

export type MinuteChartProps = {
  rows: readonly MinuteRowView[]
  prevClose: number | null
  /** 选中的那一分钟（柱的开盘时刻）。 */
  selected: number | null
  onPick?: (row: MinuteRowView) => void
}

export function MinuteChart({ rows, prevClose, selected, onPick }: MinuteChartProps) {
  const { t } = useLingui()
  const clip = useId()
  const [hover, setHover] = useState<MinuteRowView | null>(null)
  const placed = rows.flatMap((row) => {
    const slot = SLOT.get(row.clock)
    return slot === undefined || row.price === null ? [] : [{ row, x: slot + 0.5, price: row.price }]
  })
  if (placed.length === 0) return null
  const values = placed.flatMap(({ row, price }) => [price, ...(row.vwap === null ? [] : [row.vwap])])
  if (prevClose !== null) values.push(prevClose)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || Math.max(Math.abs(high) * 0.01, 0.01)
  const top = high + span * PAD
  const bottom = low - span * PAD
  const y = (price: number) => ((top - price) / (top - bottom)) * 100
  const line = (points: readonly { x: number; v: number }[]) =>
    points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${y(point.v).toFixed(3)}`).join('')
  const pricePath = line(placed.map(({ x, price }) => ({ x, v: price })))
  const vwapPath = line(placed.flatMap(({ x, row }) => (row.vwap === null ? [] : [{ x, v: row.vwap }])))
  const base = prevClose === null ? null : y(prevClose)
  const first = placed[0]
  const last = placed.at(-1)!
  const area =
    base === null
      ? null
      : `${pricePath}L${last.x.toFixed(2)},${base.toFixed(3)}L${first.x.toFixed(2)},${base.toFixed(3)}Z`
  const shown = hover ?? placed.find(({ row }) => row.time === selected)?.row ?? null
  const cursor = shown ? SLOT.get(shown.clock) : undefined

  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const slot = ((event.clientX - box.left) / box.width) * SLOTS
    let best = placed[0]
    for (const one of placed) if (Math.abs(one.x - slot) < Math.abs(best.x - slot)) best = one
    return best.row
  }
  const fmt = (value: number | null, digits = 2) => (value === null ? '—' : value.toFixed(digits))
  const pct = (value: number | null) =>
    value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(2)}%`
  const tone = (value: number | null) => (value === null || value === 0 ? '' : value > 0 ? 'is-up' : 'is-down')

  return (
    <figure className="kc-ms-chart" aria-label={t`当天分时走势`}>
      <div className="kc-ms-chart-head" aria-live="polite">
        {shown ? (
          <>
            <b className="kc-ms-chart-clock">{shown.clock}</b>
            <span>
              {t`价`} <b className={tone(shown.pctVsPrevClose)}>{fmt(shown.price)}</b>
            </span>
            <span>
              {t`均价`} <b className="is-vwap">{fmt(shown.vwap)}</b>
            </span>
            <span>
              {t`比昨收`} <b className={tone(shown.pctVsPrevClose)}>{pct(shown.pctVsPrevClose)}</b>
            </span>
            <span>
              {t`量比 1`} <b className={(shown.volRatio1 ?? 0) >= VOL_HOT ? 'is-hot' : ''}>{fmt(shown.volRatio1)}×</b>
            </span>
          </>
        ) : (
          <span className="kc-ms-chart-legend">
            <i className="is-price" aria-hidden="true" />
            {t`价`}
            <i className="is-vwap" aria-hidden="true" />
            {t`分时均价`}
            {prevClose !== null && (
              <>
                <i className="is-base" aria-hidden="true" />
                {t`昨收 ${prevClose.toFixed(2)}`}
              </>
            )}
          </span>
        )}
      </div>
      <div className="kc-ms-chart-frame">
        {prevClose !== null && (
          <>
            <span className="kc-ms-chart-scale is-top">{pct(top / prevClose - 1)}</span>
            <span className="kc-ms-chart-scale is-bottom">{pct(bottom / prevClose - 1)}</span>
          </>
        )}
        <svg
          className="kc-ms-chart-plot"
          viewBox={`0 0 ${SLOTS} 100`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t`价与分时均价，昨收为基线`}
          onPointerMove={(event) => setHover(pick(event))}
          onPointerLeave={() => setHover(null)}
          onClick={(event) => onPick?.(pick(event))}
        >
          <defs>
            <clipPath id={`${clip}-up`}>
              <rect x="0" y="0" width={SLOTS} height={base ?? 0} />
            </clipPath>
            <clipPath id={`${clip}-down`}>
              <rect x="0" y={base ?? 100} width={SLOTS} height={100 - (base ?? 100)} />
            </clipPath>
          </defs>
          <line className="kc-ms-chart-noon" x1={SLOTS / 2} x2={SLOTS / 2} y1="0" y2="100" />
          {area && (
            <>
              <path className="kc-ms-chart-area is-up" d={area} clipPath={`url(#${clip}-up)`} />
              <path className="kc-ms-chart-area is-down" d={area} clipPath={`url(#${clip}-down)`} />
            </>
          )}
          {base !== null && <line className="kc-ms-chart-base" x1="0" x2={SLOTS} y1={base} y2={base} />}
          {vwapPath && <path className="kc-ms-chart-vwap" d={vwapPath} />}
          <path className="kc-ms-chart-price" d={pricePath} />
          {cursor !== undefined && (
            <line className="kc-ms-chart-cursor" x1={cursor + 0.5} x2={cursor + 0.5} y1="0" y2="100" />
          )}
        </svg>
      </div>
      <svg className="kc-ms-chart-vol" viewBox={`0 0 ${SLOTS} 20`} preserveAspectRatio="none" aria-hidden="true">
        {placed.map(({ row, x }) =>
          row.volRatio1 === null ? null : (
            <rect
              key={row.clock}
              className={row.volRatio1 >= VOL_HOT ? 'is-hot' : undefined}
              x={x - 0.4}
              width={0.8}
              y={20 - (Math.min(row.volRatio1, VOL_CAP) / VOL_CAP) * 20}
              height={(Math.min(row.volRatio1, VOL_CAP) / VOL_CAP) * 20}
            />
          ),
        )}
        {cursor !== undefined && (
          <line className="kc-ms-chart-cursor" x1={cursor + 0.5} x2={cursor + 0.5} y1="0" y2="20" />
        )}
      </svg>
      <div className="kc-ms-chart-axis" aria-hidden="true">
        <span>09:30</span>
        <span>11:30 / 13:00</span>
        <span>15:00</span>
      </div>
    </figure>
  )
}
