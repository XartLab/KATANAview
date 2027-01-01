// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { AUCTION_FIRST, AUCTION_NO_CANCEL, AUCTION_SLOTS } from '@katanaview/market/cn-auction'
import { useLingui } from '@lingui/react/macro'
import { useState, type PointerEvent } from 'react'
import { cnAmountText } from '../format'

// 竞价走势（#2666，复盘吧 /t/jingjiashuju 的「竞价走势」列与点行看大图，fupanba.md Z91）：09:15–09:25 每分钟一格的竞价涨幅画成台阶，
// 价在两分钟之间不变、到下一分钟才跳；那一分钟没存快照（或快照里没有这只票）就断开，不插值、不把上一格延过去。09:20 起不可撤单，画一条竖的分界。
// 颜色跟涨跌设置走（--pnl-up / --pnl-down，红涨绿跌与绿涨红跌由根节点的 data-updown 换）：按最后一格的涨跌着色，0 轴虚线。
// KatanaUI 的 AuctionStep / AuctionStepSpark 是按价格画、丢掉缺的点后把台阶接上的，这里要断开且按涨幅画，所以先在应用里画；
// 应搬到 KatanaUI（AuctionStep 加「缺分钟断开」「按涨幅画」两样，PR 里列了）。

/** 一格的位置：第 i 格从 i/11 到 (i+1)/11。 */
const slotX = (index: number, width: number) => (index / AUCTION_SLOTS) * width

/** 纵轴：含 0，上下留一成；全是 0 时给 ±1%。 */
export function trailDomain(values: readonly (number | null)[]): [number, number] {
  const known = values.filter((value): value is number => value !== null)
  const lo = Math.min(0, ...known)
  const hi = Math.max(0, ...known)
  const pad = (hi - lo) * 0.12 || 0.01
  return [lo - pad, hi + pad]
}

/** 台阶的几段：连着有数的几格一段（M 横 竖 横 …），缺的格断开。 */
export function trailPaths(values: readonly (number | null)[], width: number, height: number): string[] {
  const [lo, hi] = trailDomain(values)
  const y = (value: number) => (height - ((value - lo) / (hi - lo)) * height).toFixed(2)
  const paths: string[] = []
  let path = ''
  values.forEach((value, index) => {
    if (value === null) {
      if (path) paths.push(path)
      path = ''
      return
    }
    const x0 = slotX(index, width).toFixed(2)
    const x1 = slotX(index + 1, width).toFixed(2)
    path += path ? `V${y(value)}H${x1}` : `M${x0} ${y(value)}H${x1}`
  })
  if (path) paths.push(path)
  return paths
}

const lastKnown = (values: readonly (number | null)[]) => [...values].reverse().find((value) => value !== null) ?? null
const toneOf = (value: number | null) => (value === null || value === 0 ? 'flat' : value > 0 ? 'up' : 'down')

const SPARK_H = 22

/** 表里的小台阶线（宽 88，窄格 64；高 22）：本身是按钮，点了展开这一行看大图。 */
export function AuctionSpark({
  values,
  label,
  expanded,
  onToggle,
  width: SPARK_W = 88,
}: {
  values: readonly (number | null)[]
  /** 宽（px）：11 格一格至少 5px 才看得出台阶。 */
  width?: number
  /** 读屏名：「模拟机器人 竞价走势」。 */
  label: string
  expanded: boolean
  onToggle: () => void
}) {
  const { t } = useLingui()
  if (values.every((value) => value === null)) return <span className="kc-auc-muted">—</span>
  const [lo, hi] = trailDomain(values)
  const zero = SPARK_H - ((0 - lo) / (hi - lo)) * SPARK_H
  const cutoff = slotX(AUCTION_NO_CANCEL - AUCTION_FIRST, SPARK_W)
  const missing = values.filter((value) => value === null).length
  return (
    <Button
      variant="ghost"
      className="kc-auc-spark"
      aria-expanded={expanded}
      aria-label={missing > 0 ? t`${label}（缺 ${missing} 分钟），展开看大图` : t`${label}，展开看大图`}
      onClick={(event) => {
        // 点小图只展开，不当作点整行（点行是联动品种）。
        event.stopPropagation()
        onToggle()
      }}
    >
      <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} width={SPARK_W} height={SPARK_H} aria-hidden="true">
        <line className="kc-auc-zero" x1={0} x2={SPARK_W} y1={zero} y2={zero} />
        <line className="kc-auc-cut" x1={cutoff} x2={cutoff} y1={0} y2={SPARK_H} />
        {trailPaths(values, SPARK_W, SPARK_H).map((d) => (
          <path key={d} d={d} className={`kc-auc-step is-${toneOf(lastKnown(values))}`} />
        ))}
      </svg>
    </Button>
  )
}

const BIG_W = 640
const BIG_H = 120
const BAR_H = 34

/** 展开后的大图：台阶加每分钟的竞价金额柱，悬停读那一分钟的涨幅与金额；缺的分钟写明没存。 */
export function AuctionTrailChart({
  values,
  amounts,
  name,
}: {
  values: readonly (number | null)[]
  amounts: readonly (number | null)[]
  name: string
}) {
  const { t } = useLingui()
  const [hover, setHover] = useState<number | null>(null)
  const [lo, hi] = trailDomain(values)
  const zero = BIG_H - ((0 - lo) / (hi - lo)) * BIG_H
  const cutoff = slotX(AUCTION_NO_CANCEL - AUCTION_FIRST, BIG_W)
  const maxAmount = Math.max(0, ...amounts.map((value) => value ?? 0))
  const clock = (index: number) => {
    const minute = AUCTION_FIRST + index
    return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
  }
  const percent = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(2)}%`
  const shown = hover ?? lastIndex(values)
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const at = Math.floor(((event.clientX - box.left) / box.width) * AUCTION_SLOTS)
    setHover(Math.max(0, Math.min(AUCTION_SLOTS - 1, at)))
  }
  const value = shown === null ? null : (values[shown] ?? null)
  const amount = shown === null ? null : (amounts[shown] ?? null)
  const missing = values.filter((item) => item === null).length
  const known = values.filter((item): item is number => item !== null)
  const high = Math.max(...known)
  const low = Math.min(...known)
  return (
    <figure className="kc-auc-chart" aria-label={t`${name} 09:15–09:25 竞价走势`}>
      <figcaption className="kc-auc-chart-head">
        <span className="kc-auc-chart-time">{shown === null ? '—' : clock(shown)}</span>
        {shown !== null && value === null ? (
          <span className="kc-auc-muted">{t`这一分钟没存快照`}</span>
        ) : (
          <>
            <span className={`kc-auc-chart-value is-${toneOf(value)}`}>{value === null ? '—' : percent(value)}</span>
            <span className="kc-auc-muted">{amount === null ? '—' : t`金额 ${cnAmountText(amount)}`}</span>
          </>
        )}
        <span className="kc-auc-chart-range">
          {t`高 ${percent(high)} · 低 ${percent(low)}`}
          {missing > 0 && <> · {t`缺 ${missing} 分钟，断开不补`}</>}
        </span>
      </figcaption>
      <div className="kc-auc-chart-plot" onPointerMove={move} onPointerLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${BIG_W} ${BIG_H + BAR_H + 4}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t`竞价涨幅台阶与每分钟竞价金额`}
        >
          {amounts.map((item, index) =>
            item === null || maxAmount <= 0 ? null : (
              <rect
                // 每分钟一根，位置固定。
                key={index}
                className={`kc-auc-vol${index === shown ? ' is-on' : ''}`}
                x={slotX(index, BIG_W) + 2}
                width={BIG_W / AUCTION_SLOTS - 4}
                y={BIG_H + 4 + BAR_H * (1 - item / maxAmount)}
                height={BAR_H * (item / maxAmount)}
              />
            ),
          )}
          <line className="kc-auc-zero" x1={0} x2={BIG_W} y1={zero} y2={zero} vectorEffect="non-scaling-stroke" />
          <line
            className="kc-auc-cut"
            x1={cutoff}
            x2={cutoff}
            y1={0}
            y2={BIG_H + BAR_H + 4}
            vectorEffect="non-scaling-stroke"
          />
          {shown !== null && (
            <rect className="kc-auc-hover" x={slotX(shown, BIG_W)} width={BIG_W / AUCTION_SLOTS} y={0} height={BIG_H} />
          )}
          {trailPaths(values, BIG_W, BIG_H).map((d) => (
            <path
              key={d}
              d={d}
              className={`kc-auc-step is-big is-${toneOf(lastKnown(values))}`}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <span className="kc-auc-chart-zero" style={{ top: `${(zero / (BIG_H + BAR_H + 4)) * 100}%` }}>
          0%
        </span>
        <span className="kc-auc-chart-cut" style={{ left: `${(cutoff / BIG_W) * 100}%` }}>
          {t`09:20 起不可撤单`}
        </span>
      </div>
      <div className="kc-auc-chart-axis" aria-hidden="true">
        {[0, 5, 10].map((index) => (
          <span key={index} style={{ left: `${((index + 0.5) / AUCTION_SLOTS) * 100}%` }}>
            {clock(index)}
          </span>
        ))}
      </div>
    </figure>
  )
}

function lastIndex(values: readonly (number | null)[]): number | null {
  for (let index = values.length - 1; index >= 0; index--) if (values[index] !== null) return index
  return null
}
