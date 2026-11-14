// SPDX-License-Identifier: AGPL-3.0-only
import type { ReconcileRunInput } from './actions.ts'
import { canon, dec, ZERO } from './num.ts'
import type { Fee, ReconcileDiff, Side, Trade } from './types.ts'

// 对账（#1952，产品稿「对账与盈亏结构」）：成交层。台账里的成交和交易所回来的成交，按交易所成交编号逐笔配对，纯函数，不碰 Node 与 DOM。
// 差异种类照 ReconcileDiffKind，方向约定（我们自定的，界面据此写「哪边少了哪条」）：
// - missing：交易所有、KATANA 台账没有（KATANA 这边少了一条）：ourId 是 null，theirId 是交易所成交号。
// - extra：KATANA 台账有、交易所没有（KATANA 这边多了一条）：ourId 是台账成交 id，theirId 是 null。
//   这两种的 field 写品种，有这一笔的那一边写 `买卖 数量 @ 价格`（例 `buy 0.01 @ 60000`），界面据此写清哪边少了哪条。
// - qty / price / fee / currency：两边都有，字段不同；field 写字段名，ours / theirs 写两边的值。
// 配对键是品种加成交号；成交号相同但方向不同，不是同一笔：记一条 extra 加一条 missing，不当字段差异。台账里同一个成交号出现两次，第二笔记 extra。
// 两边一笔都没比过，记 incomplete，不记 ok。
// 台账里没有成交号的成交（手工补录）配不上交易所的任何一笔，窗口里有就记 extra。
// 手续费符号是台账的：扣费为正，返佣为负（交易所给的符号相反，由调用方换好再传进来）。

/** 交易所回来的一笔成交，已经换成台账的单位（数量是台账用的基础币）与符号。 */
export type ExchangeFill = {
  /** 交易所成交编号（OKX 的 tradeId）。 */
  execId: string
  instrument: string
  side: Side
  qty: string
  price: string
  time: number
  /** 扣费为正、返佣为负；没有手续费是 null。 */
  fee: Fee | null
}

export type ReconcileTradesInput = {
  /** 窗口，UTC 毫秒，含头不含尾。 */
  from: number
  to: number
  /** 这个账户在台账里的成交（调用方只给生效的）；窗口外的会被忽略。 */
  ours: readonly Pick<
    Trade,
    'id' | 'instrument' | 'side' | 'qty' | 'price' | 'time' | 'execId' | 'fees' | 'kind' | 'deletedAt'
  >[]
  /** 交易所这边的成交；窗口外的会被忽略。 */
  theirs: readonly ExchangeFill[]
  /**
   * 交易所给的数据从哪一刻起是全的（比如它只保留近几天，或一次只给最近 N 笔）；null 是不知道。
   * 窗口开头早于它，那一段两边都不比，结果只要没有差异就记 incomplete，不记 ok。
   */
  coveredFrom: number | null
  /** 换算不了单位、没法比的成交笔数（两边都已经排除在外）；大于零同样不记 ok。 */
  unverifiable: number
  /** 对账发生的时刻与调的接口名。 */
  at: number
  endpoint: string
}

const describe = (fill: { side: Side; qty: string; price: string }): string =>
  `${fill.side} ${fill.qty} @ ${fill.price}`

const sameNumber = (a: string, b: string): boolean => dec(a).eq(dec(b))

/** 一笔成交的手续费按币种合计（零的币种不留）。 */
function feeTotals(fees: readonly Fee[]): Map<string, string> {
  const sums = new Map<string, ReturnType<typeof dec>>()
  for (const fee of fees) sums.set(fee.currency, (sums.get(fee.currency) ?? ZERO).plus(dec(fee.amount)))
  const out = new Map<string, string>()
  for (const [currency, sum] of sums) if (!sum.isZero()) out.set(currency, canon(sum))
  return out
}

function compareFees(ours: readonly Fee[], theirs: Fee | null, ourId: string, theirId: string): ReconcileDiff[] {
  const a = feeTotals(ours)
  const b = feeTotals(theirs ? [theirs] : [])
  const pair = { ourId, theirId }
  // 两边各有一个币种且不是同一种：币种不一致，不比数额
  if (a.size === 1 && b.size === 1 && ![...a.keys()].every((currency) => b.has(currency)))
    return [{ kind: 'currency', ...pair, field: 'fee.currency', ours: [...a.keys()][0], theirs: [...b.keys()][0] }]
  const out: ReconcileDiff[] = []
  for (const currency of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const mine = a.get(currency) ?? '0'
    const other = b.get(currency) ?? '0'
    if (!sameNumber(mine, other))
      out.push({ kind: 'fee', ...pair, field: `fee.${currency}`, ours: mine, theirs: other })
  }
  return out
}

/**
 * 成交层对账：产出一条可以直接交给 `reconcile.add` 的记录。
 * 状态：有差异记 diff；没差异但窗口没有全覆盖或有换算不了的成交，记 incomplete；否则 ok。
 */
export function reconcileTrades(input: ReconcileTradesInput): ReconcileRunInput {
  const start = input.coveredFrom === null ? input.to : Math.max(input.from, input.coveredFrom)
  const inWindow = (time: number) => time >= start && time < input.to
  const ours = input.ours.filter((trade) => trade.deletedAt === null && trade.kind === 'fill' && inWindow(trade.time))
  const theirs = input.theirs.filter((fill) => inWindow(fill.time))

  // 配对键是品种加成交号：成交号只保证在品种内唯一（OKX 是否跨品种唯一待核对），不同品种撞号不能互相覆盖
  const keyOf = (instrument: string, execId: string) => `${instrument}\u0000${execId}`
  const byExec = new Map(theirs.map((fill) => [keyOf(fill.instrument, fill.execId), fill]))
  const used = new Set<string>()
  const diffs: ReconcileDiff[] = []
  let matched = 0

  for (const trade of ours) {
    const key = trade.execId === null ? null : keyOf(trade.instrument, trade.execId)
    const other = key === null ? undefined : byExec.get(key)
    // 同一个成交号在台账里出现第二次：交易所只有一笔，第二笔算台账多出来的
    if (!other || used.has(key!) || trade.side !== other.side) {
      diffs.push({
        kind: 'extra',
        ourId: trade.id,
        theirId: null,
        field: trade.instrument,
        ours: describe(trade),
        theirs: null,
      })
      continue
    }
    used.add(key!)
    const pair = { ourId: trade.id, theirId: other.execId }
    const found: ReconcileDiff[] = []
    if (!sameNumber(trade.qty, other.qty))
      found.push({ kind: 'qty', ...pair, field: 'qty', ours: trade.qty, theirs: other.qty })
    if (!sameNumber(trade.price, other.price))
      found.push({ kind: 'price', ...pair, field: 'price', ours: trade.price, theirs: other.price })
    found.push(...compareFees(trade.fees, other.fee, trade.id, other.execId))
    if (found.length === 0) matched += 1
    diffs.push(...found)
  }
  for (const fill of theirs)
    if (!used.has(keyOf(fill.instrument, fill.execId)))
      diffs.push({
        kind: 'missing',
        ourId: null,
        theirId: fill.execId,
        field: fill.instrument,
        ours: null,
        theirs: describe(fill),
      })

  // 两边一笔都没比过（快照拿空了、账户刚连上）不是「对上了」
  const compared = ours.length + theirs.length > 0
  const covered = compared && input.coveredFrom !== null && input.coveredFrom <= input.from && input.unverifiable === 0
  return {
    from: input.from,
    to: input.to,
    layer: 'trades',
    status: diffs.length > 0 ? 'diff' : covered ? 'ok' : 'incomplete',
    counts: { ours: ours.length, theirs: theirs.length, matched },
    diffs,
    at: input.at,
    endpoint: input.endpoint,
  }
}
