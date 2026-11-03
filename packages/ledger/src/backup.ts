// SPDX-License-Identifier: AGPL-3.0-only
import { runConsistency } from './actions.ts'
import { isMessage } from './message.ts'
import { normalize } from './num.ts'
import {
  ACCOUNT_SOURCES,
  emptyRecords,
  INSTRUMENT_KINDS,
  INTENT_BYS,
  INTENT_VERDICTS,
  LEDGER_FORMAT,
  RECONCILE_LAYERS,
  RECONCILE_STATUSES,
  RECORD_KINDS,
  SNAPSHOT_REASONS,
  SNAPSHOT_SOURCES,
  TAG_GROUPS,
  type LedgerRecords,
  type Message,
  type ReconcileRun,
} from './types.ts'

// 整库导出与导入（决策记录 0014，#236 决定 1：格式对不上时不清库，只读，先导出）。
// 一个 JSON 文件：{ kind, version, exportedAt, counts, records }。选 JSON 而不是一包 CSV：成交里的手续费是嵌套数组、
// 批次里有 id 列表，CSV 要摊平再拼回去，往返容易丢；单文件也不用 zip 依赖。给表格软件看的成交 CSV 另有（csv.ts）。
// 版本号是库里记的格式版本：台账锁住（库是别的版本）时导出的是库里原样的记录，版本写那个旧版本——
// 这份代码不认它，但文件留住了数据，用写出它的那一版就能读回去。导入只认当前版本，不迁移。

export const BACKUP_KIND = 'katana-ledger-backup'

export type Backup = {
  kind: typeof BACKUP_KIND
  version: number
  exportedAt: number
  counts: Record<string, number>
  records: LedgerRecords
}

export function serializeBackup(records: LedgerRecords, version: number, exportedAt: number): string {
  const counts: Record<string, number> = {}
  for (const kind of RECORD_KINDS) counts[kind] = records[kind].length
  const backup: Backup = { kind: BACKUP_KIND, version, exportedAt, counts, records }
  return JSON.stringify(backup)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const dec = (value: unknown): boolean => normalize(value) !== null
const decOrNull = (value: unknown): boolean => value === null || dec(value)
const BATCH_ID_LISTS = [
  'trades',
  'orders',
  'cashflows',
  'intents',
  'strategyVersions',
  'accountSnapshots',
  'reconcileRuns',
] as const

export type ParsedBackup = { ok: true; version: number; records: LedgerRecords } | { ok: false; message: Message }

/**
 * 读一份备份。版本不是当前版本就拒绝（不迁移）；记录逐条检查结构与引用，有一条不对就整份不收，说明是哪一条。
 * rev 与 deletedAt 以导入时重新盖的为准，文件里的不采用。
 */
export function parseBackup(text: string): ParsedBackup {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, message: /*i18n*/ { id: 'ledger.backup.notJson', message: '不是 JSON 文件' } }
  }
  if (!isRecord(value) || value.kind !== BACKUP_KIND || !num(value.version) || !isRecord(value.records))
    return { ok: false, message: /*i18n*/ { id: 'ledger.backup.notBackup', message: '不是 KATANA 台账的备份文件' } }
  if (value.version !== LEDGER_FORMAT)
    return {
      ok: false,
      message: /*i18n*/ {
        id: 'ledger.backup.formatMismatch',
        message: '备份的格式版本是 {version}，这份代码读 {LEDGER_FORMAT}；请用写出它的那一版导入，不做迁移',
        values: { version: value.version, LEDGER_FORMAT },
      },
    }
  const records = emptyRecords()
  for (const kind of RECORD_KINDS) {
    const list = (value.records as Record<string, unknown>)[kind]
    if (!Array.isArray(list))
      return {
        ok: false,
        message: /*i18n*/ { id: 'ledger.backup.missingKind', message: '缺 {kind}', values: { kind } },
      }
    ;(records[kind] as unknown[]).push(...list)
  }
  const accounts = new Set<string>()
  const batches = new Set<string>()
  const specs = new Set<string>()
  const ids = new Set<string>()
  const fail = (message: Message) => ({ ok: false as const, message })
  const seen = (kind: string, id: string): Message | null => {
    const key = `${kind}:${id}`
    if (ids.has(key))
      return /*i18n*/ { id: 'ledger.backup.duplicateId', message: '{kind} 里有重复的 id {id}', values: { kind, id } }
    ids.add(key)
    return null
  }
  for (const a of records.accounts as unknown as Record<string, unknown>[]) {
    if (!isRecord(a) || !str(a.id) || !str(a.name) || !ACCOUNT_SOURCES.includes(a.source as never) || !str(a.currency))
      return fail(/*i18n*/ { id: 'ledger.backup.badAccount', message: 'accounts 里有不合法的账户' })
    const dup = seen('accounts', a.id)
    if (dup) return fail(dup)
    accounts.add(a.id)
  }
  for (const i of records.instruments as unknown as Record<string, unknown>[]) {
    if (
      !isRecord(i) ||
      !str(i.ref) ||
      !INSTRUMENT_KINDS.includes(i.kind as never) ||
      !dec(i.tickSize) ||
      !dec(i.contractSize) ||
      !dec(i.qtyStep)
    )
      return fail(/*i18n*/ { id: 'ledger.backup.badInstrument', message: 'instruments 里有不合法的品种规格' })
    const dup = seen('instruments', i.ref)
    if (dup) return fail(dup)
    specs.add(i.ref)
  }
  for (const b of records.batches as unknown as Record<string, unknown>[]) {
    if (
      !isRecord(b) ||
      !str(b.id) ||
      !str(b.accountId) ||
      !accounts.has(b.accountId) ||
      !isRecord(b.ids) ||
      BATCH_ID_LISTS.some((key) => !Array.isArray((b.ids as Record<string, unknown>)[key]))
    )
      return fail(/*i18n*/ { id: 'ledger.backup.badBatch', message: 'batches 里有不合法的批次' })
    const dup = seen('batches', b.id)
    if (dup) return fail(dup)
    batches.add(b.id)
  }
  const playbooks = new Set<string>()
  for (const p of records.playbooks as unknown as Record<string, unknown>[]) {
    if (!isRecord(p) || !str(p.id) || !str(p.name) || typeof p.icon !== 'string' || typeof p.description !== 'string')
      return fail(/*i18n*/ { id: 'ledger.backup.badPlaybook', message: 'playbooks 里有不合法的剧本' })
    const dup = seen('playbooks', p.id)
    if (dup) return fail(dup)
    playbooks.add(p.id)
  }
  const tags = new Set<string>()
  for (const t of records.tags as unknown as Record<string, unknown>[]) {
    if (
      !isRecord(t) ||
      !str(t.id) ||
      !str(t.name) ||
      !TAG_GROUPS.includes(t.group as never) ||
      typeof t.description !== 'string'
    )
      return fail(/*i18n*/ { id: 'ledger.backup.badTag', message: 'tags 里有不合法的标签' })
    const dup = seen('tags', t.id)
    if (dup) return fail(dup)
    tags.add(t.id)
  }
  for (const r of records.tripReviews as unknown as Record<string, unknown>[]) {
    if (
      !isRecord(r) ||
      !str(r.id) ||
      !str(r.accountId) ||
      !accounts.has(r.accountId) ||
      !r.id.startsWith(`${r.accountId}|`) ||
      typeof r.note !== 'string' ||
      !Array.isArray(r.tagIds) ||
      !num(r.createdAt) ||
      !num(r.updatedAt)
    )
      return fail(
        /*i18n*/ { id: 'ledger.backup.badReview', message: 'tripReviews 里有不合法的复盘（缺 id，或账户对不上）' },
      )
    const dup = seen('tripReviews', r.id)
    if (dup) return fail(dup)
    if (r.playbookId !== null && !(typeof r.playbookId === 'string' && playbooks.has(r.playbookId)))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.reviewNoPlaybook',
          message: 'tripReviews 里的复盘 {id} 指着不存在的剧本',
          values: { id: r.id },
        },
      )
    if (r.tagIds.some((tagId) => typeof tagId !== 'string' || !tags.has(tagId)))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.reviewNoTag',
          message: 'tripReviews 里的复盘 {id} 指着不存在的标签',
          values: { id: r.id },
        },
      )
  }
  const common = (r: Record<string, unknown>, where: string): Message | null => {
    if (
      !isRecord(r) ||
      !str(r.id) ||
      !str(r.accountId) ||
      !accounts.has(r.accountId) ||
      !str(r.batchId) ||
      !batches.has(r.batchId)
    )
      return /*i18n*/ {
        id: 'ledger.backup.badRecord',
        message: '{where} 里有不合法的记录（缺 id，或账户、批次对不上）',
        values: { where },
      }
    return seen(where, r.id)
  }
  const keys = new Set<string>()
  for (const t of records.trades as unknown as Record<string, unknown>[]) {
    const bad = common(t, 'trades')
    if (bad) return fail(bad)
    if (
      !str(t.instrument) ||
      !specs.has(t.instrument) ||
      (t.side !== 'buy' && t.side !== 'sell') ||
      !dec(t.qty) ||
      !dec(t.price) ||
      !num(t.time) ||
      !num(t.seq) ||
      !Array.isArray(t.fees)
    )
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badTrade',
          message: 'trades 里有不合法的成交：{id}',
          values: { id: String(t.id) },
        },
      )
    if (typeof t.playbookId === 'string' && !playbooks.has(t.playbookId))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.tradeNoPlaybook',
          message: 'trades 里的成交 {id} 指着不存在的剧本',
          values: { id: String(t.id) },
        },
      )
    if (typeof t.dedupeKey === 'string') {
      const key = `${String(t.accountId)}\u0000${t.dedupeKey}`
      if (keys.has(key))
        return fail(
          /*i18n*/ {
            id: 'ledger.backup.tradeDuplicateKey',
            message: 'trades 里有去重键重复的成交：{id}',
            values: { id: String(t.id) },
          },
        )
      keys.add(key)
    }
  }
  for (const o of records.orders as unknown as Record<string, unknown>[]) {
    const bad = common(o, 'orders')
    if (bad) return fail(bad)
    if (!str(o.instrument) || !specs.has(o.instrument) || !dec(o.qty) || !num(o.createdAt))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badOrder',
          message: 'orders 里有不合法的订单：{id}',
          values: { id: String(o.id) },
        },
      )
    if (o.commentMark != null && !isMessage(o.commentMark))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badOrderMark',
          message: 'orders 里的订单 {id} 的 commentMark 不合法',
          values: { id: String(o.id) },
        },
      )
    // by / intentId / clientId 是可选字段，没有就是「不可知」；有就要形状对。intentId 指着的意图可能已被删，不查引用
    if (
      (o.by != null && !INTENT_BYS.includes(o.by as never)) ||
      (o.intentId != null && !str(o.intentId)) ||
      (o.clientId != null && !str(o.clientId))
    )
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badOrderRefs',
          message: 'orders 里的订单 {id} 的 by、intentId、clientId 不合法',
          values: { id: String(o.id) },
        },
      )
  }
  for (const c of records.cashflows as unknown as Record<string, unknown>[]) {
    const bad = common(c, 'cashflows')
    if (bad) return fail(bad)
    if (c.noteMark != null && !isMessage(c.noteMark))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badCashflowMark',
          message: 'cashflows 里的流水 {id} 的 noteMark 不合法',
          values: { id: String(c.id) },
        },
      )
    if (!str(c.currency) || !dec(c.amount) || !num(c.time))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badCashflow',
          message: 'cashflows 里有不合法的流水：{id}',
          values: { id: String(c.id) },
        },
      )
  }
  for (const i of records.intents as unknown as Record<string, unknown>[]) {
    const bad = common(i, 'intents')
    if (bad) return fail(bad)
    if (
      !str(i.instrument) ||
      !num(i.time) ||
      !INTENT_BYS.includes(i.by as never) ||
      !INTENT_VERDICTS.includes(i.verdict as never) ||
      !Array.isArray(i.rulesHit) ||
      !isRecord(i.request) ||
      !dec(i.request.qty) ||
      (i.arrival !== null && !isRecord(i.arrival)) ||
      (i.plan !== null && !isRecord(i.plan))
    )
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badIntent',
          message: 'intents 里有不合法的意图：{id}',
          values: { id: String(i.id) },
        },
      )
  }
  for (const v of records.strategyVersions as unknown as Record<string, unknown>[]) {
    const bad = common(v, 'strategyVersions')
    if (bad) return fail(bad)
    if (!str(v.strategyId) || !str(v.engine) || !str(v.fingerprint) || !isRecord(v.params) || !num(v.firstSeenAt))
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badStrategyVersion',
          message: 'strategyVersions 里有不合法的策略版本：{id}',
          values: { id: String(v.id) },
        },
      )
  }
  for (const s of records.accountSnapshots as unknown as Record<string, unknown>[]) {
    const bad = common(s, 'accountSnapshots')
    if (bad) return fail(bad)
    if (
      !num(s.time) ||
      !dec(s.equity) ||
      !decOrNull(s.wallet) ||
      !decOrNull(s.unrealized) ||
      !str(s.currency) ||
      !SNAPSHOT_SOURCES.includes(s.source as never) ||
      !SNAPSHOT_REASONS.includes(s.reason as never)
    )
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badSnapshot',
          message: 'accountSnapshots 里有不合法的快照：{id}',
          values: { id: String(s.id) },
        },
      )
  }
  for (const r of records.reconcileRuns as unknown as Record<string, unknown>[]) {
    const bad = common(r, 'reconcileRuns')
    if (bad) return fail(bad)
    if (
      !num(r.from) ||
      !num(r.to) ||
      !num(r.at) ||
      !str(r.endpoint) ||
      !RECONCILE_LAYERS.includes(r.layer as never) ||
      !RECONCILE_STATUSES.includes(r.status as never) ||
      !isRecord(r.counts) ||
      !Array.isArray(r.diffs)
    )
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.badReconcileRun',
          message: 'reconcileRuns 里有不合法的对账记录：{id}',
          values: { id: String(r.id) },
        },
      )
    const inconsistent = runConsistency(r as unknown as ReconcileRun)
    if (inconsistent)
      return fail(
        /*i18n*/ {
          id: 'ledger.backup.reconcileInconsistent',
          message: 'reconcileRuns 里的 {id}：{inconsistent}',
          values: { id: String(r.id), inconsistent },
        },
      )
  }
  return { ok: true, version: value.version, records }
}
