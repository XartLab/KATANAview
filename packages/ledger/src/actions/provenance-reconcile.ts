// SPDX-License-Identifier: AGPL-3.0-only
import { isMessage } from '../message.ts'
import { normalize } from '../num.ts'
import { at } from '../at.ts'
import {
  RECONCILE_DIFF_KINDS,
  RECONCILE_GAP_KINDS,
  RECONCILE_LAYERS,
  RECONCILE_STATUSES,
  SNAPSHOT_REASONS,
  SNAPSHOT_SOURCES,
  type AccountSnapshot,
  type Message,
  type ReconcileDiff,
  type ReconcileGap,
  type ReconcileLayer,
  type ReconcileRun,
  type ReconcileStatus,
  type SnapshotReason,
  type SnapshotSource,
} from '../types.ts'
import { MAX_NOTE, MAX_ID, FUTURE_SKEW } from './types.ts'
import {
  within,
  isTime,
  isRecord,
  text,
} from './helpers.ts'
import {
  type ProvBase,
  MAX_DIFFS,
  isCount,
  optDecimal,
} from './provenance-intent.ts'

export type SnapshotFields = Omit<AccountSnapshot, 'id' | ProvBase>

export function snapshotFrom(input: unknown, where: Message, now: number): SnapshotFields | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.parse.badPastTime',
      message: '{where}：time 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const equity = normalize(input.equity)
  const wallet = optDecimal(input.wallet)
  const unrealized = optDecimal(input.unrealized)
  const currency = text(input.currency, 16)
  if (equity === null || wallet === undefined || unrealized === undefined || !currency)
    return /*i18n*/ {
      id: 'ledger.snapshot.badAmounts',
      message: '{where}：equity 是十进制字符串，wallet、unrealized 是十进制字符串或 null，currency 非空',
      values: { where },
    }
  if (!SNAPSHOT_SOURCES.includes(input.source as SnapshotSource))
    return /*i18n*/ {
      id: 'ledger.snapshot.badSource',
      message: '{where}：source 是 {list}',
      values: { where, list: SNAPSHOT_SOURCES.join(', ') },
    }
  if (!SNAPSHOT_REASONS.includes(input.reason as SnapshotReason))
    return /*i18n*/ {
      id: 'ledger.snapshot.badReason',
      message: '{where}：reason 是 {list}',
      values: { where, list: SNAPSHOT_REASONS.join(', ') },
    }
  return {
    time: input.time,
    equity,
    wallet,
    unrealized,
    currency,
    source: input.source as SnapshotSource,
    reason: input.reason as SnapshotReason,
  }
}

export type RunFields = Omit<ReconcileRun, 'id' | ProvBase>

export function runFrom(input: unknown, where: Message, now: number): RunFields | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  if (!isTime(input.from) || !isTime(input.to) || input.from > input.to)
    return /*i18n*/ {
      id: 'ledger.reconcile.badRange',
      message: '{where}：from、to 是 UTC 毫秒，from 不晚于 to',
      values: { where },
    }
  if (!isTime(input.at) || input.at > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.reconcile.badAt', message: '{where}：at 是 UTC 毫秒，不在未来', values: { where } }
  const endpoint = text(input.endpoint, 128)
  if (!endpoint)
    return /*i18n*/ {
      id: 'ledger.reconcile.noEndpoint',
      message: '{where}：endpoint 要写调的接口名',
      values: { where },
    }
  if (!RECONCILE_LAYERS.includes(input.layer as ReconcileLayer))
    return /*i18n*/ {
      id: 'ledger.reconcile.badLayer',
      message: '{where}：layer 是 {list}',
      values: { where, list: RECONCILE_LAYERS.join(', ') },
    }
  const run: RunFields = {
    from: input.from,
    to: input.to,
    layer: input.layer as ReconcileLayer,
    status: input.status as ReconcileStatus,
    counts: input.counts as RunFields['counts'],
    diffs: (input.diffs === undefined ? [] : input.diffs) as ReconcileDiff[],
    ...(input.gaps === undefined ? {} : { gaps: input.gaps as ReconcileGap[] }),
    ...(input.added === undefined ? {} : { added: input.added as number }),
    at: input.at,
    endpoint,
  }
  const bad = runConsistency(run)
  return bad ? within(where, bad) : run
}

const textOrNull = (value: unknown) => value === null || (typeof value === 'string' && value.length <= MAX_NOTE)

/** 差异的可选明细（成交、币种、原因）：没有就算对。 */
function diffDetailOk({ trade, currency, reason }: ReconcileDiff): boolean {
  const tradeOk =
    trade === undefined ||
    (isRecord(trade) &&
      !!text(trade.instrument, MAX_ID) &&
      (trade.side === 'buy' || trade.side === 'sell') &&
      normalize(trade.qty) !== null &&
      normalize(trade.price) !== null &&
      isTime(trade.time) &&
      textOrNull(trade.orderId) &&
      (trade.fee === undefined ||
        trade.fee === null ||
        (isRecord(trade.fee) && normalize(trade.fee.amount) !== null && !!text(trade.fee.currency, MAX_ID))))
  const currencyOk =
    currency === undefined || (isRecord(currency) && textOrNull(currency.ours) && textOrNull(currency.theirs))
  return tradeOk && currencyOk && (reason === undefined || isMessage(reason))
}

const gapsOk = (gaps: unknown): boolean =>
  gaps === undefined ||
  (Array.isArray(gaps) &&
    gaps.length <= RECONCILE_GAP_KINDS.length &&
    gaps.every(
      (gap) =>
        isRecord(gap) &&
        RECONCILE_GAP_KINDS.includes(gap.kind as ReconcileGap['kind']) &&
        isCount(gap.count) &&
        (gap.kind === 'unread'
          ? isTime(gap.from) && gap.to === undefined
          : (gap.from === undefined) === (gap.to === undefined)) &&
        (gap.kind !== 'window' || gap.to !== undefined) &&
        (gap.to === undefined || (isTime(gap.from) && isTime(gap.to) && gap.from < gap.to)) &&
        (gap.instruments === undefined ||
          (Array.isArray(gap.instruments) && gap.instruments.every((item) => !!text(item, MAX_ID)))) &&
        (gap.fills === undefined || (Array.isArray(gap.fills) && gap.fills.every((item) => !!text(item, MAX_ID)))),
    ))

export function runConsistency(run: RunFields): Message | null {
  if (!RECONCILE_STATUSES.includes(run.status))
    return /*i18n*/ {
      id: 'ledger.reconcile.badStatus',
      message: 'status 是 {list}',
      values: { list: RECONCILE_STATUSES.join(', ') },
    }
  const counts = run.counts
  if (!isRecord(counts) || !isCount(counts.ours) || !isCount(counts.theirs) || !isCount(counts.matched))
    return /*i18n*/ { id: 'ledger.reconcile.badCounts', message: 'counts 要有 ours、theirs、matched 三个非负整数' }
  if (counts.matched > Math.min(counts.ours, counts.theirs))
    return /*i18n*/ { id: 'ledger.reconcile.matchedTooMany', message: 'matched 不能比任何一边的条数多' }
  if (!Array.isArray(run.diffs) || run.diffs.length > MAX_DIFFS)
    return /*i18n*/ {
      id: 'ledger.reconcile.tooManyDiffs',
      message: 'diffs 要是不超过 {MAX_DIFFS} 条的数组',
      values: { MAX_DIFFS },
    }
  for (const diff of run.diffs) {
    if (!isRecord(diff) || !RECONCILE_DIFF_KINDS.includes(diff.kind))
      return /*i18n*/ {
        id: 'ledger.reconcile.badDiffKind',
        message: '差异的 kind 是 {list}',
        values: { list: RECONCILE_DIFF_KINDS.join(', ') },
      }
    for (const key of ['ourId', 'theirId', 'field', 'ours', 'theirs'] as const)
      if (diff[key] !== null && (typeof diff[key] !== 'string' || (diff[key] as string).length > MAX_NOTE))
        return /*i18n*/ {
          id: 'ledger.reconcile.badDiffField',
          message: '差异的 {key} 要是字符串或 null',
          values: { key },
        }
    if (!diffDetailOk(diff))
      return /*i18n*/ { id: 'ledger.reconcile.badDiffDetail', message: '差异里的成交、币种或原因不合法' }
  }
  if (!gapsOk(run.gaps) || (run.added !== undefined && !isCount(run.added)))
    return /*i18n*/ { id: 'ledger.reconcile.badGaps', message: 'gaps 要写没核全的原因和笔数，added 是非负整数' }
  if (run.status !== 'incomplete' && run.gaps?.length)
    return /*i18n*/ { id: 'ledger.reconcile.gapsNeedIncomplete', message: '有没核全的原因时 status 是 incomplete' }
  // 窗口超出保留期时记 incomplete，不记 ok：ok 必须真的对上，diff 必须有差异可查
  if (run.status === 'ok' && run.diffs.length > 0)
    return /*i18n*/ { id: 'ledger.reconcile.okHasDiffs', message: 'status 是 ok 就不该有差异' }
  if (run.status === 'diff' && run.diffs.length === 0)
    return /*i18n*/ { id: 'ledger.reconcile.diffNeedsDiffs', message: 'status 是 diff 要列出差异' }
  return null
}

