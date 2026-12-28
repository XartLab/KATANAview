// SPDX-License-Identifier: AGPL-3.0-only
import {
  type Account,
  type AccountSource,
  type Batch,
  type Changes,
  type FileMeta,
  type Message,
  type Origin,
} from '../types.ts'
import { type LedgerResult, type ActionContext } from './types.ts'

export const within = (where: Message, reason: Message): Message => {
  return /*i18n*/ { id: 'ledger.parse.within', message: '{where}：{reason}', values: { where, reason } }
}
/** 待确认的批次（Agent 补录）在结果文字前加一句「待确认：」。 */
export const pendingPrefix = (pending: boolean): Message | '' => {
  return pending ? /*i18n*/ { id: 'ledger.batch.pendingPrefix', message: '待确认：' } : ''
}

export const fail = (message: Message): { changes: Changes; result: LedgerResult } => ({
  changes: {},
  result: { ok: false, message },
})
export const done = (
  changes: Changes,
  result: Partial<LedgerResult> = {},
): { changes: Changes; result: LedgerResult } => ({
  changes,
  result: { ok: true, ...result } as LedgerResult,
})

/** BIT 只有只读快照。入口与存档共用校验，保留缺失值，只挑公开字段，不把上游请求或凭据带进账户。 */
export const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** 回放账户的回放交易设置：形状不对返回原因。 */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
export const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null
export const optText = (value: unknown, max: number): string | null | undefined =>
  value === undefined || value === null ? null : typeof value === 'string' && value.length <= max ? value : undefined

export const isAdapter = (origin: Origin) => origin.startsWith('adapter:')

/** 穿仓补款只由本地撮合随成交写入。 */
export const canCoverShortfall = (source: AccountSource, origin: Origin) =>
  origin === 'adapter:replay' && (source === 'paper' || source === 'replay')

/** 谁能往哪种来源的账户里写成交、委托、资金流水。 */
export function canWrite(source: AccountSource, origin: Origin): boolean {
  if (source === 'manual') return origin === 'ui' || origin === 'agent'
  if (source === 'import') return origin === 'ui' || origin === 'import' || origin === 'agent'
  return isAdapter(origin)
}

export function writeDenied(account: Account, origin: Origin): Message | null {
  if (account.archivedAt !== null)
    return /*i18n*/ { id: 'ledger.account.archived', message: '账户「{name}」已归档', values: { name: account.name } }
  if (canWrite(account.source, origin)) return null
  return account.source === 'manual' || account.source === 'import'
    ? /*i18n*/ {
        id: 'ledger.account.sourceRejectsWrite',
        message: '账户「{name}」（{source}）不接受这个来源的写入',
        values: { name: account.name, source: account.source },
      }
    : /*i18n*/ {
        id: 'ledger.account.adapterOnly',
        message: '账户「{name}」（{source}）的记录只由适配器写入，不能手工改',
        values: { name: account.name, source: account.source },
      }
}

// ---- 成交的校验与去重 ----

export const emptyBatchIds = (): Batch['ids'] => ({
  trades: [],
  orders: [],
  cashflows: [],
  intents: [],
  strategyVersions: [],
  accountSnapshots: [],
  reconcileRuns: [],
})

export function newBatch(
  ctx: ActionContext,
  actionType: string,
  accountId: string,
  ids: Batch['ids'],
  added: number,
  skipped: number,
  file: FileMeta | null,
): Batch {
  return {
    id: `b-${ctx.newId()}`,
    time: ctx.now,
    origin: ctx.origin,
    ...(ctx.agent ? { agent: ctx.agent } : {}),
    actionType,
    accountId,
    // Agent 补录先不算数，人工接受后才进持仓与统计
    state: ctx.origin === 'agent' ? 'pending' : 'applied',
    added,
    skipped,
    file,
    ids,
    rev: 0,
    deletedAt: null,
  }
}

export const dead = <T extends { deletedAt: number | null }>(record: T, now: number): T => ({
  ...record,
  deletedAt: now,
})
/** 批次名下还活着的记录，写成墓碑。 */
export const removeAll = <T extends { deletedAt: number | null }>(
  map: Map<string, T>,
  ids: string[],
  now: number,
): T[] =>
  ids.flatMap((id) => {
    const record = map.get(id)
    return record ? [dead(record, now)] : []
  })
