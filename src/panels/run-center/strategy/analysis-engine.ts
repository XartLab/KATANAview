// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseDec, type Account, type Ledger, type Order, type Trade } from '@katanaview/ledger'
import { formatHeldSize, heldSize, heldUnits, scaledQuantity } from '../held-size'
import { boardOf } from '@katanaview/market/rules'
import { shownInstanceState, type EngineSnapshot, type EngineView } from '@katanaview/market/wire/engine'
import { okxSymbol, symbolRef } from '../../kit/engine-symbol'
import { orderOwner, readIntentStrategies } from '../../ledger-tables/attribution'
import {
  quoteCurrencyOf,
  allOrders,
  instanceRows,
  instanceStateName,
  orderCheckName,
  scopedTo,
} from '../run-center-model'
import { engineKey, fillKey, orderKey } from './selection'
import type { BoardFill, BoardOrder, StrategyInstance } from './types'

// 与 packages/service/src/engines/engine-ledger.ts 一致。镜像的 OKX 和 A 股数量经过合约乘数，
// 本地网关（engine-feed.ts）推送的本来就是台账数量。没有规格不猜单位。
function multipliers(snapshot: EngineSnapshot) {
  const result = new Map<string, string>()
  for (const { instrumentId, multiplier } of snapshot.instruments) {
    const [code, venue] = instrumentId.split('.')
    if (symbolRef(instrumentId) === instrumentId && !(venue && boardOf(venue, code))) continue
    if (parseDec(multiplier)?.gt(0)) result.set(instrumentId, multiplier)
  }
  return result
}

// 一笔委托号或成交号对应多条记录时，不让后读到的覆盖前一条。
function unique<T>(map: Map<string, T | null>, key: string, item: T) {
  map.set(key, map.has(key) ? null : item)
}

function indexLedger(ledger: Ledger, account: string, direct: boolean) {
  const owners = readIntentStrategies(ledger)
  const orders = new Map<string, Order | null>()
  const fills = new Map<string, Map<string, Trade | null>>()
  for (const order of ledger.queryAll({ kind: 'orders', account }) as Order[]) {
    const key = direct
      ? order.id
      : order.exchangeOrderId && orderKey({ instrumentId: order.instrument, clientOrderId: order.exchangeOrderId })
    if (key && order.accountId === account && order.deletedAt === null) unique(orders, key, order)
  }
  for (const trade of ledger.queryAll({ kind: 'trades', account }) as Trade[]) {
    const key = direct ? trade.id : trade.execId
    if (!key || !trade.orderId || trade.accountId !== account || trade.kind !== 'fill' || trade.deletedAt !== null)
      continue
    const byId = fills.get(trade.orderId) ?? new Map<string, Trade | null>()
    unique(byId, key, trade)
    fills.set(trade.orderId, byId)
  }
  return { account, owners, orders, fills }
}

type LedgerIndex = ReturnType<typeof indexLedger>

function findOrder(index: LedgerIndex | undefined, direct: boolean, row: BoardOrder | BoardFill) {
  const key = direct ? row.venueOrderId : orderKey(row)
  if (!index || !key) return
  const order = index.orders.get(key)
  if (!order || order.instrument !== row.instrumentId) return
  if (
    direct &&
    (order.clientId !== row.clientOrderId || !order.intentId || index.owners.get(order.intentId) !== row.strategyId)
  )
    return
  const owner = orderOwner(order, index.owners)
  if (owner.kind === 'strategy' && owner.name === row.strategyId) return order.id
}

// 引擎只保留最近一段时，桥把分页历史写回台账。只取本实例当前委托的可核对成交。
function appendHistory(fills: BoardFill[], orders: BoardOrder[], index: LedgerIndex) {
  const known = new Set(fills.map(fillKey))
  for (const order of orders) {
    if (!order.ledgerId) continue
    for (const [tradeId, trade] of index.fills.get(order.ledgerId) ?? []) {
      if (!trade || trade.instrument !== order.instrumentId) continue
      const key = fillKey({ instrumentId: trade.instrument, clientOrderId: order.clientOrderId, tradeId })
      if (known.has(key)) continue
      known.add(key)
      const fee = trade.fees.length === 1 && trade.fees[0].kind === 'commission' ? trade.fees[0] : null
      const row = {
        strategyId: order.strategyId,
        instrumentId: trade.instrument,
        clientOrderId: order.clientOrderId,
        venueOrderId: order.venueOrderId,
        orderSide: trade.side.toUpperCase(),
        tradeId,
        ledgerId: trade.id,
        lastQty: trade.qty,
        lastPx: trade.price,
        commission: fee?.amount ?? null,
        commissionCurrency: fee?.currency ?? null,
        tsEvent: trade.time,
        fromLedger: true,
      }
      fills.push(row)
    }
  }
}

export function engineInstances(view: EngineView | null, ledger: Ledger | null): StrategyInstance[] {
  if (view?.link !== 'connected' || !view.snapshot) return []
  const { snapshot } = view
  const accounts = ledger ? (ledger.queryAll({ kind: 'accounts' }) as Account[]) : []
  const indexes = new Map<string, LedgerIndex>()
  const units = heldUnits(snapshot)
  const direct = units === 'base'
  const scale = Array.isArray(units) ? multipliers(snapshot) : null
  const pricePlaces = new Map<string, number>()
  for (const { instrumentId, priceIncrement } of snapshot.instruments) {
    const tick = parseDec(priceIncrement)
    if (tick?.gt(0)) pricePlaces.set(symbolRef(instrumentId), tick.decimalPlaces() ?? 0)
  }
  const { accountId } = snapshot.account
  const live = ['okx-live', 'gateway'].includes(snapshot.engine.exec)
  const ref = `engine:${accountId}:${live ? 'live' : 'demo'}`
  return instanceRows(snapshot).map(({ instance, name, versionDate }) => {
    const { id, account } = instance
    const rows = scopedTo(snapshot, id)
    // ops.ts 的 accountFor 允许账户编号或名称。本机直连不能回退到同名镜像，反之亦然。
    const matches = accounts.filter((row) =>
      direct
        ? row.external?.provider !== 'engine' && (row.id === account || row.name === account)
        : accountId &&
          account === accountId &&
          row.external?.provider === 'engine' &&
          row.external.ref === ref &&
          row.source === (live ? 'live' : 'sim'),
    )
    let index: LedgerIndex | undefined
    if (ledger && matches.length === 1) {
      const key = matches[0].id
      index = indexes.get(key) ?? indexLedger(ledger, key, direct)
      indexes.set(key, index)
    }
    const raw = new Set<string>()
    const quantityUnits = new Map<string, string>()
    const costSpecs = new Map<string, { kind: 'spot' | 'linear' | 'inverse'; quote: string }>()
    const qty = (instrument: string, value: string) => {
      if (direct) {
        const base = okxSymbol.exec(instrument)?.[1]
        if (base) quantityUnits.set(symbolRef(instrument), base)
        return value
      }
      const multiplier = scale?.get(instrument)
      if (multiplier) {
        const match = okxSymbol.exec(instrument)
        const base = match?.[1]
        // 币本位合约乘出来是美元数
        if (base) quantityUnits.set(symbolRef(instrument), match[3] && match[2] === 'USD' ? match[2] : base)
        // 数量已按引擎的乘数换成基础数量，面值就是 1；计价币从品种名来。认不出的（没有乘数、不是 OKX 的名字）不给规格。
        if (match && ['USDT', 'USDC', 'USD'].includes(match[2]))
          costSpecs.set(symbolRef(instrument), {
            kind: match[3] ? (match[2] === 'USD' ? 'inverse' : 'linear') : 'spot',
            quote: match[2],
          })
        return scaledQuantity(value, multiplier) ?? value
      }
      raw.add(symbolRef(instrument))
      return value
    }
    const positionSizes = new Map<string, { text: string; hint?: string }>()
    const positions = rows.positions.map((row) => {
      const instrumentId = symbolRef(row.instrumentId)
      const quantity = qty(row.instrumentId, row.quantity)
      positionSizes.set(
        `${instrumentId}|${row.positionSide}`,
        units === 'unknown'
          ? heldSize(units, row.instrumentId, row.quantity)
          : formatHeldSize(row.instrumentId, row.quantity, raw.has(instrumentId) ? null : quantity, direct),
      )
      return { ...row, instrumentId, quantity }
    })
    const orders = allOrders(rows, rows.orders.length).map((row) => {
      const order = {
        ...row,
        instrumentId: symbolRef(row.instrumentId),
        quantity: qty(row.instrumentId, row.quantity),
        filledQty: qty(row.instrumentId, row.filledQty),
      }
      const ledgerId = findOrder(index, direct, order)
      const source = direct && ledgerId ? index?.orders.get(ledgerId) : null
      if (!source) return { ...order, ledgerId }
      const events = source.events ?? []
      return {
        ...order,
        ledgerId,
        parentLedgerId: source.parentId ?? undefined,
        submittedAt: events.find((e) => e.kind === 'sent')?.time ?? row.submittedAt,
        ackAt: events.find((e) => e.kind === 'ack')?.time ?? row.ackAt,
        amended: events.some((e) => e.kind === 'amended'),
        endTime: source.endedAt ?? undefined,
        lastEvent: events.at(-1)?.note,
      }
    })
    const fills: BoardFill[] = rows.fills.map((row) => {
      const fill = { ...row, instrumentId: symbolRef(row.instrumentId), lastQty: qty(row.instrumentId, row.lastQty) }
      const owner = findOrder(index, direct, fill)
      const trade = owner ? index?.fills.get(owner)?.get(row.tradeId) : null
      return { ...fill, ledgerId: trade?.instrument === fill.instrumentId ? trade.id : undefined }
    })
    if (snapshot.fillsTruncated && index) appendHistory(fills, orders, index)
    fills.sort((a, b) => (b.tsEvent ?? 0) - (a.tsEvent ?? 0))
    const currencies = new Set(instance.symbols.map((symbol) => quoteCurrencyOf(symbol)))
    return {
      id,
      daily: { value: instance.pnlToday, currency: currencies.size === 1 ? ([...currencies][0] ?? null) : null },
      engine: engineKey(view),
      catalogId: instance.catalogId,
      catalogVersion: instance.catalogVersion,
      ...(versionDate ? { versionDate } : {}),
      name,
      account,
      ledgerAccountId: index?.account,
      // 回撤线锁着时引擎只许减仓、实例状态不变：分析里按风控暂停写。
      state: instanceStateName(shownInstanceState(instance)),
      symbols: instance.symbols.map(symbolRef),
      positions,
      positionSizes,
      orders,
      fills,
      fillsTruncated: snapshot.fillsTruncated,
      rawQuantitySymbols: [...raw],
      quantityUnits,
      costSpecs,
      pricePlaces,
      audit: (view.orderRejects ?? [])
        .filter((reject) => reject.instance === id)
        .map((reject) => ({
          id: `reject:${reject.at}:${reject.clientOrderId}`,
          time: reject.at,
          label: t`网关拒单`,
          detail: `${orderCheckName(reject.check)} · ${reject.reason}`,
          clientOrderId: reject.clientOrderId,
        })),
    }
  })
}
