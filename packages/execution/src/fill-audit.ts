// SPDX-License-Identifier: AGPL-3.0-only
// 重连后核对成交和手续费（#1992）：交易所这一轮报来的成交逐笔对台账，只比不改。
// 步骤照 NautilusTrader 的 execution reconciliation（拉成交报告 → 比本地记录 → 补缺，出处见 venue-reports.ts 头部）；
// 逐笔比手续费是我们自己加的：台账按成交号去重，同一个成交号再报一次就跳过，费用不同不会有人知道。
// 只从交易所往台账这个方向比。台账有、这一轮没报的不判成多出来：交易所只给近几天，翻页也有上限。
import {
  canon,
  dec,
  parseDec,
  type LedgerAction,
  type Message,
  type ReconcileDiff,
  type ReconcileGap,
  type ReconcileRunInput,
  type Trade,
} from '@katanaview/ledger'
import type { ReportedFill } from './venue-reports.ts'

/** 这一轮从交易所读到的成交，和读的范围。 */
export type FillAudit = {
  /** 这些成交完整覆盖的时段从什么时候起。 */
  from: number
  /** 调的交易所接口名。 */
  endpoint: string
  /** feeUnknown：交易所没给手续费（或没给币种），不能当成零。 */
  fills: readonly (ReportedFill & { feeUnknown?: true })[]
  /** 读的时候就知道没核全的原因（翻页没到头、换算不了、读不出来）。 */
  gaps: readonly ReconcileGap[]
  /** 往回读到了断开前就有的成交：和上一次接得上。 */
  joined: boolean
}

export const auditKey = (fill: { instrument: string; execId: string }): string => `${fill.instrument}:${fill.execId}`

/** 一笔成交在台账里的手续费（扣费为正、返佣为负）；没记手续费是 null，几个币种混着时币种写在一起、不相加。 */
function ledgerFee(trade: Trade): { amount: string; currency: string } | null {
  const charged = trade.fees.filter((fee) => !dec(fee.amount).isZero())
  if (charged.length === 0) return null
  const currencies = [...new Set(charged.map((fee) => fee.currency))]
  return {
    amount: canon(charged.reduce((sum, fee) => sum.plus(fee.amount), dec('0'))),
    currency: currencies.join('+'),
  }
}

/** 交易所报的手续费换成台账的符号；零费是 null。 */
function venueFee(fill: ReportedFill): { amount: string; currency: string } | null {
  if (!fill.fee || !parseDec(fill.fee.amount) || dec(fill.fee.amount).isZero()) return null
  return { amount: canon(dec(fill.fee.amount).negated()), currency: fill.fee.currency }
}

const detail = (fill: ReportedFill): NonNullable<ReconcileDiff['trade']> => ({
  instrument: fill.instrument,
  side: fill.side,
  qty: fill.qty,
  price: fill.price,
  time: fill.time,
  orderId: fill.exchangeOrderId,
})

/** 一笔成交两边都有时哪里不一样；一样是空数组。feeKnown 是假时不比手续费。 */
function compare(trade: Trade, fill: ReportedFill, feeKnown: boolean): ReconcileDiff[] {
  const base = { ourId: trade.id, theirId: auditKey(fill), trade: detail(fill) }
  const diffs: ReconcileDiff[] = []
  if (trade.side !== fill.side) diffs.push({ ...base, kind: 'qty', field: 'side', ours: trade.side, theirs: fill.side })
  if (!dec(trade.qty).eq(fill.qty))
    diffs.push({ ...base, kind: 'qty', field: 'qty', ours: trade.qty, theirs: fill.qty })
  if (!dec(trade.price).eq(fill.price))
    diffs.push({ ...base, kind: 'price', field: 'price', ours: trade.price, theirs: fill.price })
  if (!feeKnown) return diffs
  const ours = ledgerFee(trade)
  const theirs = venueFee(fill)
  const otherCurrency = ours !== null && theirs !== null && ours.currency !== theirs.currency
  if (otherCurrency || !dec(ours?.amount ?? '0').eq(theirs?.amount ?? '0'))
    diffs.push({
      ...base,
      kind: otherCurrency ? 'currency' : 'fee',
      field: 'fee',
      ours: ours?.amount ?? null,
      theirs: theirs?.amount ?? '0',
      currency: { ours: ours?.currency ?? null, theirs: theirs?.currency ?? null },
    })
  return diffs
}

export type AuditContext = {
  /** 写完这一轮以后台账里这个账户的全部成交。 */
  trades: readonly Trade[]
  /** 台账没收下的成交和原因，键见 auditKey。 */
  rejected: ReadonlyMap<string, Message>
  known: (instrument: string) => boolean
  hedge: boolean
  /** 这一轮之前账户从什么时候起断着；第一次连上是 null。 */
  downSince: number | null
  added: number
  at: number
}

/** 拿这一轮的成交对写完以后的台账，得出一条对账记录。 */
export function auditFills(audit: FillAudit, context: AuditContext): ReconcileRunInput & { diffs: ReconcileDiff[] } {
  const gaps: ReconcileGap[] = [...audit.gaps]
  const diffs: ReconcileDiff[] = []
  let ours = 0
  let matched = 0
  const total = audit.fills.length + unread(audit.gaps)
  if (context.hedge) gaps.push({ kind: 'hedge', count: total })
  else {
    const byKey = new Map(
      context.trades.flatMap((trade) =>
        trade.execId ? [[auditKey({ instrument: trade.instrument, execId: trade.execId }), trade] as const] : [],
      ),
    )
    const unsized: string[] = []
    let noFee = 0
    for (const fill of audit.fills) {
      const key = auditKey(fill)
      const trade = byKey.get(key)
      if (!trade && !context.known(fill.instrument)) {
        unsized.push(fill.instrument)
        continue
      }
      if (!trade) {
        const reason = context.rejected.get(key)
        diffs.push({
          kind: 'missing',
          ourId: null,
          theirId: key,
          field: null,
          ours: null,
          theirs: fill.qty,
          trade: detail(fill),
          ...(reason ? { reason } : {}),
        })
        continue
      }
      ours += 1
      const feeKnown = fill.feeUnknown !== true
      if (!feeKnown) noFee += 1
      const found = compare(trade, fill, feeKnown)
      diffs.push(...found)
      if (feeKnown && found.length === 0) matched += 1
    }
    if (unsized.length > 0) addUnsized(gaps, unsized)
    if (noFee > 0) gaps.push({ kind: 'no_fee', count: noFee })
  }
  const truncated = gaps.some((gap) => gap.kind === 'truncated')
  if (!audit.joined && !truncated && context.downSince !== null && context.downSince < audit.from)
    gaps.push({ kind: 'window', count: 0 })
  return {
    from: Math.min(audit.from, context.at),
    to: context.at,
    layer: 'trades',
    status: gaps.length > 0 ? 'incomplete' : diffs.length > 0 ? 'diff' : 'ok',
    counts: { ours, theirs: total, matched },
    diffs,
    ...(gaps.length > 0 ? { gaps } : {}),
    added: context.added,
    at: context.at,
    endpoint: audit.endpoint,
  }
}

/** 交易所报了、但没能换成可比的成交的笔数。 */
const unread = (gaps: readonly ReconcileGap[]): number =>
  gaps.reduce((sum, gap) => (gap.kind === 'no_spec' || gap.kind === 'unreadable' ? sum + gap.count : sum), 0)

function addUnsized(gaps: ReconcileGap[], instruments: readonly string[]) {
  const index = gaps.findIndex((gap) => gap.kind === 'no_spec')
  const before = index < 0 ? null : gaps.splice(index, 1)[0]!
  gaps.push({
    kind: 'no_spec',
    count: (before?.count ?? 0) + instruments.length,
    instruments: [...new Set([...(before?.instruments ?? []), ...instruments])],
  })
}

/** 把对账记录写进台账的动作：只加一条记录，不动成交、委托和持仓。 */
export const auditAction = (account: string, run: ReconcileRunInput): LedgerAction => ({
  type: 'reconcile.add',
  account,
  runs: [run],
})
