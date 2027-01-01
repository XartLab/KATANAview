// SPDX-License-Identifier: AGPL-3.0-only
import { at } from '../at.ts'
import { dedupeIndexKey, type LedgerData } from '../data.ts'
import { isMessage } from '../message.ts'
import { normalize, parseDec } from '../num.ts'
import { type CashflowKind, type Cashflow, type Changes, type Message } from '../types.ts'
import { MAX_ROWS, MAX_NOTE, MAX_ID, FUTURE_SKEW, type ActionContext, type LedgerResult } from './types.ts'
import { done, emptyBatchIds, fail, isRecord, newBatch, optText, pendingPrefix, text, writeDenied } from './helpers.ts'

export const CASHFLOW_KINDS: readonly CashflowKind[] = [
  'deposit',
  'withdraw',
  'funding',
  'interest',
  'dividend',
  'fee_adjust',
  'platform_cover',
  'other',
]

export function parseCashflow(
  input: unknown,
  where: Message,
  _data: LedgerData,
  now: number,
): Omit<Cashflow, 'id' | 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'> | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!CASHFLOW_KINDS.includes(input.kind as CashflowKind))
    return /*i18n*/ {
      id: 'ledger.instrument.badKind',
      message: '{where}：kind 是 {list}',
      values: { where, list: CASHFLOW_KINDS.join(', ') },
    }
  const kind = input.kind as CashflowKind
  const currency = text(input.currency, 16)
  const amount = normalize(input.amount)
  if (!currency || amount === null || parseDec(amount)!.isZero())
    return /*i18n*/ {
      id: 'ledger.cashflow.badAmount',
      message: '{where}：currency 非空，amount 是不为 0 的十进制字符串（进账为正）',
      values: { where },
    }
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return /*i18n*/ { id: 'ledger.cashflow.badTime', message: '{where}：time 是 UTC 毫秒', values: { where } }
  if (input.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.cashflow.futureTime', message: '{where}：时间在未来', values: { where } }
  const instrument = input.instrument === undefined || input.instrument === null ? null : text(input.instrument, MAX_ID)
  // 已下架品种的资金费在本地可能没有品种规格，但仍属于真实资金收支，只需有非空品种标识即可入账。
  if (kind === 'funding' && !instrument)
    return /*i18n*/ {
      id: 'ledger.cashflow.fundingNeedsInstrument',
      message: '{where}：资金费要写 instrument（台账里有的品种）',
      values: { where },
    }
  const note = optText(input.note, MAX_NOTE)
  if (note === undefined)
    return /*i18n*/ { id: 'ledger.cashflow.badNote', message: '{where}：note 要是字符串', values: { where } }
  const rawDedupe = optText(input.dedupeKey, MAX_ID)
  if (rawDedupe === undefined)
    return /*i18n*/ { id: 'ledger.cashflow.badNote', message: '{where}：note 要是字符串', values: { where } }
  const dedupeKey = rawDedupe?.trim() || undefined
  return { time: input.time, kind, currency, amount, instrument, note: note ?? '', ...(dedupeKey ? { dedupeKey } : {}) }
}

export function addCashflows(
  data: LedgerData,
  accountId: string,
  list: unknown,
  ctx: ActionContext,
  actionType: string,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(accountId)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (!Array.isArray(list) || list.length === 0)
    return fail(/*i18n*/ { id: 'ledger.fail.noRecords', message: '没有记录' })
  if (list.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.cashflow.tooMany', message: '一次最多 {MAX_ROWS} 条', values: { MAX_ROWS } })
  const batch = `b-${ctx.newId()}`
  const records: Cashflow[] = []
  const claimed = new Set<string>()
  let skipped = 0
  for (let index = 0; index < list.length; index += 1) {
    const where = /*i18n*/ { id: 'ledger.where.recordNo', message: '第 {n} 条', values: { n: index + 1 } }
    const parsed = parseCashflow(list[index], where, data, ctx.now)
    if (isMessage(parsed)) return fail(parsed)
    if (parsed.dedupeKey) {
      const idx = dedupeIndexKey(accountId, parsed.dedupeKey)
      if (data.cashflowDedupe.has(idx) || claimed.has(parsed.dedupeKey)) {
        skipped += 1
        continue
      }
      claimed.add(parsed.dedupeKey)
    }
    records.push({
      ...parsed,
      accountId,
      batchId: batch,
      origin: ctx.origin,
      rev: 0,
      deletedAt: null,
      id: `c-${ctx.newId()}`,
    })
  }
  if (records.length === 0) {
    return done(
      {},
      {
        added: 0,
        skipped,
        message: /*i18n*/ { id: 'ledger.import.allDuplicate', message: '全部是重复的，没有新增' },
      },
    )
  }
  const ids = emptyBatchIds()
  ids.cashflows.push(...records.map((record) => record.id))
  const batchRecord = newBatch(ctx, actionType, accountId, ids, records.length, skipped, null)
  batchRecord.id = batch
  return done(
    { cashflows: records, batches: [batchRecord] },
    {
      batchId: batch,
      ids: ids.cashflows,
      ...(records.length === 1 ? { id: at(records, 0).id } : {}),
      added: records.length,
      ...(skipped > 0 ? { skipped } : {}),
      message: /*i18n*/ {
        id: 'ledger.cashflow.added',
        message: '{pending}新增 {length} 条',
        values: { pending: pendingPrefix(batchRecord.state === 'pending'), length: records.length },
      },
    },
  )
}
