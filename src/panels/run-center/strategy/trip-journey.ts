// SPDX-License-Identifier: AGPL-3.0-only
import { formatSignedMoney, type Dec, type Trip } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { sideName } from '../run-center-model'
import { averageText, orderStatus, orderTypeName, quantityText } from './activity'
import { uniqueFills } from './analysis'
import type { AuditRow, BoardFill, BoardOrder, FillCost, StrategyInstance } from './types'

// 复盘里点一笔交易，在同一个面板里看它开仓、平仓各自从下单、成交到入账的经过。
// 每一段只用快照和台账里有的：引擎没记的写「引擎没记」，不推测、不补。信号：引擎只留最近一根 K 线的决定（snapshot.strategies[].decision），
// 不存每笔交易当时的信号，所以界面上只统一写一句没记，不进这里。

export type JourneyLine = { time: number | null; text: string; detail?: string }
export type JourneyStage = {
  id: 'order' | 'fill' | 'ledger'
  label: string
  /** 空的就是引擎没记这一段。 */
  lines: JourneyLine[]
}
/** 开仓那一段、平仓那一段；进出几次都归在各自那一段里，按时间排。 */
export type JourneyPhase = { id: 'open' | 'close'; label: string; stages: JourneyStage[] }

export type JourneyTrade = { trip: Trip; gross: Dec; fee: Dec; net: Dec; closeTime: number }

const feesText = (fees: readonly { amount: string; currency: string }[] | undefined) =>
  fees?.length ? fees.map((fee) => `${fee.amount} ${fee.currency}`).join(' · ') : null

export function tripJourney(
  trade: JourneyTrade,
  instance: StrategyInstance,
  audit: readonly AuditRow[],
  costs: ReadonlyMap<BoardFill, FillCost>,
): JourneyPhase[] {
  const { trip } = trade
  const currency = trip.pnlCurrency
  const fills = new Map(
    uniqueFills(instance.fills.filter((fill) => fill.instrumentId === trip.instrument)).flatMap((fill) =>
      fill.ledgerId ? [[fill.ledgerId, fill]] : [],
    ),
  )
  const byTime = (lines: JourneyLine[]) => lines.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity))

  const phase = (id: JourneyPhase['id'], label: string): JourneyPhase => {
    const steps = trip.steps.filter((step) => step.effect === id)
    const orderIds = new Set(steps.flatMap((step) => fills.get(step.fillId)?.clientOrderId ?? []))
    const trace = audit.filter(
      (row) =>
        row.clientOrderId &&
        orderIds.has(row.clientOrderId) &&
        row.instrumentId === trip.instrument &&
        row.accountId === trip.accountId &&
        (row.instanceId === undefined || row.instanceId === instance.id),
    )

    const orderLines = byTime([
      ...instance.orders
        .filter((row) => row.instrumentId === trip.instrument && orderIds.has(row.clientOrderId))
        .map((row) => {
          const [side, quantity] = [sideName(row.orderSide), quantityText(instance, row.instrumentId, row.quantity)]
          const type = orderTypeText(row)
          return {
            time: row.tsLast,
            text: t`${side} ${quantity}，${type}`,
            detail: t`${orderStatus(row.orderStatus)} · 单号 ${row.clientOrderId}`,
          }
        }),
      ...trace.flatMap((row): JourneyLine[] => {
        if (row.stage === 'intent') return [{ time: row.time, text: t`策略要求下单` }]
        if (row.stage === 'gate') return [{ time: row.time, text: t`下单前检查：${row.detail}` }]
        if (row.stage !== 'venue') return []
        return [
          {
            time: row.time,
            text: t`交易所：${row.label}`,
            ...(row.detail === row.instrumentId ? {} : { detail: row.detail }),
          },
        ]
      }),
    ])

    const feeOf = (step: Trip['steps'][number]) => feesText(costs.get(fills.get(step.fillId)!)?.fees)
    const fillLines = steps.map((step) => {
      const [quantity, price] = [
        quantityText(instance, trip.instrument, step.qty, true),
        averageText(instance, trip.instrument, step.price),
      ]
      const fee = feeOf(step)
      return {
        time: step.time,
        text: id === 'open' ? t`开仓 ${quantity}，成交价 ${price}` : t`平仓 ${quantity}，成交价 ${price}`,
        detail: fee ? t`手续费 ${fee}` : t`手续费引擎没记`,
      }
    })

    const count = steps.length
    const times = trace.flatMap((row) => (row.stage === 'ledger' && row.time !== null ? [row.time] : []))
    const booked = times.length > 0 ? Math.max(...times) : null
    const [gross, net] = [trade.gross, trade.net].map((value) => `${formatSignedMoney(value, currency)} ${currency}`)
    const ledgerLines: JourneyLine[] =
      count === 0
        ? []
        : id === 'open'
          ? [{ time: booked, text: t`${count} 笔开仓成交记进台账，还没有盈亏` }]
          : [
              {
                time: booked ?? trade.closeTime,
                text: t`${count} 笔平仓成交记进台账，净盈亏 ${net}`,
                detail: t`毛盈亏 ${gross}，开平手续费共 ${feesText(trip.fees) ?? t`引擎没记`}`,
              },
            ]
    return {
      id,
      label,
      stages: [
        { id: 'order', label: t`下单`, lines: orderLines },
        { id: 'fill', label: t`成交`, lines: fillLines },
        { id: 'ledger', label: t`入账`, lines: ledgerLines },
      ],
    }
  }

  return [phase('open', t`开仓`), phase('close', t`平仓`)]
}

/** 单子的类型和价位，说成一句：「止损市价单，触发价 95」。 */
function orderTypeText(order: Pick<BoardOrder, 'orderType' | 'price' | 'triggerPrice'>): string {
  const trigger = order.triggerPrice == null ? '' : t`，触发价 ${order.triggerPrice}`
  const limit = order.price == null ? '' : t`，限价 ${order.price}`
  return `${orderTypeName(order.orderType)}${trigger}${limit}`
}
