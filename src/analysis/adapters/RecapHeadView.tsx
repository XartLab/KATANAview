// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowDownToLine, ArrowUpToLine } from 'lucide-react'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import type { RecapSpan } from '../desk-model'
import { cnAmountText } from '../format'
import type { MarketHead } from '../market-head-model'
import type { MoodLack } from '../mood-lack'
import { useMoodLackWord } from './SentimentView'
import { ThemeIcon } from './ThemeIcon'
import '../../styles/desk.css'
import { scrollFocus } from '../../ui/scroll-focus'

// 盘后报头（#3124）：左边一排数，每个带昨天的数和近 20 天的小柱；右边是一天五段各封住几只、哪个题材最多。样子照用户认可的样例。

type Card = {
  key: string
  label: string
  now: number | null
  before: number | null
  show: (value: number) => string
  series: readonly (number | null)[]
  /** 数大是好事还是坏事。 */
  good: 'more' | 'less'
}

export function RecapHeadView({
  head,
  series,
  spans,
  reason,
  lack,
  shareLack,
  amountLack,
  spansLack,
}: {
  head: MarketHead
  /** 逐日的一列，最后一根是看的那天。 */
  series: (key: string) => (number | null)[]
  spans: readonly RecapSpan[]
  reason: ReactNode
  /** 没有情绪分是为什么。 */
  lack: MoodLack | null
  /** 没有涨跌家数是为什么。 */
  shareLack: MoodLack | null
  /** 没有两市成交是为什么。 */
  amountLack: MoodLack | null
  /** 五个时段的涨停原因表没有行是为什么；有行是 null。缺档时不写「涨停 0」。 */
  spansLack: MoodLack | null
}) {
  const { t } = useLingui()
  const lackWord = useMoodLackWord()
  const count = (value: number) => String(value)
  const percent = (value: number) => `${value.toFixed(0)}%`
  const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`
  const { rising, falling } = head
  const share =
    rising !== null && falling !== null ? (rising / (rising + falling + (head.unchanged ?? 0) || 1)) * 100 : null
  const cards: Card[] = [
    { key: 'limitUp', label: t`涨停`, ...head.limitUp, show: count, series: series('limitUp'), good: 'more' },
    { key: 'limitDown', label: t`跌停`, ...head.limitDown, show: count, series: series('limitDown'), good: 'less' },
    { key: 'maxStreak', label: t`最高板`, ...head.maxStreak, show: count, series: series('maxStreak'), good: 'more' },
    { key: 'tier2Plus', label: t`两板以上`, ...head.tier2Plus, show: count, series: series('tier2Plus'), good: 'more' },
    { key: 'sealRate', label: t`封板率`, ...head.sealRate, show: percent, series: series('sealRate'), good: 'more' },
    {
      key: 'prev',
      label: t`昨涨停今天`,
      ...head.prevChange,
      show: signed,
      series: series('prevLimitUpChange'),
      good: 'more',
    },
  ]
  const spansWord = spansLack === null ? null : spansLack.kind === 'past' ? t`这天没有` : lackWord(spansLack)
  const spanNames: Record<RecapSpan['key'], string> = {
    auction: t`竞价`,
    open: t`开盘半小时`,
    morning: t`上午`,
    afternoon: t`下午`,
    close: t`尾盘`,
  }
  return (
    <div className="kc-rh" ref={scrollFocus}>
      {cards.map((card) => (
        <Metric key={card.key} card={card} />
      ))}
      <div className="kc-rh-card">
        <span>{t`上涨占比`}</span>
        <b>{share === null ? '—' : percent(share)}</b>
        <small>
          {share === null ? (shareLack ? lackWord(shareLack) : t`行情没取到`) : t`${rising} 涨 ${falling} 跌`}
        </small>
      </div>
      <div className="kc-rh-card">
        <span>{t`两市成交`}</span>
        <b>{head.amount === null ? '—' : cnAmountText(head.amount)}</b>
        <small>
          {head.amount === null && amountLack
            ? lackWord(amountLack)
            : head.amountChange === null
              ? t`没有昨天的可比`
              : t`较昨天 ${signed(head.amountChange)}`}
        </small>
      </div>
      <div className="kc-rh-card" title={lack?.detail || undefined}>
        <span>{t`情绪分`}</span>
        <b>{head.mood === null ? '—' : Math.round(head.mood)}</b>
        <small>{head.mood === null && lack ? lackWord(lack) : t`满分 100`}</small>
      </div>
      {spans.map((span) => (
        <section
          key={span.key}
          className="kc-rh-span"
          aria-label={
            spansWord ? t`${spanNames[span.key]}，${spansWord}` : t`${spanNames[span.key]}，封住 ${span.count} 只`
          }
        >
          <h4>
            {spanNames[span.key]} <em>{spansWord ?? t`涨停 ${span.count}`}</em>
          </h4>
          {span.themes.map((theme) => (
            <p key={theme.name}>
              <ThemeIcon name={theme.name} size={13} />
              <span>{theme.name}</span>
              <b>{theme.count}</b>
            </p>
          ))}
        </section>
      ))}
      {reason && <p className="kc-rh-reason">{reason}</p>}
    </div>
  )
}

function Metric({ card }: { card: Card }) {
  const { t } = useLingui()
  const { now, before, series } = card
  const most = Math.max(1e-9, ...series.map((value) => Math.abs(value ?? 0)))
  const more = now !== null && before !== null && now !== before ? now > before : null
  const tone = more === null ? undefined : more === (card.good === 'more') ? 'up' : 'down'
  return (
    <div className="kc-rh-card" title={t`${card.label}：小柱是近 ${series.length} 个交易日`}>
      <span className="kc-marked">
        {card.key === 'limitUp' && <ArrowUpToLine size={13} aria-hidden="true" />}
        {card.key === 'limitDown' && <ArrowDownToLine size={13} aria-hidden="true" />}
        {card.label}
      </span>
      <b>{now === null ? '—' : card.show(now)}</b>
      <small data-tone={tone}>
        {more === null ? '' : more ? '▲' : '▼'} {before === null ? t`昨天没有` : t`昨 ${card.show(before)}`}
      </small>
      <i aria-hidden="true">
        {series.map((value, at) => (
          <i key={at} style={{ height: `${(Math.abs(value ?? 0) / most) * 100}%` }} />
        ))}
      </i>
    </div>
  )
}
