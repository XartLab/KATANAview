// SPDX-License-Identifier: AGPL-3.0-only
import { formatSignedMoney, type Dec, type Trip } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { sideName } from '../run-center-model'
import { averageText, orderStatus, quantityText } from './activity'
import { uniqueFills } from './analysis'
import type { AuditRow, BoardFill, FillCost, StrategyInstance } from './types'

// 复盘里点一笔交易，在同一个面板里看它从信号、下单、成交到入账的经过。
// 每一段只用快照和台账里有的：引擎没记的写「引擎没记」，不推测、不补。信号：引擎只留最近一根 K 线的决定（snapshot.strategies[].decision），
// 不存每笔交易当时的信号，所以这一段永远是没记。

export type JourneyLine = { time: number | null; text: string; detail?: string }
export type JourneyStage = {
  id: 'signal' | 'order' | 'fill' | 'ledger'
  label: string
  /** 引擎没记这一段。 */
  missing: boolean
  lines: JourneyLine[]
}

export type JourneyTrade = { trip: Trip; gross: Dec; fee: Dec; net: Dec; closeTime: number }

const feesText = (costs: FillCost | undefined) =>
  costs?.fees.length ? costs.fees.map((fee) => `${fee.amount} ${fee.currency}`).join(' · ') : null

export function tripJourney(
  trade: JourneyTrade,
  instance: StrategyInstance,
  audit: readonly AuditRow[],
  costs: ReadonlyMap<BoardFill, FillCost>,
): JourneyStage[] {
  const { trip } = trade
  const ledgerIds = new Set(trip.fillIds)
  const fills = uniqueFills(instance.fills).filter((fill) => fill.ledgerId && ledgerIds.has(fill.ledgerId))
  const byLedger = new Map(fills.map((fill) => [fill.ledgerId!, fill]))
  const orderIds = new Set(fills.map((fill) => fill.clientOrderId))
  const orders = instance.orders.filter(
    (row) => row.instrumentId === trip.instrument && orderIds.has(row.clientOrderId),
  )
  const trace = audit.filter((row) => row.clientOrderId && orderIds.has(row.clientOrderId))

  const orderLines: JourneyLine[] = [
    ...orders.map((row) => ({
      time: row.tsLast,
      text: `${sideName(row.orderSide)} ${quantityText(instance, row.instrumentId, row.quantity)} @ ${row.price ?? (row.orderType === 'MARKET' ? t`市价` : row.orderType)}`,
      detail: `${row.clientOrderId} · ${orderStatus(row.orderStatus)}`,
    })),
    ...trace
      .filter((row) => row.stage === 'intent' || row.stage === 'gate' || row.stage === 'venue')
      .map((row) => ({ time: row.time, text: row.label, detail: row.detail })),
  ].sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))

  const fillLines: JourneyLine[] = trip.steps.map((step) => {
    const fee = feesText(costs.get(byLedger.get(step.fillId)!))
    return {
      time: step.time,
      text: `${step.effect === 'open' ? t`开仓` : t`平仓`} ${quantityText(instance, trip.instrument, step.qty, true)} @ ${averageText(instance, trip.instrument, step.price)}`,
      detail: fee ? t`手续费 ${fee}` : t`手续费引擎没记`,
    }
  })

  const currency = trip.pnlCurrency
  const ledgerLines: JourneyLine[] = [
    {
      time: trade.closeTime,
      text: t`毛盈亏 ${formatSignedMoney(trade.gross, currency)} ${currency}，净盈亏 ${formatSignedMoney(trade.net, currency)} ${currency}`,
      detail: trip.fees.length
        ? t`手续费 ${trip.fees.map((fee) => `${fee.amount} ${fee.currency}`).join(' · ')}`
        : t`手续费引擎没记`,
    },
    ...trace
      .filter((row) => row.stage === 'ledger')
      .map((row) => ({ time: row.time, text: row.label, detail: row.detail })),
  ]

  return [
    { id: 'signal', label: t({ message: '信号', context: '一笔交易的经过' }), missing: true, lines: [] },
    { id: 'order', label: t`下单`, missing: orderLines.length === 0, lines: orderLines },
    { id: 'fill', label: t`成交`, missing: fillLines.length === 0, lines: fillLines },
    { id: 'ledger', label: t`入账`, missing: false, lines: ledgerLines },
  ]
}
