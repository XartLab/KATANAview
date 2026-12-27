// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { isMessage } from '../message.ts'
import { at } from '../at.ts'
import {
  type AccountSnapshot,
  type Changes,
  type Intent,
  type Message,
  type ReconcileRun,
  type StrategyVersion,
} from '../types.ts'
import { MAX_ROWS, type LedgerResult, type ActionContext } from './types.ts'
import {
  pendingPrefix,
  fail,
  done,
  isRecord,
  text,
  writeDenied,
  emptyBatchIds,
  newBatch,
  dead,
} from './helpers.ts'
import {
  type ProvKind,
  type ProvRecord,
  PROV_LABEL,
  intentFrom,
  versionFrom,
} from './provenance-intent.ts'
import { snapshotFrom, runFrom, runConsistency } from './provenance-reconcile.ts'

export function addProvenance(
  data: LedgerData,
  kind: ProvKind,
  accountId: string,
  list: unknown,
  ctx: ActionContext,
  actionType: string,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotWrite',
        message: '{label}由网关、服务里的作业和界面记，Agent 不写',
        values: { label: PROV_LABEL[kind] },
      },
    )
  const account = data.accounts.get(accountId)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0)
    return fail(/*i18n*/ { id: 'ledger.fail.noRecords', message: '没有记录' })
  if (list.length > MAX_ROWS || data[kind].size + list.length > MAX_ROWS)
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.tooMany',
        message: '最多 {MAX_ROWS} 条{label}',
        values: { MAX_ROWS, label: PROV_LABEL[kind] },
      },
    )
  const batch = `b-${ctx.newId()}`
  const base = { accountId, batchId: batch, origin: ctx.origin, rev: 0, deletedAt: null }
  const records: ProvRecord[] = []
  const versions = new Map<string, StrategyVersion>()
  for (let index = 0; index < list.length; index += 1) {
    const where = /*i18n*/ { id: 'ledger.where.recordNo', message: '第 {n} 条', values: { n: index + 1 } }
    if (kind === 'intents') {
      const parsed = intentFrom(list[index], where, data, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      const id = parsed.id ?? `i${ctx.newId().replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 32)
      if (data.usedIntentIds.has(id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.intentIdUsed',
            message: '{where}：意图 id {id} 没用过才可新增',
            values: { where, id },
          },
        )
      if (records.some((record) => record.id === id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.intentIdDuplicate',
            message: '{where}：意图 id {id} 在这一批里重复',
            values: { where, id },
          },
        )
      records.push({ ...parsed, ...base, id })
    } else if (kind === 'strategyVersions') {
      const parsed = versionFrom(list[index], where, ctx.now, (id) => versions.get(id) ?? data.strategyVersions.get(id))
      if (isMessage(parsed)) return fail(parsed)
      if (data.strategyVersions.has(parsed.id) || versions.has(parsed.id))
        return fail(
          /*i18n*/ {
            id: 'ledger.prov.versionRegistered',
            message: '{where}：策略版本 {id} 已经登记过（同一份代码加配置只有一个版本）',
            values: { where, id: parsed.id },
          },
        )
      const record = { ...parsed, ...base }
      versions.set(record.id, record)
      records.push(record)
    } else if (kind === 'accountSnapshots') {
      const parsed = snapshotFrom(list[index], where, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      records.push({ ...parsed, ...base, id: `s-${ctx.newId()}` })
    } else {
      const parsed = runFrom(list[index], where, ctx.now)
      if (isMessage(parsed)) return fail(parsed)
      records.push({ ...parsed, ...base, id: `r-${ctx.newId()}` })
    }
  }
  const ids = emptyBatchIds()
  ids[kind].push(...records.map((record) => record.id))
  const batchRecord = newBatch(ctx, actionType, accountId, ids, records.length, 0, null)
  batchRecord.id = batch
  return done({ [kind]: records, batches: [batchRecord] } as Changes, {
    batchId: batch,
    ids: records.map((record) => record.id),
    ...(records.length === 1 ? { id: at(records, 0).id } : {}),
    added: records.length,
    message: /*i18n*/ {
      id: 'ledger.prov.added',
      message: '{pending}新增 {length} 条{label}',
      values: {
        pending: pendingPrefix(batchRecord.state === 'pending'),
        length: records.length,
        label: PROV_LABEL[kind],
      },
    },
  })
}

export function updateProvenance(
  data: LedgerData,
  kind: ProvKind,
  updates: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotUpdate',
        message: '{label}由网关、服务里的作业和界面记，Agent 不改',
        values: { label: PROV_LABEL[kind] },
      },
    )
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.prov.noneToUpdate', message: '没有指定要改的记录' })
  const touched = new Map<string, ProvRecord>()
  for (const entry of updates as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !isRecord(entry.patch))
      return fail(/*i18n*/ { id: 'ledger.update.needsIdAndPatch', message: '更新要有 id 与 patch' })
    const record = touched.get(entry.id) ?? (data[kind] as Map<string, ProvRecord>).get(entry.id)
    if (!record)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.notFound',
          message: '没有这条{label}：{id}',
          values: { label: PROV_LABEL[kind], id: entry.id },
        },
      )
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    const patch = entry.patch
    const allowed: Record<ProvKind, readonly string[]> = {
      intents: ['verdict', 'rulesHit', 'reason', 'approvedBy', 'approvedAt', 'arrival', 'plan', 'strategyVersionId'],
      strategyVersions: ['engine'],
      accountSnapshots: ['equity', 'wallet', 'unrealized', 'currency', 'source', 'reason'],
      reconcileRuns: ['status', 'counts', 'diffs'],
    }
    const stray = Object.keys(patch).find((key) => !allowed[kind].includes(key))
    if (stray)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.fieldReadOnly',
          message: '{label}的 {stray} 不能改（可改：{list}）',
          values: { label: PROV_LABEL[kind], stray, list: allowed[kind].join(', ') },
        },
      )
    const next = patchProvenance(data, kind, record, patch, ctx.now)
    if (isMessage(next)) return fail(next)
    touched.set(next.id, next)
  }
  return done({ [kind]: [...touched.values()] } as Changes, {
    message: /*i18n*/ {
      id: 'ledger.prov.updated',
      message: '更新 {size} 条{label}',
      values: { size: touched.size, label: PROV_LABEL[kind] },
    },
  })
}

/** 把补丁合进记录，再整条过一遍和新增同样的校验。 */
export function patchProvenance(
  data: LedgerData,
  kind: ProvKind,
  record: ProvRecord,
  patch: Record<string, unknown>,
  now: number,
): ProvRecord | Message {
  const merged = { ...record, ...patch }
  const keep = {
    id: record.id,
    accountId: record.accountId,
    batchId: record.batchId,
    origin: record.origin,
    rev: record.rev,
    deletedAt: null,
  }
  if (kind === 'intents') {
    const intent = record as Intent
    const parsed = intentFrom(
      { ...intent, ...patch, id: null },
      /*i18n*/ { id: 'ledger.prov.intents', message: '意图' },
      data,
      Math.max(now, intent.time),
    )
    if (isMessage(parsed)) return parsed
    return { ...parsed, ...keep }
  }
  if (kind === 'strategyVersions') {
    const engine = patch.engine === undefined ? (record as StrategyVersion).engine : text(patch.engine, 32)
    if (!engine) return /*i18n*/ { id: 'ledger.strategy.noEngine', message: 'engine 要非空' }
    return { ...(merged as StrategyVersion), ...keep, engine }
  }
  if (kind === 'accountSnapshots') {
    const s = record as AccountSnapshot
    const parsed = snapshotFrom(
      { ...s, ...patch },
      /*i18n*/ { id: 'ledger.prov.snapshot', message: '快照' },
      Math.max(now, s.time),
    )
    if (isMessage(parsed)) return parsed
    return { ...s, ...parsed, ...keep }
  }
  const run = { ...(record as ReconcileRun), ...patch } as ReconcileRun
  const bad = runConsistency(run)
  return bad ?? { ...run, ...keep }
}

export function deleteProvenance(
  data: LedgerData,
  kind: ProvKind,
  ids: unknown,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(
      /*i18n*/ {
        id: 'ledger.prov.agentCannotDelete',
        message: '{label}由网关、服务里的作业和界面记，Agent 不删',
        values: { label: PROV_LABEL[kind] },
      },
    )
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string'))
    return fail(/*i18n*/ { id: 'ledger.delete.noneSpecified', message: '没有指定要删的记录' })
  const removed: ProvRecord[] = []
  for (const id of ids as string[]) {
    const record = (data[kind] as Map<string, ProvRecord>).get(id)
    if (!record)
      return fail(
        /*i18n*/ {
          id: 'ledger.prov.notFound',
          message: '没有这条{label}：{id}',
          values: { label: PROV_LABEL[kind], id },
        },
      )
    const account = data.accounts.get(record.accountId)
    if (!account) return fail(/*i18n*/ { id: 'ledger.delete.accountMissing', message: '记录所属的账户不存在' })
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
    removed.push(dead(record, ctx.now))
  }
  return done({ [kind]: removed } as Changes, {
    message: /*i18n*/ {
      id: 'ledger.prov.deleted',
      message: '删除 {length} 条{label}',
      values: { length: removed.length, label: PROV_LABEL[kind] },
    },
  })
}

