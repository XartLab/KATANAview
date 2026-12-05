// SPDX-License-Identifier: AGPL-3.0-only
// A 股情绪曲线的一天（#2703，复盘吧 Z49 / Z99「情绪数据」的大面、大肉、压力高度、最新高度）：由那一天的全市场日线加昨日连板数算。
// 纯函数，真实源（本机服务由日线存档逐日回算）和模拟源跑同一份。复盘吧没有公开公式，口径是我们在 #2703 写定的：
// - 大面：（最高 − 收盘）÷ 昨收 ≥ 这只票那天的涨跌幅限制 × bigLossRatio（「一个涨跌停幅度的回撤」）。
// - 大肉：（收盘 − 最低）÷ 昨收 ≥ 涨跌幅限制 × bigGainRatio。
// - 压力高度：大面或收在跌停价的票里，昨日连板数的最大值（亏钱效应打到多高）；没有这样的票是 0，不是空。
// - 最新高度：收在涨停价的票里，连板数（昨日连板 + 1）的最大值；没有涨停是 0。
// 涨跌幅限制问规则表（rules.ts 的 rulesFor：主板 10%、创业板与科创板 20%、北交所 30%、ST 按那天的规则层），涨跌停价用 limitPrices（同下单与图上画的）。
// 那天不设涨跌幅的票（新股前几日）不计入；昨收、最高、最低、收盘缺一个的票（停牌、缺值）不计入。
// 参考思路：tick-stock-panel（shy3130/tick-stock-panel，MIT，提交 51f0929）的 backend/app/services/emotion_score.py、market_recap.py
// 由全市场日线自己算情绪、不依赖上游榜单的做法；那里没有大面、大肉、压力高度，公式与代码是我们自己写的。

import type { Instrument } from './instruments'
import { limitPrices, rulesFor, type Board } from './rules'

/** 一只票在这一天的日线与昨日连板数。价是元，不复权（昨收是交易所口径，除权日是参考价）。 */
export type CnEmotionBar = {
  symbol: string
  name: string
  /** 交易所分板；认不出（不是股票）是 null，不计入。 */
  board: Board | null
  /** 简称带 ST / *ST。 */
  st: boolean
  /** 上市头几天、那天不设涨跌幅。 */
  newListing: boolean
  prevClose: number | null
  high: number | null
  low: number | null
  close: number | null
  /** 昨日连板数（昨天没涨停是 0）；不知道（昨天没有存档）是 null。 */
  prevStreak: number | null
}

export type CnEmotionOptions = {
  /** 交易日（YYYY-MM-DD，北京时间）：涨跌幅限制按这一天的规则层取（如主板 ST 2026-07-06 起 5% → 10%）。 */
  date: string
  /** 大面的阈值是涨跌幅限制的几倍。 */
  bigLossRatio?: number
  /** 大肉的阈值是涨跌幅限制的几倍。 */
  bigGainRatio?: number
}

/**
 * 默认阈值：一个涨跌停幅度（倍数 1）。
 * 依据: 推导（「一个涨跌停幅度的回撤」，#2703 实现决定），待定，测量票 #2705。
 */
export const CN_EMOTION_DEFAULTS = { bigLossRatio: 1, bigGainRatio: 1 } as const

/**
 * 比较阈值时的容差（百分点）。依据: 推导——价与昨收都到分，两边真有差时最小也差 0.01 ÷ 昨收 × 100 个百分点，
 * 昨收 3000 元以内这个数 ≥ 3e-4，远大于 1e-6；容差只吸收浮点除法的尾数（11 − 10 = 1、1 ÷ 10 × 100 可能是 10.000000000000002 或 9.999…）。
 */
const EPSILON = 1e-6
/** 跟涨跌停价比的容差（元）：半分钱，同 day-bars-calc.ts 的 limitStates（价到分）。 */
const HALF_TICK = 0.005
/** A 股股票的最小价位（元）。依据: 出处，深交所《交易规则（2026年修订）》3.3.11（A 股 0.01 元），同 rules-cn.ts 的 SH_SZ_RULES。 */
const TICK = 0.01

/** 计入这一天的一只票：大面、大肉、收在跌停或涨停的才在清单里。百分比是 %。 */
export type CnEmotionMember = {
  symbol: string
  name: string
  board: Board
  limitPercent: number
  changePercent: number
  /** （最高 − 收盘）÷ 昨收。 */
  drawdownPercent: number
  /** （收盘 − 最低）÷ 昨收。 */
  reboundPercent: number
  prevStreak: number | null
  bigLoss: boolean
  bigGain: boolean
  limitDownClose: boolean
  limitUpClose: boolean
}

export type CnEmotionDay = {
  /** 最新高度；有涨停票的昨日连板不知道时是 null。 */
  latestHeight: number | null
  bigLoss: number
  bigGain: number
  /** 压力高度；大面或跌停的票里有昨日连板不知道的是 null（不知道就不写 0，免得低估）。 */
  pressureHeight: number | null
  /** 计入的票：大面、大肉、收在跌停、收在涨停的，按代码排。 */
  members: CnEmotionMember[]
}

const VENUE: Record<Board, string> = { main: 'XSHG', chinext: 'XSHE', star: 'XSHG', bse: 'BJSE' }

/**
 * 问过的（板块、标记、日期）→ 涨跌幅：规则表是写死的数据，同样的输入结果不变，记下来。情绪走势一次回算几百天、每天几千只票，
 * 不记的话每只票每天都过一遍规则层（模拟源 400 天约 0.3 秒，#2708 CI 上把一条渲染测试拖过了 5 秒）。
 * 上限：4 块板 × 是否 ST × 日期；依据: 推导——日线存档 260 个交易日、情绪走势最多 400 天，8 × 400 = 3200，取 4096，满了整个清空重记。
 */
const percentCache = new Map<string, number | null>()
const PERCENT_CACHE_MAX = 4096

/** 这块板、带不带 ST，在这一天的涨跌幅限制（%）；规则表里没有是 null。 */
export function cnLimitPercent(board: Board, st: boolean, date: string): number | null {
  const key = `${board}|${st}|${date}`
  const hit = percentCache.get(key)
  if (hit !== undefined || percentCache.has(key)) return hit ?? null
  // 只拿板块与标记问规则表：涨跌幅只跟这几样与日期有关（rules-cn.ts 的 RULE_LAYERS）。正午取当地日期。
  const instrument = { venue: VENUE[board], board, flags: st ? ['st'] : [], kind: 'stock' } as unknown as Instrument
  const percent = rulesFor(instrument, Date.parse(`${date}T04:00:00Z`))?.priceLimitPercent ?? null
  if (percentCache.size >= PERCENT_CACHE_MAX) percentCache.clear()
  percentCache.set(key, percent)
  return percent
}

const valid = (value: number | null): value is number => value !== null && Number.isFinite(value) && value > 0
const round2 = (value: number) => Math.round(value * 100) / 100

export function cnEmotionDay(rows: readonly CnEmotionBar[], options: CnEmotionOptions): CnEmotionDay {
  const lossRatio = options.bigLossRatio ?? CN_EMOTION_DEFAULTS.bigLossRatio
  const gainRatio = options.bigGainRatio ?? CN_EMOTION_DEFAULTS.bigGainRatio
  // 同一天同一块板、同一种标记的涨跌幅一样：问一次记下来（规则表一只一查，5000 只票会慢）。
  const percents = new Map<string, number | null>()
  const percentOf = (board: Board, st: boolean) => {
    const key = `${board}|${st}`
    if (!percents.has(key)) percents.set(key, cnLimitPercent(board, st, options.date))
    return percents.get(key) ?? null
  }
  let bigLoss = 0
  let bigGain = 0
  let latestHeight: number | null = 0
  let pressureHeight: number | null = 0
  const members: CnEmotionMember[] = []
  for (const row of rows) {
    if (row.board === null || row.newListing) continue
    const { prevClose, high, low, close } = row
    if (!valid(prevClose) || !valid(high) || !valid(low) || !valid(close)) continue
    const limitPercent = percentOf(row.board, row.st)
    if (limitPercent === null) continue
    const limits = limitPrices({ priceLimitPercent: limitPercent }, prevClose, TICK)
    if (!limits) continue
    const drawdown = ((high - close) / prevClose) * 100
    const rebound = ((close - low) / prevClose) * 100
    const isLoss = drawdown >= limitPercent * lossRatio - EPSILON
    const isGain = rebound >= limitPercent * gainRatio - EPSILON
    const downClose = close <= limits.down + HALF_TICK
    const upClose = close >= limits.up - HALF_TICK
    if (isLoss) bigLoss++
    if (isGain) bigGain++
    if (upClose)
      latestHeight =
        latestHeight === null || row.prevStreak === null ? null : Math.max(latestHeight, row.prevStreak + 1)
    if (isLoss || downClose)
      pressureHeight =
        pressureHeight === null || row.prevStreak === null ? null : Math.max(pressureHeight, row.prevStreak)
    if (isLoss || isGain || downClose || upClose)
      members.push({
        symbol: row.symbol,
        name: row.name,
        board: row.board,
        limitPercent,
        changePercent: round2(((close - prevClose) / prevClose) * 100),
        drawdownPercent: round2(drawdown),
        reboundPercent: round2(rebound),
        prevStreak: row.prevStreak,
        bigLoss: isLoss,
        bigGain: isGain,
        limitDownClose: downClose,
        limitUpClose: upClose,
      })
  }
  members.sort((a, b) => a.symbol.localeCompare(b.symbol))
  return { latestHeight, bigLoss, bigGain, pressureHeight, members }
}
