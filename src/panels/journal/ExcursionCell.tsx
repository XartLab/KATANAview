// SPDX-License-Identifier: AGPL-3.0-only
import type { InstrumentSpec, Trip } from '@katanaview/ledger'
import { pnlClass } from '../ledger-tables/journal-view'
import { excursionLines, excursionTitle, type ExcursionKind } from './trip-excursion-view'
import { useTripExcursion } from './use-trip-prices'

// 「交易」表里的「最大浮盈」「最大浮亏」格（#578，照 TradingView 策略测试器 List of trades 的 Run-up / Drawdown 两列：金额一行，下面小字百分比）。
// 表是虚拟滚动，这个格子只在看得见的行（加余量）里挂着，挂上来才去取行情（use-trip-prices.ts 的共用缓存）；取不到写「—」，
// 原因在悬停提示和读屏名里，不拿成交价顶替（0005）。按 K 线算的，百分比后面标「偏宽」。

export function ExcursionCell({
  trip,
  spec,
  which,
}: {
  trip: Trip
  spec: InstrumentSpec | undefined
  which: ExcursionKind
}) {
  const state = useTripExcursion(trip, spec)
  const title = excursionTitle(state, which)
  if (state.kind !== 'ready')
    return (
      <span className="kc-jr-exc is-muted" title={title} data-testid={`exc-${which}`}>
        <span aria-hidden="true">{state.kind === 'loading' ? '…' : '—'}</span>
        <span className="kc-visually-hidden">{title}</span>
      </span>
    )
  const lines = excursionLines(state, which)
  return (
    <span className={`kc-jr-exc ${pnlClass(lines.raw)}`} title={title} data-testid={`exc-${which}`}>
      <span className="kc-jr-exc-amount">{lines.amount}</span>
      <span className="kc-jr-exc-pct">{lines.percent}</span>
    </span>
  )
}
