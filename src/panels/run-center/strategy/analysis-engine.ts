// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  parseDec,
  type Account,
  type Fee,
  type Intent,
  type InstrumentSpec,
  type Ledger,
  type Order,
  type TraceFill,
  type Trade,
} from '@katanaview/ledger'
import { formatHeldSize, heldSize, heldUnits, scaledQuantity } from '../held-size'
import {
  shownInstanceState,
  type EngineInstance,
  type EngineInstanceRecord,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import {
  engineTerms,
  commonPnlCurrency,
  directoryMultiplier,
  engineSpecIndex,
  symbolRef,
  type EngineDirectory,
  type EngineTerms,
} from '../../kit/engine-symbol'
import { costSource, readTraceData } from '../../ledger-tables/order-trace-view'
import { executionRows } from './execution-monitor'
import { orderOwner, intentStrategies } from '../../ledger-tables/attribution'
import { limitGapText } from '../../../connections/service/engine'
import {
  allOrders,
  instanceRows,
  instanceStateName,
  lockName,
  noStopLines,
  orderCheckName,
  scopedTo,
  unknownStateNote,
} from '../run-center-model'
import { rulerOf } from '../risk/drawdown-ruler'
import { drawdownText, runsLoose, stopGap } from '../watch-model'
import { engineKey, fillKey, orderKey } from './selection'
import type { BoardFill, BoardOrder, StrategyInstance } from './types'

// 限定同场所、同产品。引擎重复上报时不取最后一条，也不回退到别处的乘数。
function multipliers(snapshot: EngineSnapshot) {
  const result = new Map<string, string | null>()
  for (const { instrumentId, multiplier } of snapshot.instruments) {
    const key = symbolRef(instrumentId)
    result.set(key, !result.has(key) && parseDec(multiplier)?.gt(0) ? multiplier : null)
  }
  return result
}

// 一笔委托号或成交号对应多条记录时，不让后读到的覆盖前一条。
function unique<T>(map: Map<string, T | null>, key: string, item: T) {
  map.set(key, map.has(key) ? null : item)
}

function indexLedger(ledger: Ledger, account: string, direct: boolean) {
  const records = ledger.queryAll({ kind: 'intents' }) as Intent[]
  const intents = new Map(records.map((x) => [x.id, x]))
  const owners = intentStrategies(records)
  const byId = new Map<string, Order | null>()
  const orders = new Map<string, Order | null>()
  const fills = new Map<string, Map<string, Trade | null>>()
  for (const order of ledger.queryAll({ kind: 'orders', account }) as Order[]) {
    const key = direct
      ? order.id
      : order.exchangeOrderId &&
        orderKey({ instrumentId: symbolRef(order.instrument), clientOrderId: order.exchangeOrderId })
    if (order.accountId !== account || order.deletedAt !== null) continue
    unique(byId, order.id, order)
    if (key) unique(orders, key, order)
  }
  for (const trade of ledger.queryAll({ kind: 'trades', account }) as Trade[]) {
    const key = direct ? trade.id : trade.execId
    if (!key || !trade.orderId || trade.accountId !== account || trade.kind !== 'fill' || trade.deletedAt !== null)
      continue
    const byId = fills.get(trade.orderId) ?? new Map<string, Trade | null>()
    unique(byId, key, trade)
    fills.set(trade.orderId, byId)
  }
  return { account, owners, orders, fills, byId, intents }
}

type LedgerIndex = ReturnType<typeof indexLedger>

function findOrder(index: LedgerIndex | undefined, direct: boolean, row: BoardOrder | BoardFill) {
  const key = direct ? row.venueOrderId : orderKey(row)
  if (!index || !key) return
  const order = index.orders.get(key)
  if (!order || symbolRef(order.instrument) !== row.instrumentId) return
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
      if (!trade || symbolRef(trade.instrument) !== order.instrumentId) continue
      const key = fillKey({ instrumentId: order.instrumentId, clientOrderId: order.clientOrderId, tradeId })
      if (known.has(key)) continue
      known.add(key)
      const fee = trade.fees.length === 1 && trade.fees[0].kind === 'commission' ? trade.fees[0] : null
      const row = {
        strategyId: order.strategyId,
        instrumentId: order.instrumentId,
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

// 运行异常与订单生命周期独立。只取这台实例的明确信号，全局锁不能分摊给每台机器人。
function monitorReasons(
  instance: EngineInstance,
  snapshot: EngineSnapshot,
  record: EngineInstanceRecord | undefined,
): string[] {
  const { id, drawdown } = instance
  const state = shownInstanceState(instance)
  const reasons = new Set<string>()
  const locks = snapshot.engine.locks?.filter((lock) => lock.id === id) ?? []
  if (state === 'error' || state === 'risk_paused') reasons.add(instanceStateName(state))
  const unknown = unknownStateNote(instance)
  if (unknown) reasons.add(unknown)
  for (const { lock, why, effect } of locks) {
    reasons.add([lockName(lock), why, effect].filter(Boolean).join(' · '))
  }
  for (const item of snapshot.engine.exceptions ?? []) {
    if (item.strategy_id !== id || (item.action !== 'confirm' && item.action !== 'venue')) continue
    const action = item.action === 'venue' ? t`需到交易所处理` : t`待确认`
    reasons.add([action, item.why, item.todo].filter(Boolean).join(' · '))
  }
  if (state !== 'stopped' && drawdown) {
    if (drawdown.tripped && !locks.some((lock) => lock.lock === 'drawdown')) {
      const line = drawdownText(instance, drawdown.currency)
      reasons.add(
        [lockName('drawdown'), line.set && line.text !== drawdown.reason ? line.text : null]
          .filter(Boolean)
          .join(' · '),
      )
    }
    if (drawdown.reason && !locks.some((lock) => lock.why === drawdown.reason)) {
      reasons.add(t`只许减仓 · ${drawdown.reason}`)
    }
  }
  if (instance.closeUnfinished) reasons.add(t`上次平仓没平完`)
  if (runsLoose(instance, record)) {
    const missing = record?.limitsMissing?.map(limitGapText).join(' · ')
    reasons.add([t`限额没落实`, missing].filter(Boolean).join(' · '))
  }
  for (const line of noStopLines(instance)) {
    if (!line.byDesign) reasons.add(line.text)
  }
  if (state !== 'stopped' && state !== 'paused') {
    for (const plan of snapshot.strategies) {
      if (plan.strategyId !== id || plan.done) continue
      for (const feed of plan.dataFeeds ?? []) if (!feed.ok) reasons.add(t`行情未更新 · ${feed.waitingFor}`)
      const error = plan.errors.at(-1)
      if (error) reasons.add(t`计划报错 · ${error}`)
    }
  }
  // note 是引擎的说明，不解析文字猜测暂停、停止的原因。
  if (reasons.size && instance.note) reasons.add(instance.note)
  return [...reasons]
}

export function engineInstances(
  view: EngineView | null,
  ledger: Ledger | null,
  catalog?: EngineDirectory,
): StrategyInstance[] {
  if (view?.link !== 'connected' || !view.snapshot) return []
  const { snapshot } = view
  const accounts = ledger ? (ledger.queryAll({ kind: 'accounts' }) as Account[]) : []
  const specs = ledger ? engineSpecIndex(ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]) : undefined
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
    const ruler = rulerOf(snapshot, instance, view.receivedAt ?? snapshot.engine.ts ?? 0)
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
    const costSpecs = new Map<string, Pick<EngineTerms, 'kind' | 'quote'>>()
    const instrumentTerms = new Map<string, EngineTerms | null>()
    const qty = (instrument: string, value: string) => {
      const ref = symbolRef(instrument)
      const spec = engineTerms(instrument, catalog, specs)
      instrumentTerms.set(ref, spec)
      const multiplier = !scale ? null : scale.has(ref) ? scale.get(ref) : directoryMultiplier(instrument, catalog)
      const quantity = direct ? value : multiplier && spec ? scaledQuantity(value, multiplier) : null
      if (quantity === null) {
        raw.add(ref)
        return value
      }
      if (spec) {
        const { kind, quote, base } = spec
        quantityUnits.set(ref, kind === 'stock' ? t`股` : kind === 'inverse' ? quote : base)
        // 网关委托、成交按台账认领，不能把未知归属的回报当作镜像记录。
        if (!direct) costSpecs.set(ref, { kind, quote })
      }
      return quantity
    }
    const positionSizes = new Map<string, { text: string; hint?: string }>()
    const positions = rows.positions.map((row) => {
      const instrumentId = symbolRef(row.instrumentId)
      const quantity = qty(row.instrumentId, row.quantity)
      positionSizes.set(
        `${instrumentId}|${row.positionSide}`,
        units === 'unknown'
          ? heldSize(units, row.instrumentId, row.quantity, catalog, specs)
          : formatHeldSize(
              row.instrumentId,
              row.quantity,
              raw.has(instrumentId) ? null : quantity,
              direct,
              catalog,
              specs,
            ),
      )
      return { ...row, instrumentId, quantity }
    })
    const orders: BoardOrder[] = allOrders(rows, rows.orders.length).map((row) => {
      const order: BoardOrder = {
        ...row,
        instrumentId: symbolRef(row.instrumentId),
        quantity: qty(row.instrumentId, row.quantity),
        filledQty: qty(row.instrumentId, row.filledQty),
      }
      // 计划、成交和母子委托必须共用同一数量口径。先限定账户，避免把另一账户的计划挂在同名实例上。
      if (row.executionPlan) {
        const plan = row.executionPlan
        if (plan.account !== account || plan.id !== row.planId) delete order.executionPlan
        else
          order.executionPlan = {
            ...plan,
            versions: plan.versions.map((version) => ({
              ...version,
              totalQty: qty(row.instrumentId, version.totalQty),
              slices: version.slices.map((slice) => ({ ...slice, qty: qty(row.instrumentId, slice.qty) })),
            })),
          }
      }
      if (row.preTrade) {
        const trial = row.preTrade
        if (
          trial.account !== account ||
          symbolRef(trial.instrument) !== order.instrumentId ||
          trial.side !== row.orderSide
        ) {
          delete order.preTrade
          delete order.submitMid
        } else order.preTrade = { ...trial, instrument: order.instrumentId, qty: qty(row.instrumentId, trial.qty) }
      }
      const ledgerId = findOrder(index, direct, order)
      const linked = ledgerId ? index?.byId.get(ledgerId) : null
      const source = direct ? linked : null
      const executionMethod =
        linked && index && linked.side?.toUpperCase() === row.orderSide
          ? costSource(linked, index.byId, index, id)?.method
          : undefined
      const twap = linked?.slice?.method
      if (executionMethod === 'twap' && twap?.kind === 'twap') {
        const seconds = parseDec(twap.timeInterval)
        const ms = seconds?.times(1000).toNumber()
        if (ms !== undefined && Number.isSafeInteger(ms) && ms > 0) order.twapIntervalMs = ms
        const account = matches[0]
        if (
          source?.slice &&
          !account?.external &&
          (account?.source === 'paper' || account?.source === 'replay') &&
          parseDec(source.qty)?.eq(order.quantity)
        ) {
          order.localTwap = { source: account.source, run: source.slice, replayAt: account.replay?.lastTime }
        }
      }
      if (!source) return { ...order, ledgerId, executionMethod }
      const events = source.events ?? []
      return {
        ...order,
        ledgerId,
        executionMethod,
        parentLedgerId: source.parentId ?? undefined,
        submittedAt: events.find((e) => e.kind === 'sent')?.time ?? row.submittedAt,
        ackAt: events.find((e) => e.kind === 'ack')?.time ?? row.ackAt,
        rejectedAt:
          events.find((e) => e.kind === 'rejected')?.time ??
          (source.state === 'rejected' ? (source.endedAt ?? undefined) : row.rejectedAt),
        amendments: events.filter((e) => e.kind === 'amended'),
        endTime: source.endedAt ?? undefined,
        lastEvent: events.at(-1)?.note,
      }
    })
    // 镜像只报父子关系时不推断算法名称。复用进度表已经核过的账户、方向、数量与母单关系。
    if (orders.some((o) => o.parentClientId || o.parentLedgerId)) {
      for (const row of executionRows(orders, 0, null)) {
        if (row.conflict || !row.children.length) continue
        row.order.executionMethod ??= 'split'
        const linked = (o: BoardOrder) => {
          const mirror = o.ledgerId && index?.byId.get(o.ledgerId)
          return (
            mirror &&
            mirror.side?.toUpperCase() === o.orderSide &&
            parseDec(mirror.qty)?.eq(o.quantity) &&
            (!mirror.parentId || o === row.order || mirror.parentId === row.order.ledgerId)
          )
        }
        const parentId = !direct && linked(row.order) && row.children.every(linked) ? row.order.ledgerId : undefined
        for (const child of row.children) {
          child.executionMethod ??= 'split'
          if (parentId) child.parentLedgerId = parentId
        }
      }
    }
    const fills: BoardFill[] = rows.fills.map((row) => {
      const fill = { ...row, instrumentId: symbolRef(row.instrumentId), lastQty: qty(row.instrumentId, row.lastQty) }
      const owner = findOrder(index, direct, fill)
      const trade = owner ? index?.fills.get(owner)?.get(row.tradeId) : null
      return { ...fill, ledgerId: trade && symbolRef(trade.instrument) === fill.instrumentId ? trade.id : undefined }
    })
    if (snapshot.fillsTruncated && index) appendHistory(fills, orders, index)
    fills.sort((a, b) => (b.tsEvent ?? 0) - (a.tsEvent ?? 0))
    return {
      id,
      daily: { value: instance.pnlToday, currency: commonPnlCurrency(instance.symbols, catalog, specs) },
      engine: engineKey(view),
      catalogId: instance.catalogId,
      catalogVersion: instance.catalogVersion,
      ...(versionDate ? { versionDate } : {}),
      name,
      account,
      ledgerAccountId: index?.account,
      // 回撤线锁着时引擎只许减仓、实例状态不变：分析里按风控暂停写。
      state: instanceStateName(shownInstanceState(instance)),
      monitorReasons: monitorReasons(instance, snapshot, view.records[id]),
      fillsToday: instance.fillsToday,
      limits: instance.ownLimits,
      drawdownLine: ruler.line,
      drawdownGap: stopGap(ruler, null),
      symbols: instance.symbols.map(symbolRef),
      positions,
      positionSizes,
      orders,
      fills,
      fillsTruncated: snapshot.fillsTruncated,
      rawQuantitySymbols: [...raw],
      quantityUnits,
      costSpecs,
      instrumentTerms,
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

// 镜像会省略零费。只用同一笔成交的明报费用补空值，不推断费用为零。
export function fillFees(
  fill: BoardFill,
  trade?: Pick<TraceFill, 'time' | 'qty' | 'price' | 'fees' | 'side' | 'execId'>,
): Fee[] {
  if (trade?.fees.length) return trade.fees
  if (fill.commission === null || !parseDec(fill.commission) || !fill.commissionCurrency?.trim()) return []
  if (
    trade &&
    ((trade.execId !== fill.tradeId && fill.ledgerId !== fill.tradeId) ||
      trade.side.toUpperCase() !== fill.orderSide ||
      trade.time !== fill.tsEvent ||
      !parseDec(fill.lastQty)?.eq(trade.qty) ||
      !parseDec(fill.lastPx)?.eq(trade.price))
  )
    return []
  return [{ kind: 'commission', currency: fill.commissionCurrency, amount: fill.commission }]
}

// 只补当前引擎能核实的父号和费用，不写回台账。
export function traceFromEngine(ledger: Ledger, source: EngineView | null, id: string | undefined) {
  const data = readTraceData(ledger)
  const target = id ? data.orders.find((o) => o.id === id) : undefined
  if (!source || (id && !target) || (!id && !source.snapshot?.orders.some((o) => o.parentClientId))) return { data }
  const matches = engineInstances(source, ledger).filter(
    (i) =>
      i.ledgerAccountId &&
      ledger.accountById(i.ledgerAccountId)?.external?.provider === 'engine' &&
      (!target || (i.ledgerAccountId === target.accountId && i.orders.some((o) => o.ledgerId === id))),
  )
  if (!matches.length || (target && matches.length !== 1)) return { data }
  const byId = new Map<string, BoardOrder | null>()
  for (const row of matches) for (const order of row.orders) if (order.ledgerId) unique(byId, order.ledgerId, order)
  const parents = new Map<string, string>()
  for (const [child, order] of byId) {
    const parent = order?.parentLedgerId
    if (parent && byId.get(parent)) parents.set(child, parent)
  }
  if (parents.size)
    data.orders = data.orders.map((o) => {
      const parentId = parents.get(o.id)
      return parentId && !o.parentId ? { ...o, parentId } : o
    })
  if (!target) return { data, parents }
  const instance = matches[0]!
  const reported = new Set<string>()
  const fills = new Map<string, BoardFill | null>()
  for (const fill of instance.fills) if (fill.ledgerId) unique(fills, fill.ledgerId, fill)
  const trades = data.trades.map((trade) => {
    if (
      trade.fees.length ||
      trade.accountId !== target.accountId ||
      symbolRef(trade.instrument) !== symbolRef(target.instrument)
    )
      return trade
    const fill = fills.get(trade.id)
    if (!fill || fill.instrumentId !== symbolRef(trade.instrument) || fill.strategyId !== instance.id) return trade
    const fees = fillFees(fill, trade)
    if (!fees.length) return trade
    reported.add(trade.id)
    return { ...trade, fees }
  })
  return { data: { ...data, trades }, instance, parents, reported }
}
