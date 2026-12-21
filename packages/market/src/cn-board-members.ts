// SPDX-License-Identifier: AGPL-3.0-only
// 一个板块的成分：成分名单加行情与涨停池合成每只票一行，挑龙头，汇总涨跌家数、涨停数、平均涨幅（#2692，TSP D08 / L17、复盘吧 Z22）。
// 思路参照 tick-stock-panel（shy3130/tick-stock-panel@2fcd397，MIT，2026-12-22 读）的 frontend/src/custom/concept-analysis/Page.tsx
// （enrichStock 把概念成分接上全市场行情、calcConceptStat 汇总一个概念），代码自己写。跟它有意不同的：
// - 龙头不打加权分（它的 leaderScore 权重没有出处），依次比：连板高度、此刻封没封住、涨跌幅、成交额，全并列取代码小的。
// - 停牌不进平均涨幅，也不算平盘（它把没有涨跌幅的票算平盘）。
// 纯函数，不认单位：涨跌幅给百分数出百分数，给小数出小数。
// 金样例 cn-board-members.vectors.json 由 scripts/cn_board_members_reference.py（照口径另写的 Python 参考实现）跑出，单测逐位对上。

/** 一只成分股的行情。没有行情的（刚上市、已摘牌）各列是 null。 */
export type CnMemberQuote = {
  symbol: string
  last: number | null
  changePercent: number | null
  amount: number | null
  /** 成交量；0 或 null 是今天还没成交过。 */
  volume: number | null
  /** 交易所口径的涨停价（ST、创业板、北交所各按各的幅度）；没有涨跌幅限制的（新股头几天、退市整理首日）是 null。 */
  limitPrice: number | null
}

export type CnBoardMember = {
  symbol: string
  /** 停牌、没有行情是 null。 */
  changePercent: number | null
  amount: number | null
  /** 此刻封没封在涨停；判不了（没有涨停池，也没有涨停价）是 null。 */
  limitUp: boolean | null
  /** 连板数：没封住是 0；封住了但不知道几板（涨停池不收 ST 与北交所，或涨停池没取到）是 null。 */
  streak: number | null
  suspended: boolean
}

/** 涨停池：在池里的票 → 连板数。 */
export type CnLimitUpPool = ReadonlyMap<string, number | null>

/**
 * 行情与涨停池合成一只票的状态。东方财富的涨停池不收 ST 与北交所（2026-12-21 的 86 只里一只都没有），所以在池里、或现价到了涨停价，都算封住。
 * open 是今天市场上有没有成交：没开盘时谁都没有成交量，不能当停牌。
 */
export function cnBoardMember(quote: CnMemberQuote, pool: CnLimitUpPool | null, open: boolean): CnBoardMember {
  const suspended = open && quote.last !== null && !((quote.volume ?? 0) > 0)
  const limitUp = suspended ? false : sealed(quote, pool)
  return {
    symbol: quote.symbol,
    changePercent: suspended ? null : quote.changePercent,
    amount: suspended ? null : quote.amount,
    limitUp,
    streak: limitUp === null ? null : limitUp ? (pool?.get(quote.symbol) ?? null) : 0,
    suspended,
  }
}

function sealed({ symbol, last, limitPrice }: CnMemberQuote, pool: CnLimitUpPool | null): boolean | null {
  if (pool?.has(symbol)) return true
  if (last !== null && limitPrice !== null && limitPrice > 0) return last >= limitPrice
  return pool === null ? null : false
}

/** 排行：涨跌幅从高到低，没有涨跌幅的（停牌、没有行情）在最后；并列比成交额，再比代码。 */
export function compareCnMembers(a: CnBoardMember, b: CnBoardMember): number {
  return desc(a.changePercent, b.changePercent) || desc(a.amount, b.amount) || (a.symbol < b.symbol ? -1 : 1)
}
const desc = (a: number | null, b: number | null) => {
  const [x, y] = [a ?? -Infinity, b ?? -Infinity]
  return x === y ? 0 : y - x
}

/** 龙头比到哪一项分出来的：only 是只有它一只在涨。 */
export type CnLeaderBy = 'only' | 'streak' | 'limitUp' | 'changePercent' | 'amount' | 'symbol'

/** 依次比的几项，大的在前。不知道几板的封住的票按首板算：它至少有一板，不能输给没封住的。 */
const LEADER_KEYS: readonly { by: CnLeaderBy; value: (member: CnBoardMember) => number }[] = [
  { by: 'streak', value: (member) => member.streak ?? (member.limitUp ? 1 : 0) },
  { by: 'limitUp', value: (member) => (member.limitUp ? 1 : 0) },
  { by: 'changePercent', value: (member) => member.changePercent! },
  { by: 'amount', value: (member) => member.amount ?? 0 },
]

/** 板块的龙头与它赢在哪一项；没有一只在涨（全跌、全停牌）时没有龙头，不拿跌得少的顶。 */
export function cnBoardLeader<T extends CnBoardMember>(members: readonly T[]): { member: T; by: CnLeaderBy } | null {
  let best: T | null = null
  let by: CnLeaderBy = 'only'
  let rest = members.filter((member) => (member.changePercent ?? 0) > 0)
  if (rest.length === 0) return null
  if (rest.length > 1)
    for (const key of LEADER_KEYS) {
      const top = Math.max(...rest.map(key.value))
      const kept = rest.filter((member) => key.value(member) === top)
      if (kept.length < rest.length) by = key.by
      rest = kept
      if (rest.length === 1) break
    }
  if (rest.length > 1) by = 'symbol'
  for (const member of rest) if (best === null || member.symbol < best.symbol) best = member
  return { member: best!, by }
}

export type CnBoardSummary<T extends CnBoardMember = CnBoardMember> = {
  /** 成分只数；rising + flat + falling + suspended + unquoted 就是它。 */
  count: number
  rising: number
  flat: number
  falling: number
  suspended: number
  /** 没停牌、但没有行情的。 */
  unquoted: number
  /** 此刻封住涨停的只数；一只都判不了是 null。 */
  limitUp: number | null
  /** 平均涨跌幅（等权）：只算有涨跌幅的；一只都没有是 null。 */
  averageChange: number | null
  leader: { member: T; by: CnLeaderBy } | null
}

/** 一个板块的汇总。 */
export function cnBoardSummary<T extends CnBoardMember>(members: readonly T[]): CnBoardSummary<T> {
  const priced = members.flatMap(({ suspended, changePercent }) =>
    suspended || changePercent === null ? [] : [changePercent],
  )
  const known = members.filter((member) => member.limitUp !== null)
  const suspended = members.filter((member) => member.suspended).length
  return {
    count: members.length,
    rising: priced.filter((change) => change > 0).length,
    flat: priced.filter((change) => change === 0).length,
    falling: priced.filter((change) => change < 0).length,
    suspended,
    unquoted: members.length - priced.length - suspended,
    limitUp: known.length === 0 ? null : known.filter((member) => member.limitUp).length,
    averageChange: priced.length === 0 ? null : priced.reduce((sum, change) => sum + change, 0) / priced.length,
    leader: cnBoardLeader(members),
  }
}
