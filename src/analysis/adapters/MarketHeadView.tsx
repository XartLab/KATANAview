// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ArrowDownToLine, ArrowUpToLine, Unlink } from 'lucide-react'
import type { ReactNode } from 'react'
import { cnAmountText } from '../format'
import type { Compared, MarketHead } from '../market-head-model'
import '../../styles/market-head.css'

// 看板报头（#3124）：一排格子，每格一个大数、一个能比的数，指数和成交额再画当天走势。
// 昨天的数写在今天旁边；取不到的写「—」，原因在格头的 ⓘ 里。

const W = 100
const H = 28

/** 一列数 → 铺满小图的折线；low、high 是纵轴的两头。 */
function linePath(values: readonly number[], low: number, high: number, minutes = 240): string {
  const y = (value: number) => (2 + ((high - value) / Math.max(1e-9, high - low)) * (H - 4)).toFixed(1)
  return values
    .map((value, index) => `${index === 0 ? 'M' : 'L'}${((index / minutes) * W).toFixed(2)} ${y(value)}`)
    .join('')
}

const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')
const percent = (value: number | null, digits = 2, sign = true) =>
  value === null ? '—' : `${sign && value > 0 ? '+' : ''}${value.toFixed(digits)}%`.replace('-', '−')
const count = (value: number | null) => (value === null ? '—' : value.toLocaleString('en-US'))

export function MarketHeadView({ head, stale }: { head: MarketHead; stale?: ReactNode }) {
  const { t } = useLingui()
  const names = [t`上证指数`, t`深证成指`, t`创业板指`]
  const cell = (id: string, label: string, value: ReactNode, below: ReactNode, chart?: ReactNode) => (
    <div key={id} className="kc-mh-cell" data-cell={id}>
      <span className="kc-mh-label">{label}</span>
      <span className="kc-mh-value">{value}</span>
      <span className="kc-mh-below">{below}</span>
      {chart}
    </div>
  )
  const before = (value: string) => <span>{t`昨天 ${value}`}</span>
  const pair = ({ now, before: old }: Compared, digits = 0) =>
    now === null || old === null
      ? undefined
      : now - old === 0
        ? '='
        : `${now > old ? '+' : '−'}${Math.abs(now - old).toFixed(digits)}`

  const total = (head.rising ?? 0) + (head.unchanged ?? 0) + (head.falling ?? 0)
  const { today, before: past } = head.amountLine
  const peak = Math.max(1, ...today, ...past)

  return (
    <div className="kc-mh" data-testid="market-head" data-counted={head.limitUp.now !== null || undefined}>
      {head.indices.map((index, n) => {
        const reach = Math.max(0.2, ...index.line.map(Math.abs))
        return cell(
          index.symbol,
          names[n]!,
          <b data-tone={tone(index.change)}>
            {index.last === null
              ? '—'
              : index.last.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </b>,
          <b data-tone={tone(index.change)}>{percent(index.change)}</b>,
          index.line.length > 1 && (
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
              <path className="kc-mh-zero" d={`M0 ${H / 2}H${W}`} />
              <path className="kc-mh-line" data-tone={tone(index.change)} d={linePath(index.line, -reach, reach)} />
            </svg>
          ),
        )
      })}
      {cell(
        'breadth',
        t`涨 · 平 · 跌`,
        <>
          <b data-tone="up">{count(head.rising)}</b>
          <i>/</i>
          <b>{count(head.unchanged)}</b>
          <i>/</i>
          <b data-tone="down">{count(head.falling)}</b>
        </>,
        total > 0 && head.rising !== null ? <span>{t`${Math.round((head.rising / total) * 100)}% 上涨`}</span> : null,
        total > 0 && (
          <span className="kc-mh-bar" aria-hidden="true">
            <i data-tone="up" style={{ flexGrow: head.rising ?? 0 }} />
            <i style={{ flexGrow: head.unchanged ?? 0 }} />
            <i data-tone="down" style={{ flexGrow: head.falling ?? 0 }} />
          </span>
        ),
      )}
      {cell(
        'pools',
        t`涨停 · 炸板 · 跌停`,
        <>
          <b data-tone="up" className="kc-marked">
            <ArrowUpToLine size={14} aria-hidden="true" />
            {count(head.limitUp.now)}
          </b>
          <i>/</i>
          <b data-tone="warn" className="kc-marked">
            <Unlink size={14} aria-hidden="true" />
            {count(head.broken.now)}
          </b>
          <i>/</i>
          <b data-tone="down" className="kc-marked">
            <ArrowDownToLine size={14} aria-hidden="true" />
            {count(head.limitDown.now)}
          </b>
        </>,
        before(`${count(head.limitUp.before)} / ${count(head.broken.before)} / ${count(head.limitDown.before)}`),
      )}
      {cell(
        'seal',
        t`封板率`,
        <b>{percent(head.sealRate.now, 1, false)}</b>,
        <>
          {before(percent(head.sealRate.before, 1, false))}
          <em>{pair(head.sealRate, 1)}</em>
        </>,
      )}
      {cell(
        'streak',
        t`最高连板`,
        <b>{count(head.maxStreak.now)}</b>,
        <>
          {before(count(head.maxStreak.before))}
          {head.tier2Plus.now !== null && <span>{t`2 板以上 ${head.tier2Plus.now} 只`}</span>}
        </>,
      )}
      {cell(
        'prev',
        t`昨天涨停今天表现`,
        <b data-tone={tone(head.prevChange.now)}>{percent(head.prevChange.now)}</b>,
        <>
          <span>{t`${percent(head.prevRed.now, 0, false)} 上涨`}</span>
          {before(percent(head.prevChange.before))}
        </>,
      )}
      {cell(
        'amount',
        t`两市成交额`,
        <b>{head.amount === null ? '—' : cnAmountText(head.amount)}</b>,
        head.amountChange === null ? null : (
          <span>
            {t`较昨天同时刻`} <b>{percent(head.amountChange, 1)}</b>
          </span>
        ),
        today.length > 1 && (
          <svg className="kc-mh-trend" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <path className="kc-mh-line" data-past="" d={linePath(past, 0, peak)} />
            <path className="kc-mh-line" d={linePath(today, 0, peak)} />
          </svg>
        ),
      )}
      {head.mood !== null && cell('mood', t`情绪`, <b data-tone="warn">{Math.round(head.mood)}</b>, null)}
      {stale}
    </div>
  )
}
