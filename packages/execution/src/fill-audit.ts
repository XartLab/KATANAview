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
  /** 真正读全了的时段：from 到 to（含）。 */
  from: number
  to: number
  /** 读全并比完以后，可以记成「已核全到」的那一刻（比 to 早一点，留出两边时钟的差）。 */
  mark: number
  /** 交易所最早给到哪一刻。 */
  edge: number
  /** 读不出来的成交里有（或可能有）合约的：期初仓位还算不准。 */
  openingUnsure?: true
  /** 调的交易所接口名。 */
  endpoint: string
  /** feeUnknown：交易所没给手续费（或没给币种），不能当成零。 */
  fills: readonly (ReportedFill & { feeUnknown?: true })[]
  /** 读的时候就知道没核全的原因（翻页没到头、换算不了、读不出来）。 */
  gaps: readonly ReconcileGap[]
}

export const auditKey = (fill: { instrument: string; execId: string }): string => `${fill.instrument}:${fill.execId}`

/** auditKey 拆回来（成交号里没有冒号）。 */
const splitKey = (key: string): [instrument: string, execId: string] => {
  const at = key.lastIndexOf(':')
  return [key.slice(0, at), key.slice(at + 1)]
}

/** 只写着「还没读完」的记录：后一次核对接着它往下，写了就把它换掉。 */
export const isUnfinished = (run: Pick<ReconcileRunInput, 'gaps'>): boolean =>
  !!run.gaps?.length &&
  run.gaps.every((gap) => gap.kind === 'unread' || (gap.kind === 'truncated' && gap.to === undefined))

/** 这次核对以后还有成交没读到（以后还读得回来的）。 */
export const isUnread = (run: Pick<ReconcileRunInput, 'gaps'> | undefined): boolean =>
  run?.gaps?.some(
    ({ kind, to }) => kind === 'unread' || kind === 'unreadable' || (kind === 'truncated' && to === undefined),
  ) === true

/** 一笔成交在台账里的手续费（扣费为正、返佣为负）；没记手续费是 null，几个币种混着时币种写在一起、不相加。 */
function ledgerFee(trade: Readonly<Trade>): { amount: string; currency: string } | null {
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

type AuditFill = FillAudit['fills'][number]

const detail = (fill: AuditFill): NonNullable<ReconcileDiff['trade']> => ({
  instrument: fill.instrument,
  side: fill.side,
  qty: fill.qty,
  price: fill.price,
  time: fill.time,
  orderId: fill.exchangeOrderId,
  ...(fill.feeUnknown ? {} : { fee: fill.fee }),
})

/** 上次留下的差异还原成交易所当时报的那几笔（一笔可能有几条差异）。 */
function unresolved(diffs: readonly ReconcileDiff[]): Map<string, { fill: AuditFill; reason?: Message }> {
  const left = new Map<string, { fill: AuditFill; reason?: Message }>()
  for (const { theirId, trade, reason } of diffs) {
    if (!theirId || !trade || left.has(theirId)) continue
    const { orderId, fee, ...rest } = trade
    left.set(theirId, {
      fill: {
        ...rest,
        execId: theirId.slice(trade.instrument.length + 1),
        exchangeOrderId: orderId,
        fee: fee ?? null,
        liquidity: null,
        ...(fee === undefined ? { feeUnknown: true } : {}),
      },
      ...(reason ? { reason } : {}),
    })
  }
  return left
}

/** 一笔成交两边都有时哪里不一样；一样是空数组。交易所没给手续费的不比手续费。 */
function compare(trade: Readonly<Trade>, fill: AuditFill): ReconcileDiff[] {
  const base = { ourId: trade.id, theirId: auditKey(fill), trade: detail(fill) }
  const diffs: ReconcileDiff[] = []
  if (trade.side !== fill.side) diffs.push({ ...base, kind: 'qty', field: 'side', ours: trade.side, theirs: fill.side })
  if (!dec(trade.qty).eq(fill.qty))
    diffs.push({ ...base, kind: 'qty', field: 'qty', ours: trade.qty, theirs: fill.qty })
  if (!dec(trade.price).eq(fill.price))
    diffs.push({ ...base, kind: 'price', field: 'price', ours: trade.price, theirs: fill.price })
  if (fill.feeUnknown) return diffs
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
  /** 按成交号找写完这一轮以后台账里的成交。 */
  trade: (instrument: string, execId: string) => Readonly<Trade> | null
  /** 台账没收下的成交和原因，键见 auditKey。 */
  rejected: ReadonlyMap<string, Message>
  known: (instrument: string) => boolean
  hedge: boolean
  /** 以前核全到哪一刻；没核全过是从哪一刻开始管的；第一次同步是 null。 */
  checkedTo: number | null
  /** 这一次定下期初仓位。 */
  first: boolean
  /** 这一刻和更早的成交已经算在期初仓位里，台账不收，也不算漏记；没有这条界线是 0。 */
  baseAt: number
  /** 上一次核对留下的差异：这次没重新读到的那几笔，拿当时报的再比一遍台账，仍对不上就接着留。 */
  previous: readonly ReconcileDiff[]
  /** 上一次留下的「没读全」：收到过又丢掉的那几笔，这一轮读到了、或台账里有了才算补齐。 */
  unread?: ReconcileGap | undefined
  added: number
  at: number
}

/** 拿这一轮的成交对写完以后的台账，得出一条对账记录。 */
export function auditFills(audit: FillAudit, context: AuditContext): ReconcileRunInput & { diffs: ReconcileDiff[] } {
  const inOpening = (fill: AuditFill) => fill.time <= context.baseAt
  // 第一次同步没读完：早的那段算在期初仓位里，不再去读，写明没核
  const gaps: ReconcileGap[] = audit.gaps.map((gap) =>
    gap.kind === 'truncated' && context.first && !context.hedge
      ? { ...gap, from: Math.min(audit.edge, audit.from - 1), to: audit.from }
      : gap,
  )
  const diffs: ReconcileDiff[] = []
  let ours = 0
  let matched = 0
  let total = audit.fills.length + unread(audit.gaps)
  const left = unresolved(context.previous)
  const missing = (fill: AuditFill, reason?: Message): ReconcileDiff => ({
    kind: 'missing',
    ourId: null,
    theirId: auditKey(fill),
    field: null,
    ours: null,
    theirs: fill.qty,
    trade: detail(fill),
    ...(reason ? { reason } : {}),
  })
  if (context.hedge) gaps.push({ kind: 'hedge', count: total })
  else {
    const unsized: string[] = []
    let noFee = 0
    for (const fill of audit.fills) {
      const key = auditKey(fill)
      const trade = context.trade(fill.instrument, fill.execId)
      if (!trade && inOpening(fill)) {
        total -= 1
        left.delete(key)
        continue
      }
      if (!trade && !context.known(fill.instrument)) {
        unsized.push(fill.instrument)
        continue
      }
      if (trade) ours += 1
      if (trade && fill.feeUnknown) {
        noFee += 1
        // 上次给过手续费的，下面拿上次的比
        if (left.has(key)) continue
      }
      left.delete(key)
      const found = trade ? compare(trade, fill) : [missing(fill, context.rejected.get(key))]
      diffs.push(...found)
      if (!fill.feeUnknown && found.length === 0) matched += 1
    }
    if (unsized.length > 0) addUnsized(gaps, unsized)
    if (noFee > 0) gaps.push({ kind: 'no_fee', count: noFee })
  }
  for (const { fill, reason } of left.values()) {
    const trade = context.trade(fill.instrument, fill.execId)
    diffs.push(...(trade ? compare(trade, fill) : [missing(fill, reason)]))
  }
  // 出了交易所给的时段就再也读不到了，算进下面的 window
  const truncated = gaps.some((gap) => gap.kind === 'truncated')
  const owed = context.unread && (truncated || context.unread.from! >= audit.from - 1) ? context.unread : undefined
  if (owed) {
    const read = new Set(audit.fills.map(auditKey))
    const fills = (owed.fills ?? []).filter((key) => !read.has(key) && !context.trade(...splitKey(key)))
    if (fills.length > 0) gaps.push({ kind: 'unread', count: fills.length, from: owed.from, fills })
  }
  if (!truncated && context.checkedTo !== null && context.checkedTo < audit.from)
    gaps.push({ kind: 'window', count: 0, from: context.checkedTo, to: audit.from })
  return {
    from: Math.min(audit.from, audit.to),
    to: audit.to,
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

/** 这次核对里以后也核不了的那一段。 */
export const lostSpan = (run: Pick<ReconcileRunInput, 'gaps'>) => run.gaps?.find((gap) => gap.to !== undefined)

/**
 * 台账说现货卖光了，能不能信（据此撤掉的止损补不回来）。交易所不报现货的仓位，没有第二个数可比，只能看成交核对记录（新的在前）：
 * 最近一次读全了，这个品种没有漏记的成交，止损（since 挂上的）也不是在没核过的那段里、或更早挂的。
 */
export function spotFlatIsSure(
  runs: readonly Pick<ReconcileRunInput, 'gaps' | 'diffs'>[],
  instrument: string,
  since: number,
): boolean {
  const last = runs[0]
  if (last?.gaps?.some(({ kind }) => kind === 'truncated' || kind === 'window')) return false
  if (isUnread(last)) return false
  if (
    last?.diffs?.some(({ kind, trade }) => (kind === 'missing' || kind === 'qty') && trade?.instrument === instrument)
  )
    return false
  return runs.every((run) => (lostSpan(run)?.to ?? 0) <= since)
}

/** 把对账记录写进台账的动作：只加一条记录，不动成交、委托和持仓。 */
export const auditAction = (account: string, run: ReconcileRunInput): LedgerAction => ({
  type: 'reconcile.add',
  account,
  runs: [run],
})
