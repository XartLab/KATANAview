// SPDX-License-Identifier: AGPL-3.0-only
import type { RecapDay, RecapPoint, RecapSeries, RecapSessionId } from '@katanaview/market/cn-recap-sessions'
import { RECAP_SESSIONS } from '@katanaview/market/cn-recap-sessions'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import { formatValue, type Stale } from '../format'
import { daySentence, indexName, SESSION_CLOCK, sessionName, sessionSentence } from '../recap-words'

// 复盘的四个时段（#2704）：顶上一句话总结，下面一条全天分时带（主指数，四段分区，点一段高亮），再下面四张小卡，
// 点卡头选一段（全天带上那段高亮，再点取消）；每卡一条这段的迷你分时、三个指数的段内涨跌、一句解读（成交占比与比昨天、谁领涨领跌、涨停炸板）、涨速前几（点名字联动品种）。
// 同一个数一屏只出现一次：段内涨跌只在读数里，句子不再写（recap-words.ts）。
// 宽格四卡并排，窄格两列或一列（容器查询，analysis.css 的 .kc-recap）。数与句子由市场包的纯函数与 recap-words.ts 给，这里只画。
// 不加装饰动效（行情类的面，AGENTS.md「界面技能」）。复盘吧 Z40 只有四段文字；这里把文字、数与分时摆在同一张卡里，对着线读。

/** 交易分钟 → 横轴位置：上午 09:30–11:30 是 0–120，午后 13:00–15:00 接着是 121–241（午休不占地方）。 */
const slot = (minute: number) => (minute <= 690 ? minute - 570 : minute - 780 + 121)
const SPAN = 241

const pct = (percent: number | null) => formatValue(percent === null ? null : percent / 100, 'percent')

function path(points: readonly { x: number; y: number }[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join('')
}

/**
 * 一段（或全天）的线：起点价 base 加点；x 按 from–to 铺满 width，y 按 scale（最低、最高）铺满 height（留 1px 边）。
 * 迷你线各按这一段的高低铺，但纵向跨度至少是全天振幅的三分之一（sessionScale）：只按自己的高低铺满会把 0.08% 的小波动
 * 画得跟 1% 一样陡，误导；全用全天的跨度又在小卡的 28px 里压成一条平线（2026-12-06 在模拟行情下看到）。
 */
function line(
  base: number | null,
  points: readonly RecapPoint[],
  from: number,
  to: number,
  width: number,
  height: number,
  scale: { low: number; high: number },
) {
  const values = [
    ...(base === null ? [] : [{ at: from, price: base }]),
    ...points.map((p) => ({ at: slot(p.minute), price: p.price })),
  ]
  if (values.length < 2) return null
  const { low, high } = scale
  const range = high - low || 1
  const y = (price: number) => 1 + (height - 2) * (1 - (price - low) / range)
  return {
    d: path(values.map((value) => ({ x: ((value.at - from) / (to - from || 1)) * width, y: y(value.price) }))),
    baseY: base === null ? null : y(base),
  }
}

/** 一段的纵向跨度：自己的最高最低，不到全天跨度的 1/3 就以中点撑开到 1/3（依据：推导，迷你线最多比全天带放大 3 倍，见上）。 */
function sessionScale(base: number | null, points: readonly RecapPoint[], day: { low: number; high: number }) {
  const prices = [...points.map((point) => point.price), ...(base === null ? [] : [base])]
  if (prices.length === 0) return day
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  const floor = (day.high - day.low) / 3
  if (high - low >= floor) return { low, high }
  const middle = (low + high) / 2
  return { low: middle - floor / 2, high: middle + floor / 2 }
}

const sessionPoints = (series: RecapSeries, id: RecapSessionId) =>
  series.points.filter((point) => {
    const { from, to } = RECAP_SESSIONS.find((session) => session.id === id)!
    return id === 'open' ? point.minute >= from && point.minute <= to : point.minute > from && point.minute <= to
  })

/** 一段的起点价：开盘段是昨收，别的段是上一段最后一点（同纯函数的口径）。 */
function baseOf(series: RecapSeries, id: RecapSessionId): number | null {
  const index = RECAP_SESSIONS.findIndex((session) => session.id === id)
  if (index === 0) return series.prevClose
  const before = RECAP_SESSIONS[index - 1]!
  return series.points.filter((point) => point.minute <= before.to).at(-1)?.price ?? null
}

export function SessionRecapView({
  day,
  main,
  onLink,
  stale,
}: {
  day: RecapDay
  /** 主指数的分时（画全天带与每段的迷你线）。 */
  main: RecapSeries
  onLink: (symbol: string) => void
  /** 分时或异动的定时重取失败了：画的还是最后一次的数，顶上写「停在 14:32 · 原因」（决策记录 0037）。 */
  stale?: Stale | null
}) {
  const { t } = useLingui()
  const [picked, setPicked] = useState<RecapSessionId | null>(null)
  const summary = daySentence(day)
  const complete = day.sessions.at(-1)?.state === 'done'
  const toggle = (id: RecapSessionId) => setPicked((current) => (current === id ? null : id))
  const W = 480
  const H = 56
  const prices = [...main.points.map((point) => point.price), ...(main.prevClose === null ? [] : [main.prevClose])]
  const scale = { low: Math.min(...prices), high: Math.max(...prices) }
  const whole = line(main.prevClose, main.points, 0, SPAN, W, H, scale)
  const dayTone =
    day.day[0]?.change === null || day.day[0] === undefined
      ? 'flat'
      : day.day[0].change > 0
        ? 'up'
        : day.day[0].change < 0
          ? 'down'
          : 'flat'
  return (
    <div className="kc-recap">
      {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
      <p className="kc-recap-lede" data-recap-summary="">
        {summary ?? t`这一天还没有分时，四段等开盘后再看。`}
      </p>
      <div className="kc-recap-strip">
        {/* 带上画的是哪个指数（#2704 评审）：主指数的简称，带上方一行小字。 */}
        <span className="kc-recap-strip-label">{indexName(main.symbol)}</span>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t`${indexName(main.symbol)}全天分时，分四段`}
        >
          {RECAP_SESSIONS.map((session) => {
            const x0 = (slot(session.id === 'afternoon' ? 780 : session.from) / SPAN) * W
            const x1 = (slot(session.to) / SPAN) * W
            return (
              <rect
                key={session.id}
                className={`kc-recap-band${picked === session.id ? ' is-on' : ''}`}
                x={x0}
                y={0}
                width={Math.max(0, x1 - x0)}
                height={H}
              />
            )
          })}
          {whole?.baseY != null && <line className="kc-recap-base" x1={0} x2={W} y1={whole.baseY} y2={whole.baseY} />}
          {whole && <path className={`kc-recap-line is-${dayTone}`} d={whole.d} />}
        </svg>
        <div className="kc-recap-ticks" aria-hidden="true">
          {RECAP_SESSIONS.map((session) => (
            <span key={session.id} className={picked === session.id ? 'is-on' : undefined}>
              {sessionName(session.id)}
            </span>
          ))}
        </div>
      </div>
      <ol className="kc-recap-cards">
        {day.sessions.map((session) => {
          const points = sessionPoints(main, session.id)
          const { from, to } = RECAP_SESSIONS.find((item) => item.id === session.id)!
          const base = baseOf(main, session.id)
          const mini = line(
            base,
            points,
            slot(session.id === 'afternoon' ? 780 : from),
            slot(to),
            120,
            28,
            sessionScale(base, points, scale),
          )
          const tone = session.trend ?? 'flat'
          const on = picked === session.id
          return (
            <li
              key={session.id}
              className={`kc-recap-card${on ? ' is-on' : ''} is-${session.state}`}
              data-session={session.id}
            >
              <button type="button" className="kc-recap-card-head" aria-pressed={on} onClick={() => toggle(session.id)}>
                <b>{sessionName(session.id)}</b>
                <span className="kc-recap-clock">{SESSION_CLOCK[session.id]}</span>
                {session.state === 'partial' && <span className="kc-recap-tag">{t`进行中`}</span>}
                {session.state === 'pending' && <span className="kc-recap-tag">{t`未到`}</span>}
                {session.state === 'gap' && <span className="kc-recap-tag is-warn">{t`缺分时`}</span>}
              </button>
              <svg className="kc-recap-mini" viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true">
                {mini?.baseY != null && (
                  <line className="kc-recap-base" x1={0} x2={120} y1={mini.baseY} y2={mini.baseY} />
                )}
                {mini && <path className={`kc-recap-line is-${tone}`} d={mini.d} />}
              </svg>
              <dl className="kc-recap-nums">
                {session.indices.map((item) => {
                  const cell = pct(item.change)
                  return (
                    <div key={item.symbol}>
                      <dt>{indexName(item.symbol)}</dt>
                      <dd className={cell.tone ? `is-${cell.tone}` : undefined}>{cell.text}</dd>
                    </div>
                  )
                })}
              </dl>
              <p className="kc-recap-read">{sessionSentence(session, complete)}</p>
              {session.movers && session.movers.length > 0 && (
                <div className="kc-recap-movers">
                  <span>{t`涨速`}</span>
                  {session.movers.map((mover) => {
                    const cell = pct(mover.changePercent)
                    return (
                      <button key={mover.symbol} type="button" title={mover.name} onClick={() => onLink(mover.symbol)}>
                        <span className="kc-recap-name">{mover.name}</span>
                        <span className={cell.tone ? `is-${cell.tone}` : undefined}>{cell.text}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
