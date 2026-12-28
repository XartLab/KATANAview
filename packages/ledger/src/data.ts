// SPDX-License-Identifier: AGPL-3.0-only
import { isConditionalOrder } from './types.ts'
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

function putOther<T extends { deletedAt: number | null }>(map: Map<string, T>, id: string, record: T) {
  if (record.deletedAt === null) map.set(id, record)
  else map.delete(id)
}

/** 把一次写入（或读到的增量）并进内存快照。幂等：同一条记录再并一次结果不变。 */
export function applyChanges(data: LedgerData, changes: Changes) {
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
    putOther(data.cashflows, record.id, record)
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
}

/** 旧版格式 4 没有触发标记。只有读到缺字段的条件单才从部分成交恢复，改单写的 false 必须保留。 */
export function applyLoaded(data: LedgerData, changes: Changes) {
  for (const order of changes.orders ?? []) {
    if (order.triggered === undefined && isConditionalOrder(order)) order.triggered = order.state === 'partial'
  }
  applyChanges(data, changes)
}

export function loadData(records: LedgerRecords, rev: number): LedgerData {
  const data = emptyData()
  applyLoaded(data, records)
  data.rev = Math.max(data.rev, rev)
  return data
}

/** 成交算不算数：所属批次是已应用的（待确认、已拒绝、已撤销的不进持仓与统计）。 */
export const isEffective = (data: LedgerData, trade: Trade): boolean =>
  data.batches.get(trade.batchId)?.state === 'applied'
