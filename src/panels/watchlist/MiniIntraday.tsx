// SPDX-License-Identifier: AGPL-3.0-only
import { cnDay, cnClock, cnLatestSession, nearestIndex, type AxisMode } from '@katanaview/market/cn-minichart'
import { isTradingDay } from '@katanaview/market/rules'
import { t } from '@lingui/core/macro'
import { memo, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { DataSource } from '../../connections/sources/source-types'
import { formatChange, formatPrice } from '../kit/symbol/watchlist-model'
import { fractionAt, useMiniEntry, type MiniGate } from './mini-entry'
import { intradayShape, sessionDayState } from './minichart-shape'
import { MiniDash } from './MiniDash'
import { changePart, MiniReadout, type Hover, type Part } from './MiniReadout'
import { useBoxSize, useInWindow, useSettled } from './view-window'

// 自选「图」一组的分时小图（#2978，TSP W06）：昨收实线、价格线按末点相对昨收着色（过昨收涨色、不到跌色、压线平色）、均价线、
// 午休不画空段、涨跌停对称轴可切、竞价窄栏默认关。停牌、没有分钟线、没连数据源写「—」，悬停说为什么；悬停小图出时刻、价、涨跌。
// 只在行进了看得见的窗口时挂图、取数（view-window.ts）。格子跟着行情每秒重渲染，memo 只认原始值（品种、昨收、涨跌停价、精度），
// 坐标只在柱或尺寸变了时重算；高频面不加装饰动效。

/** 分时小图只画 A 股：横轴按 A 股的交易时段排（09:30–11:30、13:00–15:00）。 */
const ASHARE_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

export type IntradayProps = {
  symbol: string
  venue: string | null
  source: DataSource | null
  /** 行情里的昨收与涨跌停价（今天的）。 */
  prevClose: number | null
  limitUp: number | null
  limitDown: number | null
  precision: number | null
  axis: AxisMode
  auction: boolean
}

export const MiniIntraday = memo(function MiniIntraday({ view, index, ...props }: IntradayProps & MiniGate) {
  return useInWindow(view, index) ? <IntradayChart {...props} /> : <div className="kc-mini" data-mini="intraday" />
})

function IntradayChart(props: IntradayProps) {
  const { symbol, venue, source, prevClose, limitUp, limitDown, precision, axis, auction } = props
  const ref = useRef<HTMLDivElement>(null)
  const box = useBoxSize(ref)
  const settled = useSettled()
  const eligible = venue !== null && ASHARE_VENUES.includes(venue)
  const entry = useMiniEntry('minute', source, symbol, settled && eligible)
  const [hover, setHover] = useState<Hover | null>(null)
  const session = useMemo(() => (entry.bars ? cnLatestSession(entry.bars) : null), [entry.bars])
  // 「今天」按数据源的时钟（回放与测试车道拨的时间也走它）；每次渲染现读，行情每秒重渲染，换日跟得上。
  const today = source ? cnDay(source.now()) : null
  const clock = source ? cnClock(source.now()) : null
  const dayState =
    session && today !== null && clock !== null
      ? sessionDayState(session.day, today, clock, isTradingDay(today, 'cn'))
      : null
  const isToday = dayState === 'today'
  // 昨收：画的是今天就用行情给的（除权日是交易所的除权参考价）；画的是更早的一天就用取到的前一天最后一根的收盘。
  const base = isToday ? (prevClose ?? session?.previousClose ?? null) : (session?.previousClose ?? null)
  // 涨跌停价：今天用行情的；更早的一天按今天的涨跌幅比例在那天的昨收上算（只用来定纵轴，不写价）。
  const band = useMemo(() => {
    if (limitUp === null || limitDown === null || prevClose === null || base === null) return null
    if (isToday) return { up: limitUp, down: limitDown }
    return { up: base * (limitUp / prevClose), down: base * (limitDown / prevClose) }
  }, [limitUp, limitDown, prevClose, base, isToday])
  const shape = useMemo(
    () =>
      session && base !== null && box.width > 0
        ? intradayShape({ bars: session.bars, base, band, mode: axis, auction, width: box.width, height: box.height })
        : null,
    [session, base, band, axis, auction, box.width, box.height],
  )

  let why: string | null = null
  if (!eligible) why = t({ message: '分时小图只画 A 股（横轴按 A 股的交易时段排）', context: 'tooltip' })
  else if (!source) why = t({ message: '没连数据源：在「连接」里连一个能给这只品种行情的源', context: 'tooltip' })
  else if (entry.bars === null)
    why = entry.error ? t({ message: `取不到分钟线：${entry.error}`, context: 'tooltip' }) : null
  else if (session === null) why = t({ message: '数据源没给这只品种的分钟线', context: 'tooltip' })
  else if (dayState === 'halted')
    why = t({
      message: `今天还没有分钟成交：停牌，或数据源还没给今天的分钟线（最近一天是 ${session.day}）`,
      context: 'tooltip',
    })
  else if (base === null) why = t({ message: '没有昨收，画不了基线（数据源没给昨收）', context: 'tooltip' })
  else if (shape === null) why = t({ message: '那天没有交易时段里的分钟线', context: 'tooltip' })

  const digits = precision ?? 2
  const readout = (): Part[] => {
    if (!hover || !shape || !session || base === null) return []
    if (hover.index < 0) {
      const price = shape.auction!.price
      return [{ text: t`09:25 竞价` }, { text: formatPrice(price, digits) }, changePart(((price - base) / base) * 100)]
    }
    const bar = shape.minutes[hover.index]
    if (!bar) return []
    return [
      { text: `${isToday ? '' : `${session.day} `}${cnClock(bar.time)}` },
      { text: formatPrice(bar.close, digits) },
      changePart(((bar.close - base) / base) * 100),
    ]
  }
  const lastChange =
    session && base !== null ? formatChange(((session.bars[session.bars.length - 1].close - base) / base) * 100) : ''
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!shape || event.pointerType === 'touch') return
    const box = event.currentTarget.getBoundingClientRect()
    const local = event.clientX - box.left
    const index =
      shape.auction && local < shape.plotX0 ? -1 : nearestIndex(shape.xs, fractionAt(event, shape.plotX0, shape.width))
    setHover({ index, x: event.clientX, y: box.top, doc: event.currentTarget.ownerDocument })
  }
  const hoverX =
    hover && shape
      ? hover.index < 0
        ? null
        : shape.plotX0 + shape.xs[hover.index] * (shape.width - shape.plotX0)
      : null

  return (
    <div
      ref={ref}
      className="kc-mini"
      data-mini="intraday"
      data-state={shape && why === null ? 'drawn' : why ? 'dash' : 'empty'}
      aria-busy={entry.loading || undefined}
    >
      {why ? (
        <MiniDash why={why} />
      ) : shape ? (
        <svg
          width={shape.width}
          height={shape.height}
          className={`kc-mini-svg is-${shape.tone}`}
          role="img"
          aria-label={isToday ? t`今天的分时：${lastChange}` : t`${session!.day} 的分时：${lastChange}`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {!isToday && <title>{t`这是最近一个交易日 ${session!.day} 的分时，开盘后换成新一天的`}</title>}
          {shape.auction && (
            <>
              <rect className="kc-mini-auction-bg" x={0} y={0} width={shape.auction.x1} height={shape.height} />
              <line
                className={`kc-mini-auction is-${shape.auction.tone}`}
                x1={shape.auction.x0 + 3}
                x2={shape.auction.x1 - 3}
                y1={shape.auction.y}
                y2={shape.auction.y}
              />
            </>
          )}
          {shape.band && (
            <>
              <line
                className="kc-mini-band is-up"
                x1={shape.plotX0}
                x2={shape.width}
                y1={shape.band.upY}
                y2={shape.band.upY}
              />
              <line
                className="kc-mini-band is-down"
                x1={shape.plotX0}
                x2={shape.width}
                y1={shape.band.downY}
                y2={shape.band.downY}
              />
            </>
          )}
          <line className="kc-mini-base" x1={0} x2={shape.width} y1={shape.baseY} y2={shape.baseY} />
          {shape.average && <path className="kc-mini-avg" d={shape.average} />}
          <path className="kc-mini-line" data-testid="wl-mini-line" d={shape.price} />
          <circle className="kc-mini-dot" cx={shape.last.x} cy={shape.last.y} r={1.5} />
          {hoverX !== null && <line className="kc-mini-cross" x1={hoverX} x2={hoverX} y1={0} y2={shape.height} />}
        </svg>
      ) : null}
      {hover && shape && <MiniReadout at={hover} parts={readout()} />}
    </div>
  )
}
