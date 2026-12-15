// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//
// A 股板块强度（#2856，TSP L13「领涨主线与领跌方向」、L14「概念矩阵」）：龙头分（6 因子）、板块强度与风险分、5 种排序、领涨 / 领跌两榜。
// 口径照 tick-stock-panel（shy3130/tick-stock-panel，提交 039b859，2026-12-15 读）的 frontend/src/custom/concept-analysis/Page.tsx：
// leaderScore（135 行）、calcConceptStat（178 行）、statSort（232 行）、领涨 / 领跌两榜的取法（305–306 行）；行业页 industry-analysis/Page.tsx
// 的同名函数逐字相同（同日 diff 过）。按我们的架构重写，没有拷代码；因子、区间、权重是 TSP 的出厂口径，原样保留。原许可证：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 输入用数据集 cn.boardMembers 的单位（wire/cn/history.ts）：涨跌幅、换手是百分数（3.5 是 3.5%），金额是元。TSP 的涨跌幅是小数，这里进公式前除以 100。
//
// 跟 TSP 有意不同的地方（金样例 cn-board-strength.vectors.json 里有完整的数据时逐位对上，缺数的样例另写 ours 与 why）：
// 1. 缺的输入不当 0。TSP 把缺的涨幅、换手、成交额、市值、连板当 0，量比当 1（都折成 0 分；缺涨幅反而折成 1/6 的动能分）。
//    这里缺哪项，那个因子不进分，权重在有值的因子之间重新归一：score = Σ(有值因子的分 × 权重) ÷ Σ(有值因子的权重) × 100，结果里写缺哪几项、按几项算。
//    选重新归一、不选「缺项算 0 但标出来」：我们的数据源（新浪板块成分）整列没有量比，连板数只在涨停池取到时才有；缺项算 0 等于给全市场每只票
//    同扣 7 分，龙头分的刻度就跟 TSP 对不上（满分到不了 100），而且「缺」和「真的是 0」在分数上分不开。重新归一以后，有值的那几项跟 TSP 同刻度，
//    缺什么照实写在旁边。代价是只剩一两项有值的票分数会偏高，所以结果里带 used（按几项算），界面写「按 N/6 项算」。
// 2. 没有涨跌幅的票算「没有行情」：不打龙头分、不进均涨幅与上涨占比，计入覆盖率的分母（coverage = 有行情的成分 ÷ 全部成分）。
//    TSP 把它们算平盘，也拿它们当强势股占比、弱势股占比的分母。
// 3. 板块强度与风险分同样只在有值的子项之间归一：一只有行情的成分都没有的板块，强度与风险是 null（排在最后），不按 0 排。
// 4. 领跌方向不收已经在领涨主线里的板块：TSP 两榜各取全部板块的前 10，板块少的时候同一个板块两边都出现；我们一屏同一个数只出现一次（docs/agents/invariants.md）。
//    板块不到两榜之和时，领涨主线只取一半，剩下的归领跌方向。

/** 龙头分的六个因子，顺序就是 TSP 加权求和的顺序（浮点加法照这个顺序，才逐位一致）。 */
export const LEADER_FACTORS = ['momentum', 'turnover', 'amount', 'cap', 'volume', 'boards'] as const
export type LeaderFactor = (typeof LEADER_FACTORS)[number]

/** 权重（TSP leaderScore）：涨幅 35%、换手 22%、成交额 18%、市值 15%、量比 7%、连板 3%，和为 1。 */
export const LEADER_WEIGHTS: Readonly<Record<LeaderFactor, number>> = {
  momentum: 0.35,
  turnover: 0.22,
  amount: 0.18,
  cap: 0.15,
  volume: 0.07,
  boards: 0.03,
}

/** 因子压到 0–1 的区间（TSP leaderScore）：换手按 30% 封顶、成交额 200 亿、市值 3000 亿，三者取 log1p 压缩；量比 1 到 5、连板 0 到 5 线性。 */
export const LEADER_CAPS = {
  turnoverPercent: 30,
  amount: 20_000_000_000,
  cap: 300_000_000_000,
  volumeRatio: 5,
  boards: 5,
} as const

/** 板块强度的五个子项与权重（TSP calcConceptStat 的 heatScore），顺序同 TSP 的加法顺序。 */
export const STRENGTH_PARTS = ['avg', 'up', 'strong', 'amount', 'leader'] as const
export type StrengthPart = (typeof STRENGTH_PARTS)[number]
export const STRENGTH_WEIGHTS: Readonly<Record<StrengthPart, number>> = {
  avg: 0.38,
  up: 0.2,
  strong: 0.16,
  amount: 0.12,
  leader: 0.14,
}

/** 风险分的两个子项（TSP 的 riskScore）：均涨幅越低越险（55%）、弱势股占比（45%）。 */
export const RISK_PARTS = ['avg', 'weak'] as const
export type RiskPart = (typeof RISK_PARTS)[number]
export const RISK_WEIGHTS: Readonly<Record<RiskPart, number>> = { avg: 0.55, weak: 0.45 }

/** 强势股 / 弱势股的线：涨跌幅 ≥ 5% / ≤ −5%（TSP 的 0.05，百分数写 5）。ST 的涨跌停是 5%，涨停的 ST 也算强势股，同 TSP。 */
export const STRONG_PERCENT = 5
/** 板块总成交额的封顶（log1p 压缩）：800 亿（TSP）。 */
export const BOARD_AMOUNT_CAP = 80_000_000_000
/** 强势股 / 弱势股占比到多少算满分：成分的 18%（TSP）。 */
export const STRONG_SHARE_FULL = 0.18

export type BoardSort = 'strength' | 'change' | 'leader' | 'amount' | 'drop'
export const BOARD_SORTS: readonly BoardSort[] = ['strength', 'change', 'leader', 'amount', 'drop']

/** 一只成分股（cn.boardMembers 的一行，加上连板数与量比；单位同数据集）。 */
export type BoardMemberInput = {
  symbol: string
  name: string
  /** 涨跌幅，百分数；null 是没有行情（停牌、上游没给）。 */
  changePercent: number | null
  /** 换手率，百分数。 */
  turnoverRate: number | null
  /** 成交额，元。 */
  amount: number | null
  floatMarketCap: number | null
  marketCap: number | null
  /** 量比；数据源没有就是 null。 */
  volumeRatio: number | null
  /** 连板数：今天涨停的是涨停池里的连板数，没涨停的是 0（这是知道的 0，不是缺）；涨停池取不到时是 null。 */
  streak: number | null
  /** 今天在不在涨停池里；涨停池取不到时是 null。只用来显示。 */
  limitUp?: boolean | null
}

export type LeaderPartResult = {
  factor: LeaderFactor
  /** 原值（涨跌幅、换手是百分数；市值优先取流通市值）；缺是 null。 */
  raw: number | null
  /** 压到 0–1 以后的分；缺是 null。 */
  value: number | null
  weight: number
  /** 对总分的贡献（分，按有值因子的权重归一以后）；缺是 null。各段加起来就是总分（浮点误差内）。 */
  contribution: number | null
}

export type LeaderScore = {
  /** 0–100；没有行情（缺涨跌幅）是 null。 */
  score: number | null
  parts: LeaderPartResult[]
  /** 缺的因子。 */
  missing: LeaderFactor[]
  /** 按几项算（有值的因子数）。 */
  used: number
}

export type ScoredMember = BoardMemberInput & { leader: LeaderScore; st: boolean }

export type ScorePart<K extends string> = { key: K; value: number | null; weight: number; contribution: number | null }
export type CompositeScore<K extends string> = { score: number | null; parts: ScorePart<K>[]; missing: K[] }

export type BoardStat = {
  name: string
  /** 去重以后的成分只数。 */
  count: number
  /** 有行情（有涨跌幅）的只数。 */
  priced: number
  /** 覆盖率：priced ÷ count；没有成分是 null。 */
  coverage: number | null
  /** 成分按龙头分从高到低（没有行情的排在最后，按原来的顺序）。 */
  members: ScoredMember[]
  /** 均涨幅、中位涨幅：百分数；没有行情是 null。 */
  avgChange: number | null
  medianChange: number | null
  up: number
  down: number
  flat: number
  /** 上涨占比：up ÷ priced；没有行情是 null。 */
  upRate: number | null
  strong: number
  weak: number
  /** 成交额合计（有成交额的成分相加）；一只都没有是 null。 */
  totalAmount: number | null
  avgTurnover: number | null
  avgVolumeRatio: number | null
  /** 龙头分最高的那只；没有行情是 null。 */
  leader: ScoredMember | null
  strength: CompositeScore<StrengthPart>
  risk: CompositeScore<RiskPart>
  /** 有行情的成分里出现过的缺项（龙头分的因子），按因子顺序；没有行情的成分记在覆盖率里，不算在这里。 */
  missing: LeaderFactor[]
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 夹到 0–1；不是有限数的是 0（TSP clamp01）。 */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function average(values: readonly number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}

function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * 加权求和，缺项在有值的项之间重新归一。全都有值时权重和按定义是 1（不拿浮点相加的 0.9999999999999999 去除），跟 TSP 逐位一致；
 * 全都缺是 null。
 */
function composite<K extends string>(
  keys: readonly K[],
  weights: Readonly<Record<K, number>>,
  values: Readonly<Record<K, number | null>>,
): CompositeScore<K> {
  let sum = 0
  let weight = 0
  const missing: K[] = []
  for (const key of keys) {
    const value = values[key]
    if (value === null) missing.push(key)
    else {
      sum += value * weights[key]
      weight += weights[key]
    }
  }
  const share = missing.length === 0 ? 1 : weight
  const score = missing.length === keys.length ? null : (sum * 100) / share
  const parts = keys.map((key) => {
    const value = values[key]
    return {
      key,
      value,
      weight: weights[key],
      contribution: value === null || score === null ? null : (value * weights[key] * 100) / share,
    }
  })
  return { score, parts, missing }
}

/** log1p 压缩到 0–1（负数按 0）。 */
const logPart = (value: number, cap: number) => clamp01(Math.log1p(Math.max(value, 0)) / Math.log1p(cap))

/**
 * 龙头分（TSP leaderScore）：涨幅动能 clamp((涨跌幅 + 2%) ÷ 12%)、换手 log1p(换手%) ÷ log1p(30)、成交额 log1p ÷ log1p(200 亿)、
 * 市值（优先流通市值）log1p ÷ log1p(3000 亿)、量比 (量比 − 1) ÷ 4、连板 ÷ 5，各夹到 0–1，按 35 / 22 / 18 / 15 / 7 / 3 加权，× 100。
 * 缺的因子不进分（见文件头第 1 条）；缺涨跌幅的票没有分（第 2 条）。
 */
export function leaderScore(member: BoardMemberInput): LeaderScore {
  const change = num(member.changePercent)
  const turnover = num(member.turnoverRate)
  const amount = num(member.amount)
  const cap = num(member.floatMarketCap) ?? num(member.marketCap)
  const volume = num(member.volumeRatio)
  const boards = num(member.streak)
  const raw: Record<LeaderFactor, number | null> = { momentum: change, turnover, amount, cap, volume, boards }
  const values: Record<LeaderFactor, number | null> = {
    momentum: change === null ? null : clamp01((change / 100 + 0.02) / 0.12),
    turnover: turnover === null ? null : logPart(turnover, LEADER_CAPS.turnoverPercent),
    amount: amount === null ? null : logPart(amount, LEADER_CAPS.amount),
    cap: cap === null ? null : logPart(cap, LEADER_CAPS.cap),
    volume: volume === null ? null : clamp01((volume - 1) / (LEADER_CAPS.volumeRatio - 1)),
    boards: boards === null ? null : clamp01(boards / LEADER_CAPS.boards),
  }
  const result = composite(LEADER_FACTORS, LEADER_WEIGHTS, values)
  // 没有涨跌幅就没有行情：不打分（别的因子都在也不算）。
  const score = change === null ? null : result.score
  return {
    score,
    parts: result.parts.map((part) => ({
      factor: part.key,
      raw: raw[part.key],
      value: part.value,
      weight: part.weight,
      contribution: score === null ? null : part.contribution,
    })),
    missing: result.missing,
    used: LEADER_FACTORS.length - result.missing.length,
  }
}

/** 名字以 ST、*ST 开头（全角星号与空格也认）的是 ST 股。 */
export const isSt = (name: string): boolean => /^[*＊]?\s*S\s*T/i.test(name.trim())

/** 龙头分从高到低；没有分的排在最后，同分保持原来的顺序（Array.prototype.sort 是稳定的）。 */
const byLeader = (a: ScoredMember, b: ScoredMember) =>
  a.leader.score === null
    ? b.leader.score === null
      ? 0
      : 1
    : b.leader.score === null
      ? -1
      : b.leader.score - a.leader.score

/**
 * 一个板块的统计（TSP calcConceptStat）：按代码去重（留第一次出现的，空代码不收），算均涨幅、中位、涨跌家数、强弱势股、成交额、龙头，
 * 再算强度：均涨幅 clamp((均涨 + 2%) ÷ 9%) 38%、上涨占比 clamp((占比 − 35%) ÷ 55%) 20%、强势股 clamp(只数 ÷ (成分 × 18%)) 16%、
 * 成交额 log1p ÷ log1p(800 亿) 12%、龙头分 ÷ 100 14%；风险：clamp((−均涨 + 1%) ÷ 8%) 55%、弱势股 clamp(只数 ÷ (成分 × 18%)) 45%。
 * 「成分」这里是有行情的只数（文件头第 2 条）。
 */
export function boardStat(name: string, input: readonly BoardMemberInput[]): BoardStat {
  const seen = new Set<string>()
  const members: ScoredMember[] = []
  for (const member of input) {
    const key = String(member.symbol ?? '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    members.push({ ...member, leader: leaderScore(member), st: isSt(String(member.name ?? '')) })
  }
  const changes = members.map((member) => num(member.changePercent)).filter((value): value is number => value !== null)
  const turnovers = members.map((member) => num(member.turnoverRate)).filter((value): value is number => value !== null)
  const ratios = members.map((member) => num(member.volumeRatio)).filter((value): value is number => value !== null)
  const amounts = members.map((member) => num(member.amount)).filter((value): value is number => value !== null)
  const priced = changes.length
  const fractions = changes.map((value) => value / 100)
  const up = fractions.filter((value) => value > 0).length
  const down = fractions.filter((value) => value < 0).length
  const strong = fractions.filter((value) => value >= STRONG_PERCENT / 100).length
  const weak = fractions.filter((value) => value <= -STRONG_PERCENT / 100).length
  const avg = average(fractions)
  const totalAmount = amounts.length ? amounts.reduce((sum, value) => sum + value, 0) : null
  const sorted = [...members].sort(byLeader)
  const leader = sorted[0]?.leader.score != null ? sorted[0] : null
  const upRate = priced ? up / priced : null
  const full = Math.max(1, priced * STRONG_SHARE_FULL)
  const strength = composite(STRENGTH_PARTS, STRENGTH_WEIGHTS, {
    avg: avg === null ? null : clamp01((avg + 0.02) / 0.09),
    up: upRate === null ? null : clamp01((upRate - 0.35) / 0.55),
    strong: priced ? clamp01(strong / full) : null,
    amount: totalAmount === null ? null : clamp01(Math.log1p(totalAmount) / Math.log1p(BOARD_AMOUNT_CAP)),
    leader: leader === null ? null : clamp01(leader.leader.score! / 100),
  })
  const risk = composite(RISK_PARTS, RISK_WEIGHTS, {
    avg: avg === null ? null : clamp01((-avg + 0.01) / 0.08),
    weak: priced ? clamp01(weak / full) : null,
  })
  // 没有行情的成分不算缺项（它们记在覆盖率里）。
  const missingSet = new Set(members.flatMap((member) => (member.leader.score === null ? [] : member.leader.missing)))
  const medianFraction = median(fractions)
  return {
    name,
    count: members.length,
    priced,
    coverage: members.length ? priced / members.length : null,
    members: sorted,
    avgChange: avg === null ? null : avg * 100,
    medianChange: medianFraction === null ? null : medianFraction * 100,
    up,
    down,
    flat: priced - up - down,
    upRate,
    strong,
    weak,
    totalAmount,
    avgTurnover: average(turnovers),
    avgVolumeRatio: average(ratios),
    leader,
    // 一只有行情的都没有：强度与风险没有意义（只剩成交额一项也不算），整个是 null。
    strength: priced ? strength : { ...strength, score: null, parts: strength.parts.map(nullPart) },
    risk,
    missing: LEADER_FACTORS.filter((factor) => missingSet.has(factor)),
  }
}

const nullPart = <K extends string>(part: ScorePart<K>): ScorePart<K> => ({ ...part, contribution: null })

/** 从大到小；null 排在最后。 */
const desc = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a)
/** 从小到大；null 排在最后。 */
const asc = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a - b)

/**
 * 5 种排序（TSP statSort）：强度、均涨幅从高到低、龙头分从高到低、成交额从多到少、均涨幅从低到高（跌幅）。缺的值一律排在最后；
 * 同值保持原来的顺序。
 */
export function sortBoards(stats: readonly BoardStat[], by: BoardSort): BoardStat[] {
  const compare = (a: BoardStat, b: BoardStat): number => {
    switch (by) {
      case 'change':
        return desc(a.avgChange, b.avgChange)
      case 'leader':
        return desc(a.leader?.leader.score ?? null, b.leader?.leader.score ?? null)
      case 'amount':
        return desc(a.totalAmount, b.totalAmount)
      case 'drop':
        return asc(a.avgChange, b.avgChange)
      case 'strength':
      default:
        return desc(a.strength.score, b.strength.score)
    }
  }
  return [...stats].sort(compare)
}

/**
 * 领涨主线与领跌方向（TSP 305–306 行：两榜各按强度、跌幅取前 size 个）。跟 TSP 不同：领跌方向不收已经在领涨主线里的板块
 * （文件头第 4 条），也不收没有行情的板块（它没有跌幅可比）；有行情的板块不到 2 × size 个时，领涨主线只取一半（向上取整），
 * 剩下的留给领跌方向，免得板块少的时候领跌方向一个都没有。
 */
export function pulseLists(stats: readonly BoardStat[], size: number): { leading: BoardStat[]; falling: BoardStat[] } {
  const scored = sortBoards(stats, 'strength').filter((stat) => stat.strength.score !== null)
  const leading = scored.slice(0, Math.min(size, Math.ceil(scored.length / 2)))
  const taken = new Set(leading)
  const falling = sortBoards(stats, 'drop')
    .filter((stat) => !taken.has(stat) && stat.avgChange !== null)
    .slice(0, size)
  return { leading, falling }
}
