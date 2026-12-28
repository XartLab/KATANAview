// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { PnlText } from '@katana-ui/react/quotes'
import { formatPrice } from '@katana-ui/react/quant/format'
import type { ChartApi } from '@katanaview/chart'
import type { Trip } from '@katanaview/ledger'
import { useEffect, useEffectEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../../ui/Button'
import { clearTradeFocus, focusChartTrade, useTradeFocus, useReviewedRuns } from '../../kit/order/trade-focus'
import type { PanelContext } from '../../kit/types'
import { drawHoldingStrip } from '../indicators/holding-strip'
import { strategyTradeSelection } from '../indicators/strategy-overlay'
import { SingleTradeReplay } from '../replay/SingleTradeReplay'
import { clearFocusedTrip, setFocusedTrip, useFocusedTrip } from './focused-trip'
import './trade-review.css'

function ledgerTrade(trip: Trip) {
  return {
    id: trip.id,
    side: trip.direction,
    entryBar: -1,
    exitBar: null,
    entryTime: trip.openTime,
    exitTime: trip.closeTime,
    entryPrice: Number(trip.avgEntry),
    exitPrice: trip.avgExit === null ? null : Number(trip.avgExit),
    quantity: Number(trip.maxQty),
    open: trip.status === 'open',
    pnl: Number(trip.net),
  }
}

export function TradeReview({
  api,
  ctx,
  trips,
  legend,
}: {
  api: ChartApi
  ctx: PanelContext
  trips: readonly Trip[]
  legend: HTMLElement | null
}) {
  const { t } = useLingui()
  const { workspaceId, instance } = ctx
  const { id, symbol } = instance
  const focus = useTradeFocus(workspaceId, id)
  const journal = useFocusedTrip(id)
  const runs = useReviewedRuns(ctx.workspaceId)
  const strategy = strategyTradeSelection(runs, id, symbol, focus)
  const active = strategy && strategy.selected !== null ? strategy.trades[strategy.selected] : null
  const ledger = journal && journal.symbol === symbol ? trips.find((trip) => trip.id === journal.trip) : null
  const select = useEffectEvent(() => {
    if (!focus || focus.symbol !== symbol || !active) return
    ctx.dispatch({
      type: 'showRange',
      symbol,
      from: active.entryTime,
      to: active.exitTime ?? (focus.replay ? api.mainSeries().bars().at(-1)?.time : null) ?? active.entryTime,
    })
  })
  const hasMatch = active !== null
  useEffect(() => {
    if (!focus) return
    if (focus.symbol !== symbol || !hasMatch) {
      clearTradeFocus(workspaceId, id)
      return
    }
    select()
  }, [workspaceId, id, symbol, focus, hasMatch])

  useEffect(() => {
    if (!ledger || active) return
    const index = trips.findIndex((trip) => trip.id === journal?.trip)
    return drawHoldingStrip(api, trips.map(ledgerTrade), index < 0 ? null : index, (i) => {
      const trip = trips[i]
      ctx.dispatch({
        type: 'showRange',
        symbol: trip.instrument,
        from: trip.openTime,
        to: trip.closeTime ?? Date.now(),
        trip: trip.id,
      })
    })
  }, [api, ledger, active, trips, journal, ctx])

  const trade = active ?? (ledger && ledgerTrade(ledger))
  if (!trade || !symbol) return null
  const change = (replay: boolean) => {
    if (active && strategy) focusChartTrade(workspaceId, strategy.run, active, replay)
    else if (ledger && journal) setFocusedTrip(id, { ...journal, replay })
  }
  if (active ? focus?.replay : journal?.replay) {
    return (
      <SingleTradeReplay
        ctx={ctx}
        api={api}
        focus={{ workspaceId, chartId: id, symbol, runKey: active ? focus!.runKey : 'journal', trade }}
        onClose={() => change(false)}
      />
    )
  }
  // 图例已有避让高低价标注的测量逻辑。回放操作一起参与测量，右侧价格轴留给行情。
  if (!legend) return null
  return createPortal(
    <div className="kc-trade-review">
      {active && <span>{t`交易 #${active.id + 1}`}</span>}
      {active && (
        <>
          <span>{formatPrice(active.entryPrice, { precision: api.options().precision })}</span>
          {active.exitPrice !== null && (
            <span>→ {formatPrice(active.exitPrice, { precision: api.options().precision })}</span>
          )}
          <PnlText as="strong" value={active.pnl}>
            {active.pnl.toLocaleString(undefined, {
              signDisplay: 'exceptZero',
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </PnlText>
        </>
      )}
      {!trade.open && <Button size="sm" onClick={() => change(true)}>{t`单笔回放`}</Button>}
      <Button
        size="sm"
        variant="ghost"
        aria-label={t`取消交易定位`}
        onClick={() => {
          clearTradeFocus(workspaceId, id)
          clearFocusedTrip(id)
        }}
      >
        ×
      </Button>
    </div>,
    legend,
  )
}
