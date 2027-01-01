// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { inSpan, outcomeOf, type OutcomeStock } from '../seal-outcome-model'
import { useRelated } from './board-focus'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'
import { SpanScrub } from './SpanScrub'
import { useSize } from './use-size'
import '../../styles/day-tape.css'
import '../../styles/money-shift.css'
import '../../styles/seal-outcome.css'

// 「打板盈亏」（#3124）：横轴是封上的时刻，竖轴是在涨停价上买、到现在赚多少；下面框一段时间，上面的数跟着变。
// 实心点是昨天涨停的，空心菱形是今天炸了的，今天还封着的在零线上画一小竖。

export type SealOutcomeProps = {
  stocks: readonly OutcomeStock[]
  /** 跌停一共几只、最多的几个行业。 */
  down: { count: number; industries: readonly { industry: string; count: number }[] }
  empty: ReactNode
  /** 取到过、重取失败时的「停在几点 · 原因」。 */
  stale?: ReactNode
  onStock?: (code: string) => void
}

const PAD = { left: 36, right: 8, top: 8, bottom: 6 }
const signed = (value: number, digits = 1) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}%`
const tone = (value: number) => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)

export function SealOutcomeView({ stocks, down, empty, stale, onStock }: SealOutcomeProps) {
  const { t } = useLingui()
  const related = useRelated()
  const [span, setSpan] = useState({ from: 0, to: DAY })
  const [plot, size] = useSize<HTMLDivElement>()
  const answer = useMemo(() => outcomeOf(stocks, span.from, span.to), [stocks, span])
  if (stocks.length === 0) return <p className="kc-so-empty">{empty}</p>

  const top = Math.max(10, ...stocks.map((stock) => stock.gain))
  const low = Math.min(-10, ...stocks.map((stock) => stock.gain))
  const width = Math.max(0, size.width - PAD.left - PAD.right)
  const height = Math.max(0, size.height - PAD.top - PAD.bottom)
  const x = (minute: number) => PAD.left + (minute / DAY) * width
  const y = (gain: number) => PAD.top + ((top - gain) / (top - low)) * height
  const whole = span.from === 0 && span.to === DAY
  const { prev, today, tiers, worst } = answer
  const clockOf = (stock: OutcomeStock) => (stock.auction ? t`竞价` : clockOfMinute(stock.minute))
  const title = (stock: OutcomeStock) =>
    [
      stock.name,
      stock.when === 'prev'
        ? t`昨天 ${clockOf(stock)} 封板，今天 ${signed(stock.gain, 2)}`
        : stock.held
          ? t`今天 ${clockOf(stock)} 封板，仍封住`
          : t`今天 ${clockOf(stock)} 封板，已炸板，距涨停价 ${signed(stock.gain, 2)}`,
      stock.when === 'prev' && stock.held && t`今天再涨停`,
      stock.down && t`今天跌停`,
    ]
      .filter(Boolean)
      .join(' · ')
  const tierName = { 1: t`首板`, 2: t`2 板`, 3: t`3 板以上` }
  const gainText = (value: number | null) =>
    value === null ? <strong>—</strong> : <strong data-tone={tone(value)}>{signed(value)}</strong>

  return (
    <div className="kc-so" data-testid="seal-outcome">
      {stale}
      <div className="kc-so-say" data-moved={!whole || undefined} data-testid="seal-outcome-say">
        <p>
          <b>{whole ? t`昨天涨停` : t`昨天 ${clockOfMinute(span.from)}–${clockOfPull(span.to)} 涨停`}</b>
          <span>
            <strong>{prev.count}</strong> {t`只`}
          </span>
          <span>
            {t`今天平均`} {gainText(prev.gain)}
          </span>
          <span>
            {t`胜率`} <strong>{prev.count === 0 ? '—' : `${Math.round((prev.won / prev.count) * 100)}%`}</strong>
          </span>
          <span>
            {t`再涨停`} <strong>{prev.again}</strong>
          </span>
          <span>
            {t`跌停`} <strong>{prev.down}</strong>
          </span>
        </p>
        <p>
          <b>{t`今天同时段`}</b>
          <span>
            <strong>{today.count}</strong> {t`只`}
          </span>
          <span data-now="">
            {t`仍封住`} <strong>{today.held}</strong>
          </span>
          <span data-now="">
            {t`炸板`} <strong>{today.broken}</strong>
          </span>
          <span>
            {t`炸板平均`} {gainText(today.loss)}
          </span>
        </p>
      </div>
      <div className="kc-so-plot" ref={plot}>
        {width > 0 && height > 0 && (
          <svg width={size.width} height={size.height} role="group" aria-label={t`封板时刻与目前盈亏`}>
            <rect
              className="kc-so-span"
              x={x(span.from)}
              y={PAD.top}
              width={Math.max(0, x(span.to) - x(span.from))}
              height={height}
            />
            {[10, 5, 0, -5, -10].map((gain) => (
              <g key={gain}>
                <path
                  className="kc-so-grid"
                  data-zero={gain === 0 || undefined}
                  d={`M${PAD.left} ${y(gain)}H${PAD.left + width}`}
                />
                <text x={PAD.left - 4} y={y(gain) + 4}>
                  {gain > 0 ? `+${gain}` : gain}%
                </text>
              </g>
            ))}
            {[...stocks]
              .sort(
                (a, b) =>
                  // 有关的画在最上面，不被别的点盖住。
                  Number(related.dim(b.code)) - Number(related.dim(a.code)) ||
                  Number(a.when === 'prev') - Number(b.when === 'prev'),
              )
              .map((stock) => {
                const px = x(stock.minute)
                const py = y(stock.gain)
                const common = {
                  ...related.mark(stock.code),
                  'data-tone': tone(stock.gain),
                  'data-out': !inSpan(stock, span.from, span.to) || undefined,
                  onClick: () => onStock?.(stock.code),
                }
                const label = <title>{title(stock)}</title>
                if (stock.when === 'prev')
                  return (
                    <circle key={`p${stock.code}`} className="kc-so-dot" cx={px} cy={py} r={3.5} {...common}>
                      {label}
                    </circle>
                  )
                return stock.held ? (
                  <path key={`t${stock.code}`} className="kc-so-held" d={`M${px} ${py - 5}v10`} {...common}>
                    {label}
                  </path>
                ) : (
                  <path
                    key={`t${stock.code}`}
                    className="kc-so-broken"
                    d={`M${px} ${py - 4.5}l4.5 4.5l-4.5 4.5l-4.5 -4.5z`}
                    {...common}
                  >
                    {label}
                  </path>
                )
              })}
          </svg>
        )}
      </div>
      <div className="kc-so-time" style={{ paddingInline: `${PAD.left}px ${PAD.right}px` }}>
        <SpanScrub
          testId="seal-span"
          from={span.from}
          to={span.to}
          end={DAY}
          gaps={[]}
          lines={[]}
          onSpan={(next) => {
            const to = next.to ?? DAY
            setSpan({ from: to - next.len, to })
          }}
        />
      </div>
      <p className="kc-so-line">
        <b>{t`昨天连板数`}</b>
        {tiers.map((item) => (
          <span key={item.tier}>
            {tierName[item.tier]} {gainText(item.gain)} <i>{t`${item.count} 只`}</i>
          </span>
        ))}
      </p>
      <p className="kc-so-line">
        <b>{t`亏损最大`}</b>
        {worst.length === 0 && <span>—</span>}
        {related
          .first(worst, (stock) => stock.code)
          .map((stock) => (
            <Button
              variant="ghost"
              {...related.mark(stock.code)}
              key={`${stock.when}${stock.code}`}
              title={title(stock)}
              onClick={() => onStock?.(stock.code)}
            >
              {stock.name} <strong data-tone="down">{signed(stock.gain)}</strong>
            </Button>
          ))}
      </p>
      <p className="kc-so-line">
        <b>{t`跌停集中在`}</b>
        {down.industries.length === 0 && <span>—</span>}
        {down.industries.map((item) => (
          <span key={item.industry}>
            {item.industry} <strong>{item.count}</strong>
          </span>
        ))}
      </p>
      <p className="kc-so-key">
        <span data-mark="dot">{t`昨天涨停`}</span>
        <span data-mark="broken">{t`今天炸板`}</span>
        <span data-mark="held">{t`今天仍封住`}</span>
        <span>{t`纵轴：按涨停价买入的目前盈亏`}</span>
      </p>
    </div>
  )
}
