// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simBoardRows } from './cn-boards'
import { simTradeDate } from './cn-pools'
import { previousTradingDay } from '../rules'
import { classifyPhases, EMOTION_REGIME, percentileRank } from '../cn-regime'
import { CN_BOARD_CHANGES } from '../wire/cn/board-changes'
import { CN_REGIME } from '../wire/cn/regime'
import { CN_EARNINGS } from '../wire/cn/earnings'
import { CN_SHORT_TERM } from '../wire/cn/short-term'
import { moodOf } from '../cn-mood'
import { moneyScore, techScore } from '../cn-earnings'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的每日复盘数据（#2423）：板块异动时间线 cn.boardChanges 与市场环境 cn.regime。只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 正式构建碰不到（依赖规则 no-sim-in-product）。和真实源同样的编号与字段（market wire/cn/board-changes.ts、regime.ts），数全是（交易日、时刻）的纯函数。
// 板块异动：取模拟概念板块排行前三个，一天里写死八条，有三条落在同一分钟（09:35）——界面测试要有「同一分钟标签堆叠」；
// 只给到「现在」那一分钟（问往日的给全天）。市场环境：最近 days 个交易日，故意留的形状：最早的几天没有存下情绪总分（存档开始以前），中间一天什么都没存。

const PROVIDER = 'sim'
const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const DEFINITIONS = [CN_BOARD_CHANGES, CN_REGIME, CN_EARNINGS, CN_SHORT_TERM]

export const simCnReviewSpecs = (): DatasetSpec[] =>
  DEFINITIONS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 30 }, origin: ORIGIN }),
  )

export const isSimCnReview = (dataset: string): boolean => DEFINITIONS.some((definition) => definition.id === dataset)

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits
const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)

type Move = {
  at: [number, number]
  /** 模拟概念板块排行里的第几个（0 起）。 */
  board: number
  direction: 'up' | 'down' | 'mixed'
  stocks: number
  change: number
  leader: string
  type: string
}

const MOVES: readonly Move[] = [
  { at: [9, 35], board: 0, direction: 'up', stocks: 5, change: 4.1, leader: '605990', type: 'rocket_launch' },
  { at: [9, 35], board: 1, direction: 'up', stocks: 4, change: 3.2, leader: '309790', type: 'quick_rebound' },
  { at: [9, 35], board: 2, direction: 'mixed', stocks: 3, change: 0.4, leader: '689990', type: 'large_buy' },
  { at: [10, 15], board: 0, direction: 'up', stocks: 6, change: 7.8, leader: '605990', type: 'limit_up_seal' },
  { at: [10, 40], board: 1, direction: 'down', stocks: 3, change: -2.9, leader: '689990', type: 'high_dive' },
  { at: [11, 5], board: 2, direction: 'up', stocks: 4, change: 2.6, leader: '309790', type: 'gap_up' },
  { at: [13, 20], board: 0, direction: 'up', stocks: 3, change: 5.5, leader: '605990', type: 'large_buy' },
  { at: [14, 10], board: 1, direction: 'down', stocks: 4, change: -4.4, leader: '004997', type: 'accelerate_down' },
]

function boardChanges(date: string, now: number): DatasetRow[] {
  const boards = simBoardRows('concept', date)
  const midnight = Date.parse(`${date}T00:00:00Z`) - BEIJING
  const rows: DatasetRow[] = []
  for (const move of MOVES) {
    const time = midnight + (move.at[0] * 60 + move.at[1]) * MINUTE
    const board = boards[move.board]
    if (time > now || !board) continue
    const leader = SIM_INSTRUMENTS.find((item) => item.code === move.leader)
    rows.unshift({
      time,
      clock: hhmm(time),
      board: String(board.name),
      boardCode: String(board.code),
      direction: move.direction,
      stocks: move.stocks,
      changePercent: move.change,
      leaderSymbol: leader?.ref ?? null,
      leaderName: leader?.name ?? move.leader,
      type: move.type,
    })
  }
  return rows
}

/** 最近 days 个交易日（含 end），从早到晚。 */
function tradingDays(end: string, days: number): string[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
  return dates
}

/** 模拟的 days 天里，最早的这几天（超过 days 的一半时取一半）没有存下情绪总分与强弱势家数。 */
const UNSTORED_DAYS = 8
const SCORE_LABELS = ['frozen', 'cold', 'neutral', 'warm', 'strong'] as const

function regime(end: string, days: number): DatasetRow[] {
  const dates = tradingDays(end, days)
  const unstored = Math.min(UNSTORED_DAYS, Math.floor(days / 2))
  const gap = days >= 3 ? dates.length - 2 : -1
  const base = dates.map((date, index) => {
    const n = dayIndex(date)
    const height = 2 + (n % 7)
    const firstBoard = 30 + ((n * 13) % 70)
    const ge2 = 4 + ((n * 7) % 24)
    const promoPool = 12 + (n % 15)
    const promoRate = round(((n * 11) % 40) / 100 + 0.1, 4)
    const completeness = height >= 3 ? round(Math.min(1, (height - 1 - (n % 3)) / (height - 1)), 4) : null
    const score = 25 + ((n * 17) % 60)
    return { date, index, n, height, firstBoard, ge2, promoPool, promoRate, completeness, score }
  })
  const kept = base.filter((item) => item.index !== gap)
  const label = (score: number) =>
    SCORE_LABELS[score >= 70 ? 4 : score >= 55 ? 3 : score >= 45 ? 2 : score >= 30 ? 1 : 0]!
  const phases = classifyPhases(
    kept.map((item) => ({
      maxStreak: item.height,
      firstBoard: item.firstBoard,
      ge2: item.ge2,
      promoRate: item.promoRate,
      sealRate: 0.6 + (item.n % 20) / 100,
      state: item.index >= unstored ? EMOTION_REGIME[label(item.score)] : null,
    })),
  )
  const heights = base.map((item) => (item.index === gap ? null : item.height))
  const firsts = base.map((item) => (item.index === gap ? null : item.firstBoard))
  const ge2s = base.map((item) => (item.index === gap ? null : item.ge2))
  const promos = base.map((item) => (item.index === gap ? null : item.promoRate))
  const completes = base.map((item) => (item.index === gap ? null : item.completeness))
  return base.map((item): DatasetRow => {
    if (item.index === gap)
      return Object.fromEntries([
        ...CN_REGIME.fields.map((entry) => [entry.name, null]),
        ['date', item.date],
        ['missing', 'No archive for this day (simulated gap)'],
      ])
    const stored = item.index >= unstored
    const dimension = (shift: number) => (stored ? Math.max(0, Math.min(100, item.score + shift)) : null)
    return {
      date: item.date,
      emotionScore: stored ? item.score : null,
      emotionLabel: stored ? label(item.score) : null,
      indexScore: dimension(-5),
      profitScore: dimension(4),
      moneyScore: dimension(-2),
      speculationScore: dimension(8),
      resilienceScore: dimension(-8),
      mainlineScore: dimension(2),
      limitUp: 20 + ((item.n * 7) % 40),
      limitDown: (item.n * 5) % 12,
      sealRate: round(55 + (item.n % 30)),
      height: item.height,
      firstBoard: item.firstBoard,
      ge2: item.ge2,
      ge3: Math.max(0, item.ge2 - 6),
      ge5: Math.max(0, item.height - 4),
      promoRate: round(item.promoRate * 100),
      promoPool: item.promoPool,
      completeness: item.completeness === null ? null : round(item.completeness * 100),
      heightPercentile: percentileRank(heights, item.index),
      firstBoardPercentile: percentileRank(firsts, item.index),
      ge2Percentile: percentileRank(ge2s, item.index),
      promoPercentile: percentileRank(promos, item.index),
      completenessPercentile: percentileRank(completes, item.index),
      phase: phases[kept.indexOf(item)] ?? null,
      strongUp: stored ? 120 + ((item.n * 19) % 200) : null,
      strongDown: stored ? 60 + ((item.n * 23) % 200) : null,
      missing: stored ? null : 'No stored sentiment score before the archive started (simulated)',
    }
  })
}

/** 一天什么都没存的空行（各列 null，missing 写原因）：模拟数据里倒数第二天留一个，横轴不少那一天。 */
const emptyRow = (fields: readonly { name: string }[], date: string): DatasetRow =>
  Object.fromEntries([
    ...fields.map((entry) => [entry.name, null]),
    ['date', date],
    ['missing', 'No archive for this day (simulated gap)'],
  ])

function earnings(end: string, days: number): DatasetRow[] {
  const dates = tradingDays(end, days)
  const gap = days >= 3 ? dates.length - 2 : -1
  return dates.map((date, index): DatasetRow => {
    if (index === gap) return emptyRow(CN_EARNINGS.fields, date)
    const n = dayIndex(date)
    const limitUp = 20 + ((n * 7) % 40)
    const broken = 8 + ((n * 3) % 15)
    const upShare = 0.25 + ((n * 13) % 60) / 100
    const indexChange = round((((n * 37) % 600) - 300) / 100)
    const row: DatasetRow = {
      date,
      limitUp,
      limitUpGrowth: round((((n * 11) % 80) - 40) / 1),
      limitDown: (n * 5) % 12,
      broken,
      sealRate: round((limitUp / (limitUp + broken)) * 100),
      prevLimitUpCount: 18 + (n % 14),
      prevLimitUpChange: round((((n * 11) % 900) - 300) / 100),
      upShare: round(upShare * 100),
      indexChange,
      techScore: techScore(upShare),
      moneyScore: moneyScore(indexChange),
      strengthScore: round((techScore(upShare) + moneyScore(indexChange)) / 2, 1),
      missing: null,
    }
    for (let band = 1; band <= 6; band++) {
      row[`prevBand${band}`] = (n * band) % 9
      row[`capBand${band}`] = round((((n * (band + 3)) % 700) - 300) / 100)
    }
    return row
  })
}

function shortTerm(end: string, days: number): DatasetRow[] {
  const dates = tradingDays(end, days)
  const gap = days >= 3 ? dates.length - 2 : -1
  return dates.map((date, index): DatasetRow => {
    if (index === gap) return emptyRow(CN_SHORT_TERM.fields, date)
    const n = dayIndex(date)
    const average = round((((n * 29) % 1000) - 600) / 100)
    const height = 2 + (n % 6)
    return {
      date,
      bigRiseCount: 30 + (n % 40),
      bigRiseAvg: average,
      bigRiseAvgMain: round(average + 0.4),
      bigRiseAvgChinext: round(average - 0.8),
      bigRiseAvgStar: round(average - 1.2),
      mood: moodOf(average),
      bigMeat: n % 9,
      bigFace: (n * 3) % 11,
      pressureHeight: height,
      pressureDate: dates[Math.max(0, index - (n % 4))] ?? date,
      missing: null,
    }
  })
}

/** 取一张模拟的每日复盘数据集；参数不对抛 invalid_request。 */
export async function querySimCnReview(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const input = parsed.data as { date?: string; days?: number }
  if (dataset === CN_REGIME.id) {
    const end = simTradeDate(now, input.date)
    return {
      dataset,
      asOf: Math.min(now, Date.parse(`${end}T07:00:00Z`)),
      availableAt: now,
      source: { provider: PROVIDER, fallback: false },
      rows: regime(end, input.days ?? 30),
    }
  }
  if (dataset === CN_EARNINGS.id || dataset === CN_SHORT_TERM.id) {
    const end = simTradeDate(now, input.date)
    return {
      dataset,
      asOf: Math.min(now, Date.parse(`${end}T07:00:00Z`)),
      availableAt: now,
      source: { provider: PROVIDER, fallback: false },
      rows: dataset === CN_EARNINGS.id ? earnings(end, input.days ?? 30) : shortTerm(end, input.days ?? 30),
    }
  }
  const date = simTradeDate(now, input.date)
  const rows = boardChanges(date, now)
  const asOf = Math.min(now, Date.parse(`${date}T07:00:00Z`))
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}
