// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui, Trans } from '@lingui/react/macro'
import type { InstrumentSpec, Trip } from '@katanaview/ledger'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/Button'
import { pnlClass } from './journal-view'
import { basisText, excursionCell, excursionState, type ExcursionState } from './trip-excursion-view'
import { TripChart } from './TripChart'
import { useTripPrices } from './use-trip-prices'

// 单笔页的 MAE / MFE 与「在图上看」（#578，决策记录 0027）。行情经数据源取（use-trip-prices），数由 ledger 的 tripExcursion 算；
// 拿不到行情就写「—」和原因，不用成交价顶替（0005）。叫法与 TradingView 的 Drawdown / Run-up 的对应见 trip-excursion-view.ts。

export function TripExcursion({
  trip,
  spec,
  places,
}: {
  trip: Trip
  spec: InstrumentSpec | undefined
  places: { price: number | null; qty: number | null }
}) {
  const { t } = useLingui()
  const { prices, source } = useTripPrices(trip)
  const state: ExcursionState = useMemo(
    () => (prices === null ? { kind: 'loading' } : excursionState(trip, spec, prices)),
    [trip, spec, prices],
  )
  const [chartOpen, setChartOpen] = useState(false)
  const ready = state.kind === 'ready' ? state : null

  const cells = [
    {
      label: t`最大浮亏（MAE）`,
      value: ready ? excursionCell(ready.excursion.mae, ready.excursion.maePct, ready.excursion.currency) : '—',
      tone: ready ? pnlClass(ready.excursion.mae) : undefined,
      test: 'mae',
    },
    {
      label: t`最大浮盈（MFE）`,
      value: ready ? excursionCell(ready.excursion.mfe, ready.excursion.mfePct, ready.excursion.currency) : '—',
      tone: ready ? pnlClass(ready.excursion.mfe) : undefined,
      test: 'mfe',
    },
  ]

  return (
    <section aria-labelledby={`${trip.id}-excursion`} className="kc-jr-trip-block">
      <h4 id={`${trip.id}-excursion`}>
        <Trans>持仓期间的最大浮亏与浮盈</Trans>
      </h4>
      <dl className="kc-jr-trip-excursion">
        {cells.map((cell) => (
          <div key={cell.test}>
            <dt>{cell.label}</dt>
            <dd className={cell.tone ? `kc-jr-num ${cell.tone}` : undefined} data-testid={`trip-${cell.test}`}>
              {cell.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="kc-jr-trip-hint" data-testid="trip-excursion-note">
        {state.kind === 'loading' && <Trans>正在取行情…</Trans>}
        {state.kind === 'empty' && state.text}
        {ready && basisText(ready)}
      </p>
      {source && (
        <div>
          <Button size="sm" aria-pressed={chartOpen} onClick={() => setChartOpen((open) => !open)}>
            {chartOpen ? t`收起图` : t`在图上看`}
          </Button>
        </div>
      )}
      {source && chartOpen && (
        <TripChart
          trip={trip}
          source={source}
          excursion={ready?.excursion ?? null}
          places={places}
          label={t`这一笔的进出场、均价与最大浮亏浮盈`}
        />
      )}
    </section>
  )
}
