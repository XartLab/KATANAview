// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Ledger, type ReconcileDiff, type ReconcileRun, type Side, type Trade } from '@katanaview/ledger'

// 对账列表（#1952，照 Xero 银行对账）：左边交易所的记录，右边 KATANA 的记录，对上的打勾，没对上的写清哪边少了哪条、哪个字段两边各是多少。
// 数据是最近一条成交层对账记录加台账里这个窗口的成交：对上的那些记录里只有条数，所以按「台账成交里没出现在差异里的」还原；
// 还原出来的条数跟记录里的 ours 对不上时（比如交易所数据没覆盖整个窗口）不列对上的，免得把没比过的画成对上了。

export type Leg = { side: Side; qty: string; price: string; fee: string | null }
export type ListRow = {
  key: string
  instrument: string
  /** 成交时间（交易所多出来的那一笔不知道，是 null）。 */
  time: number | null
  state: 'matched' | 'differs' | 'only-theirs' | 'only-ours'
  /** 交易所那边、KATANA 那边这一笔长什么样；那边没有这一笔是 null。 */
  theirs: Leg | null
  ours: Leg | null
  /** state 是 differs 时：哪些字段两边不同（字段名、KATANA 的值、交易所的值）。 */
  fields: { field: string; ours: string | null; theirs: string | null }[]
}

const feeOf = (trade: Pick<Trade, 'fees'>): string | null => {
  const total = trade.fees.reduce((sum, fee) => sum.plus(dec(fee.amount)), dec('0'))
  return total.isZero() ? null : `${total.toFixed()} ${trade.fees[0].currency}`
}
const legOf = (trade: Trade): Leg => ({ side: trade.side, qty: trade.qty, price: trade.price, fee: feeOf(trade) })

/** 「buy 0.01 @ 60000」拆回成一条腿；认不得的写法是 null。 */
function parseLeg(text: string | null): Leg | null {
  const hit = text ? /^(buy|sell) (\S+) @ (\S+)$/.exec(text) : null
  return hit ? { side: hit[1] as Side, qty: hit[2], price: hit[3], fee: null } : null
}

/** 交易所那一边：从 KATANA 这一笔出发，换上有差异的字段的交易所的值。 */
function theirSide(ours: Leg, diffs: readonly ReconcileDiff[]): Leg {
  const next = { ...ours }
  for (const diff of diffs) {
    if (diff.kind === 'qty' && diff.theirs !== null) next.qty = diff.theirs
    if (diff.kind === 'price' && diff.theirs !== null) next.price = diff.theirs
    if (diff.kind === 'fee' && diff.theirs !== null) {
      const currency = diff.field?.slice('fee.'.length) ?? ''
      next.fee = dec(diff.theirs).isZero() ? null : `${diff.theirs} ${currency}`
    }
    if (diff.kind === 'currency' && diff.theirs !== null)
      next.fee = `${dec(ours.fee?.split(' ')[0] ?? '0').toFixed()} ${diff.theirs}`
  }
  return next
}

export function buildReconcileList(ledger: Ledger, accountId: string, run: ReconcileRun | null): ListRow[] {
  if (!run) return []
  const trades = (ledger.queryAll({ kind: 'trades', account: accountId }) as Trade[]).filter(
    (trade) => trade.kind === 'fill' && trade.time >= run.from && trade.time < run.to,
  )
  const byId = new Map(trades.map((trade) => [trade.id, trade]))
  const diffsOf = new Map<string, ReconcileDiff[]>()
  const rows: ListRow[] = []
  for (const diff of run.diffs) {
    if (diff.ourId === null) {
      const leg = parseLeg(diff.theirs)
      rows.push({
        key: `their:${diff.theirId}`,
        instrument: diff.field ?? '',
        time: null,
        state: 'only-theirs',
        theirs: leg,
        ours: null,
        fields: [],
      })
    } else diffsOf.set(diff.ourId, [...(diffsOf.get(diff.ourId) ?? []), diff])
  }
  for (const [id, diffs] of diffsOf) {
    const trade = byId.get(id)
    if (!trade) continue
    const ours = legOf(trade)
    const onlyOurs = diffs.some((diff) => diff.kind === 'extra')
    rows.push({
      key: `our:${id}`,
      instrument: trade.instrument,
      time: trade.time,
      state: onlyOurs ? 'only-ours' : 'differs',
      theirs: onlyOurs ? null : theirSide(ours, diffs),
      ours,
      fields: onlyOurs
        ? []
        : diffs.map((diff) => ({ field: diff.field ?? diff.kind, ours: diff.ours, theirs: diff.theirs })),
    })
  }
  if (trades.length === run.counts.ours)
    for (const trade of trades)
      if (!diffsOf.has(trade.id))
        rows.push({
          key: `our:${trade.id}`,
          instrument: trade.instrument,
          time: trade.time,
          state: 'matched',
          theirs: legOf(trade),
          ours: legOf(trade),
          fields: [],
        })
  // 没对上的排前面，各自按时间新的在前；交易所多出来的没有时间，排在没对上的最前
  const rank = { 'only-theirs': 0, 'only-ours': 1, differs: 1, matched: 2 } as const
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || (b.time ?? Infinity) - (a.time ?? Infinity))
}
