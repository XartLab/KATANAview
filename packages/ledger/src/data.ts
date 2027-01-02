// SPDX-License-Identifier: AGPL-3.0-only
import { silentLogger, type Logger } from './logger.ts'
import { ZERO, type Dec } from './num.ts'
import { isConditionalOrder } from './types.ts'
import type { StrategyIndex } from './strategy-index.ts'
import type { StrategyAllocation } from './strategy-lots.ts'
import type {
  Account,
  Batch,
  AccountSnapshot,
  Cashflow,
  Changes,
  InstrumentSpec,
  Intent,
  LedgerRecords,
  Order,
  Playbook,
  ReconcileRun,
  StrategyVersion,
  Tag,
  Trade,
  TripReview,
} from './types.ts'

// 台账的内存快照：启动时从存储全量读进来，所有读与派生都读它；写入先在这里提交，再异步落盘（ledger-store.ts）。
// 只放活的记录，墓碑（deletedAt）进来就是删除。trades 另有三个索引：去重键、按（账户，品种）分组、分组的版本戳。

export type LedgerData = {
  strategies?: StrategyIndex
  strategyAllocations?: Map<string, StrategyAllocation>
  accounts: Map<string, Account>
  instruments: Map<string, InstrumentSpec>
  trades: Map<string, Trade>
  orders: Map<string, Order>
  cashflows: Map<string, Cashflow>
  batches: Map<string, Batch>
  playbooks: Map<string, Playbook>
  tags: Map<string, Tag>
  tripReviews: Map<string, TripReview>
  intents: Map<string, Intent>
  /** 客户端委托号不可复用；从意图和保留的批次重建，删除与撤销不释放。 */
  usedIntentIds: Set<string>
  strategyVersions: Map<string, StrategyVersion>
  accountSnapshots: Map<string, AccountSnapshot>
  reconcileRuns: Map<string, ReconcileRun>
  /** `账户\0去重键` → 成交 id */
  dedupe: Map<string, string>
  /** `账户\0去重键` → 资金流水 id */
  cashflowDedupe: Map<string, string>
  /** `账户\0品种` → 成交 id 们（未排序，含还没被接受的待确认批次） */
  groups: Map<string, Set<string>>
  /** 分组的版本戳：分组里任何成交 / 所属批次 / 品种规格变了就加一，派生缓存按它判断要不要重算。 */
  stamps: Map<string, number>
  /** 本地已经见过的最大 rev（读增量用）。 */
  rev: number
  /** 台账内最大的成交 seq。 */
  seq: number
}

export const emptyData = (): LedgerData => ({
  accounts: new Map(),
  instruments: new Map(),
  trades: new Map(),
  orders: new Map(),
  cashflows: new Map(),
  batches: new Map(),
  playbooks: new Map(),
  tags: new Map(),
  tripReviews: new Map(),
  intents: new Map(),
  usedIntentIds: new Set(),
  strategyVersions: new Map(),
  accountSnapshots: new Map(),
  reconcileRuns: new Map(),
  dedupe: new Map(),
  cashflowDedupe: new Map(),
  groups: new Map(),
  stamps: new Map(),
  rev: 0,
  seq: 0,
})

export const groupKey = (accountId: string, instrument: string) => `${accountId}\u0000${instrument}`
export const dedupeIndexKey = (accountId: string, key: string) => `${accountId}\u0000${key}`

const bump = (data: LedgerData, key: string) => data.stamps.set(key, (data.stamps.get(key) ?? 0) + 1)

function removeTrade(data: LedgerData, trade: Trade) {
  data.trades.delete(trade.id)
  if (trade.dedupeKey) data.dedupe.delete(dedupeIndexKey(trade.accountId, trade.dedupeKey))
  const key = groupKey(trade.accountId, trade.instrument)
  data.groups.get(key)?.delete(trade.id)
  bump(data, key)
}

function putTrade(data: LedgerData, trade: Trade) {
  const previous = data.trades.get(trade.id)
  if (previous) removeTrade(data, previous)
  if (trade.deletedAt !== null) return
  data.trades.set(trade.id, trade)
  if (trade.dedupeKey) data.dedupe.set(dedupeIndexKey(trade.accountId, trade.dedupeKey), trade.id)
  const key = groupKey(trade.accountId, trade.instrument)
  const set = data.groups.get(key) ?? new Set<string>()
  set.add(trade.id)
  data.groups.set(key, set)
  data.seq = Math.max(data.seq, trade.seq)
  bump(data, key)
}

function removeCashflow(data: LedgerData, cashflow: Cashflow) {
  data.cashflows.delete(cashflow.id)
  if (cashflow.dedupeKey) data.cashflowDedupe.delete(dedupeIndexKey(cashflow.accountId, cashflow.dedupeKey))
}

function putCashflow(data: LedgerData, cashflow: Cashflow) {
  const previous = data.cashflows.get(cashflow.id)
  if (previous) removeCashflow(data, previous)
  if (cashflow.deletedAt !== null) return
  data.cashflows.set(cashflow.id, cashflow)
  if (cashflow.dedupeKey) data.cashflowDedupe.set(dedupeIndexKey(cashflow.accountId, cashflow.dedupeKey), cashflow.id)
}

function putOther<T extends { deletedAt: number | null }>(map: Map<string, T>, id: string, record: T) {
  if (record.deletedAt === null) map.set(id, record)
  else map.delete(id)
}

/** 把一次写入（或读到的增量）并进内存快照。幂等：同一条记录再并一次结果不变。 */
export function applyChanges(data: LedgerData, changes: Changes) {
  if (
    data.strategies &&
    (changes.batches?.some(
      (b) => data.batches.has(b.id) && (b.ids.trades.length || b.ids.orders.length || b.ids.intents.length),
    ) ||
      changes.trades?.some((t) => data.trades.has(t.id)) ||
      changes.intents?.some((i) => data.intents.has(i.id)))
  )
    delete data.strategies
  for (const record of changes.accounts ?? []) {
    putOther(data.accounts, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.instruments ?? []) {
    putOther(data.instruments, record.ref, record)
    data.rev = Math.max(data.rev, record.rev)
    for (const key of data.groups.keys()) if (key.endsWith(`\u0000${record.ref}`)) bump(data, key)
  }
  for (const record of changes.trades ?? []) {
    putTrade(data, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.orders ?? []) {
    putOther(data.orders, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.cashflows ?? []) {
    putCashflow(data, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.playbooks ?? []) {
    putOther(data.playbooks, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.tags ?? []) {
    putOther(data.tags, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.tripReviews ?? []) {
    putOther(data.tripReviews, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.intents ?? []) {
    data.usedIntentIds.add(record.id)
    putOther(data.intents, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.strategyVersions ?? []) {
    putOther(data.strategyVersions, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.accountSnapshots ?? []) {
    putOther(data.accountSnapshots, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.reconcileRuns ?? []) {
    putOther(data.reconcileRuns, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
  }
  for (const record of changes.batches ?? []) {
    for (const id of record.ids.intents) data.usedIntentIds.add(id)
    putOther(data.batches, record.id, record)
    data.rev = Math.max(data.rev, record.rev)
    // 批次的状态变了（待确认→已接受、被撤销），它名下成交所在的分组都要重算
    for (const id of record.ids.trades) {
      const trade = data.trades.get(id)
      if (trade) bump(data, groupKey(trade.accountId, trade.instrument))
    }
  }
  if (data.strategies && !data.strategies.append(changes)) delete data.strategies
}

type FillHistory = { order: Order; qty: Dec; count: number; last: number }

/** 旧格式 4 的 partial 只记状态变化。再次成交仍是 partial，要查成交批次的入账时间。 */
function legacyTrigger({ order, qty, count, last }: FillHistory): boolean | undefined {
  const { events } = order
  if (!Array.isArray(events) || !count || typeof order.filledQty !== 'string' || !qty.eq(order.filledQty))
    return undefined
  let partial = -1
  let partials = 0
  let amended = -1
  let unknown = false
  for (const [index, event] of events.entries()) {
    if (!Number.isFinite(event?.time)) return undefined
    if (event.kind === 'partial') {
      partial = index
      partials++
    } else if (event.kind === 'amended') {
      // orderSteps 的存档字段名。只改随单腿不影响本单，读不懂的改单不能当作没改过。
      const fields = typeof event.note === 'string' ? event.note.split(/;\s*/) : []
      if (fields.length && fields.every((field) => /^(takeProfit|stopLoss) /.test(field))) continue
      amended = index
      unknown = !fields.some((field) => /^(qty|price|stop|trigger) /.test(field))
    }
  }
  if (partial < 0 || partials > count) return undefined
  if (partial > amended) return true
  if (partials < count) {
    // 最后一笔没有对应事件时，同毫秒内无法用第一次 partial 推断先后。
    const changedAt = events[amended]!.time
    if (!Number.isFinite(last) || last === changedAt) return undefined
    if (last > changedAt) return true
  }
  return unknown ? undefined : false
}

/** 只补旧条件单缺失的触发标记。先合并增量，才能看到同单之前的成交和批次。 */
export function applyLoaded(data: LedgerData, changes: Changes, log: Logger = silentLogger) {
  applyChanges(data, changes)
  let pending: Map<string, FillHistory> | undefined
  for (const order of changes.orders ?? []) {
    if (order.triggered !== undefined || !isConditionalOrder(order) || data.orders.get(order.id) !== order) continue
    if (order.state !== 'partial') order.triggered = false
    else {
      pending ??= new Map()
      pending.set(order.id, { order, qty: ZERO, count: 0, last: -Infinity })
    }
  }
  if (!pending) return
  for (const trade of data.trades.values()) {
    if (!trade.orderId || trade.kind !== 'fill') continue
    const fills = pending.get(trade.orderId)
    if (!fills) continue
    const { order } = fills
    const batch = data.batches.get(trade.batchId)
    if (batch?.state !== 'applied' || trade.accountId !== order.accountId || trade.instrument !== order.instrument)
      continue
    fills.qty = fills.qty.plus(trade.qty)
    fills.count++
    // trade.time 是行情时钟，模拟盘和回放的 trade.add 批次与改单事件才共用本机时钟。
    fills.last = Math.max(fills.last, batch.actionType === 'trade.add' ? batch.time : trade.time)
  }
  for (const fills of pending.values()) {
    const { order } = fills
    const triggered = legacyTrigger(fills)
    if (triggered === undefined) log.warn('ledger', `旧条件单 ${order.id} 的成交或改单历史不明，按未触发恢复`)
    order.triggered = triggered ?? false
  }
}

export function loadData(records: LedgerRecords, rev: number, log: Logger = silentLogger): LedgerData {
  const data = emptyData()
  applyLoaded(data, records, log)
  data.rev = Math.max(data.rev, rev)
  return data
}

/** 成交算不算数：所属批次是已应用的（待确认、已拒绝、已撤销的不进持仓与统计）。 */
export const isEffective = (data: LedgerData, trade: Trade): boolean =>
  data.batches.get(trade.batchId)?.state === 'applied'
