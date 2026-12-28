// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { normalize, parseDec } from '../num.ts'
import { type CashflowKind, type Cashflow, type Message } from '../types.ts'
import { MAX_NOTE, MAX_ID, FUTURE_SKEW } from './types.ts'
import { isRecord, text, optText } from './helpers.ts'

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
  data: LedgerData,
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
  if (kind === 'funding' && (!instrument || !data.instruments.has(instrument)))
    return /*i18n*/ {
      id: 'ledger.cashflow.fundingNeedsInstrument',
      message: '{where}：资金费要写 instrument（台账里有的品种）',
      values: { where },
    }
  const note = optText(input.note, MAX_NOTE)
  if (note === undefined)
    return /*i18n*/ { id: 'ledger.cashflow.badNote', message: '{where}：note 要是字符串', values: { where } }
  return { time: input.time, kind, currency, amount, instrument, note: note ?? '' }
}
