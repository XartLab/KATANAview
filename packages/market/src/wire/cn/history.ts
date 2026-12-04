// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股盘面补齐的标准数据集（#2167，跟踪票 #2164）：区间涨跌 cn.periodRank、RPS cn.rps、百日新高 cn.newHigh、板块成分 cn.boardMembers、
// 情绪走势 cn.sentimentHistory。字段与单位只在这里定义；来源、口径与取不到的原因在各自的连接器里写。名字与列名用英文（决策记录 0034）。
// 前三张由本机服务存的「全市场日线」算（通达信盘后包，每个交易日一份）：存的是不复权的开高低收，但每天带交易所口径的昨收，
// 所以涨幅逐日用 收盘 ÷ 昨收 连乘，除权除息那天不会被算成大跌。没存到的日子就是没有：不够 N 个交易日的票，那一列是 null，不拿别的日子顶、不插值。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 区间涨跌的几个窗口（交易日数）：5、10、20、30、60，照 #2167 规格。参数写成字符串，跟界面下拉的值一致。 */
export const CN_PERIOD_DAYS = ['5', '10', '20', '30', '60'] as const
export type CnPeriodDays = (typeof CN_PERIOD_DAYS)[number]

export const cnPeriodRankParams = z
  .object({ days: z.enum(CN_PERIOD_DAYS), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 区间涨跌：一只股票一行，按区间涨幅从高到低，rank 从 1 起。区间涨幅 = 最近 N 个交易日每天（收盘 ÷ 昨收）的连乘 − 1，百分比；
 * 窗口里缺了日线（存档没有、或这只票那天没有行情）的票不进表，不补不插值。表头的 date 是窗口的最后一天。
 */
export const CN_PERIOD_RANK: DatasetDefinition<typeof cnPeriodRankParams> = {
  id: 'cn.periodRank',
  name: 'Period change ranking',
  shape: 'table',
  params: cnPeriodRankParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Period change', 'number', 'percent', PERCENT),
    /** 窗口里的成交额合计。 */
    field('amount', 'Turnover in window', 'number', 'value', CNY),
    field('startDate', 'Window start', 'text', 'category'),
    field('endDate', 'Window end', 'text', 'category'),
  ],
}

export const cnRpsParams = cnTradeDateParams
/**
 * RPS 相对强度：一只股票一行。rpsN 是这只票 N 日涨幅在全市场里的百分位（0–100，比它涨得少的票占的比例；口径照常见写法，
 * 复盘吧的算法没公开，待核对），N 取 50、120、250 个交易日；prevRpsN 是前一个交易日同样算的，用来看新入池与出池。
 * 存档里不够 N 个交易日的票，那一列是 null（不排名）；最短的窗口都凑不齐（整张表全是 null）时回 not_ready，不回空表。pricePosition 是收盘价在近 150 个交易日最高价里的位置（%），
 * 价格按交易所昨收连乘调到同一口径；st 按今天的简称带 ST。
 */
export const CN_RPS: DatasetDefinition<typeof cnRpsParams> = {
  id: 'cn.rps',
  name: 'Relative strength (RPS)',
  shape: 'table',
  params: cnRpsParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'ST', 'boolean', 'category'),
    field('last', 'Last', 'number', 'value', CNY),
    field('rps50', 'RPS 50', 'number', 'value'),
    field('rps120', 'RPS 120', 'number', 'value'),
    field('rps250', 'RPS 250', 'number', 'value'),
    field('prevRps50', 'Previous RPS 50', 'number', 'value'),
    field('prevRps120', 'Previous RPS 120', 'number', 'value'),
    field('prevRps250', 'Previous RPS 250', 'number', 'value'),
    field('pricePosition', 'Price position (150 days)', 'number', 'percent', PERCENT),
    field('endDate', 'Date', 'text', 'category'),
  ],
}

export const cnNewHighParams = cnTradeDateParams
/**
 * 百日新高：当天收盘价不低于前 99 个交易日的最高收盘价的票（价格按交易所昨收连乘调到同一口径），一只一行，按涨跌幅从高到低。
 * 口径是我们自定的（复盘吧的「百日新高」用收盘还是最高价没写，待核对）；前 99 个交易日里缺了日线的票不判，不进表。
 */
export const CN_NEW_HIGH: DatasetDefinition<typeof cnNewHighParams> = {
  id: 'cn.newHigh',
  name: '100-day new highs',
  shape: 'table',
  params: cnNewHighParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('amount', 'Turnover value', 'number', 'value', CNY),
    field('endDate', 'Date', 'text', 'category'),
  ],
}

/**
 * 板块：新浪的板块代码（new_blhy、gn_rzrq，cn.fundFlow 的 code 列）或新浪的板块名（cn.fundFlow 的 name 列，联动组的板块写的是名字）。
 * 空串是还没选板块，回空表（不是错）。名字不是新浪的板块、或在行业与概念里各有一个同名的板块时回 invalid_request（写明原因，同名的请给代码）。
 */
export const cnBoardMembersParams = z.object({ board: z.string().max(60) }).strict()

/**
 * 板块成分：新浪板块（行业与概念，代码同 cn.fundFlow 的 code）里的票，一只一行，按涨跌幅从高到低。行情也是新浪的，同一家，不跟东方财富的板块混。
 * limitUp 是这只票今天在不在东方财富涨停池里；涨停池取不到时是 null（不写 false）。
 */
export const CN_BOARD_MEMBERS: DatasetDefinition<typeof cnBoardMembersParams> = {
  id: 'cn.boardMembers',
  name: 'Sector members',
  shape: 'table',
  params: cnBoardMembersParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('amount', 'Turnover value', 'number', 'value', CNY),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    field('marketCap', 'Market cap', 'number', 'value', CNY),
    field('floatMarketCap', 'Float market cap', 'number', 'value', CNY),
    field('limitUp', 'Limit-up today', 'boolean', 'category'),
  ],
}

/** days 收字符串也收数（界面下拉写进参数的是字符串）。 */
/** date 是最后一天（不写是最近一个已收盘的交易日）：复盘往日时，「前一个交易日」要从那天往回数，不是从今天。 */
export const cnSentimentHistoryParams = z
  .object({ days: z.coerce.number().int().min(1).max(400).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 情绪走势：一个交易日一行，从早到晚，最近 days 个交易日（不写是 30）。涨停、跌停、炸板、封板率、连板高度、晋级率来自本机存的涨停四池
 * （上游只留约 30 天）；没有四池存档的日子由全市场日线按涨跌停规则推算（收盘 ≥ 涨停价是涨停、最高摸到而没封住是炸板），能回到日线存档的头，missing 里写明是推算的；上涨、下跌家数与成交额来自本机每天存的涨跌分布，只有存过的日子有；newHigh100 来自全市场日线存档。
 * 哪一天缺哪一块，那几列是 null，missing 里写缺什么、为什么，行照样在（横轴不少一天，也不拿别的日子顶）。
 */
export const CN_SENTIMENT_HISTORY: DatasetDefinition<typeof cnSentimentHistoryParams> = {
  id: 'cn.sentimentHistory',
  name: 'Sentiment history',
  shape: 'series',
  params: cnSentimentHistoryParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('broken', 'Broken limit-ups', 'number', 'value'),
    field('sealRate', 'Seal rate', 'number', 'percent', PERCENT),
    field('maxStreak', 'Highest tier', 'number', 'value'),
    field('tier2Plus', 'Two or more boards', 'number', 'value'),
    field('promote1to2', '1 to 2', 'number', 'percent', PERCENT),
    field('promote2to3', '2 to 3', 'number', 'percent', PERCENT),
    field('promote3plus', '3 and up', 'number', 'percent', PERCENT),
    field('prevLimitUpChange', 'Previous limit-ups change', 'number', 'percent', PERCENT),
    field('prevLimitUpRedRate', 'Previous limit-ups up share', 'number', 'percent', PERCENT),
    field('rising', 'Rising', 'number', 'value'),
    field('unchanged', 'Unchanged', 'number', 'value'),
    field('falling', 'Falling', 'number', 'value'),
    /** 上涨 ÷（上涨 + 平 + 下跌），百分比。 */
    field('risingShare', 'Rising share', 'number', 'percent', PERCENT),
    field('amount', 'Turnover value', 'number', 'value', CNY),
    field('newHigh100', '100-day new highs', 'number', 'value'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}

export const cnRegimeHistoryParams = z
  .object({ days: z.coerce.number().int().min(1).max(400).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 市场环境走势（照 tick-stock-panel 的市场环境页，算法在市场包 cn-regime.ts）：一个交易日一行，从早到晚，最近 days 个交易日（不写是 120）。
 * - score、state 与 profit、speculation、resilience、trend：5 档综合分与 4 个子分，0 到 100；
 * - phase：6 阶段情绪周期（ice、ignite、rally、climax、ebb、repair），phaseDays 是到这一天为止已经连续几天；阶段要整段序列平滑，
 *   所以由数据源从它能算的最早一天起算，再截最后 days 天；
 * - 梯队：首板、2 / 3 / 5 板及以上家数、晋级率（昨日连板池不足 10 家是 null）、梯队完整度；
 * - 读数：上涨占比、平均与中位涨幅、大涨（≥3%）与大跌（≤−3%）占比、站上 20 日线比例、上证指数涨幅。
 * 哪一天缺哪一块（没存日线、取不到指数），那几列是 null、missing 写原因；综合分照原实现用默认值补（见 cn-regime.ts），missing 里写明。
 */
export const CN_REGIME_HISTORY: DatasetDefinition<typeof cnRegimeHistoryParams> = {
  id: 'cn.regimeHistory',
  name: 'Market regime history',
  shape: 'series',
  params: cnRegimeHistoryParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('score', 'Regime score', 'number', 'value'),
    field('state', 'Regime', 'text', 'category'),
    field('profit', 'Profit', 'number', 'value'),
    field('speculation', 'Speculation', 'number', 'value'),
    field('resilience', 'Resilience', 'number', 'value'),
    field('trend', 'Trend', 'number', 'value'),
    field('phase', 'Phase', 'text', 'category'),
    field('phaseDays', 'Days in phase', 'number', 'value'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('broken', 'Broken limit-ups', 'number', 'value'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('sealRate', 'Seal rate', 'number', 'percent', PERCENT),
    field('maxStreak', 'Highest tier', 'number', 'value'),
    field('firstBoard', 'First boards', 'number', 'value'),
    field('ge2', 'Two or more boards', 'number', 'value'),
    field('ge3', 'Three or more boards', 'number', 'value'),
    field('ge5', 'Five or more boards', 'number', 'value'),
    field('promoRate', 'Promotion rate', 'number', 'percent', PERCENT),
    field('completeness', 'Ladder completeness', 'number', 'percent', PERCENT),
    field('upShare', 'Rising share', 'number', 'percent', PERCENT),
    field('avgChange', 'Average change', 'number', 'percent', PERCENT),
    field('medianChange', 'Median change', 'number', 'percent', PERCENT),
    field('strongUpShare', 'Up 3% or more share', 'number', 'percent', PERCENT),
    field('strongDownShare', 'Down 3% or more share', 'number', 'percent', PERCENT),
    field('aboveMa20', 'Above 20-day average share', 'number', 'percent', PERCENT),
    field('indexChange', 'SSE Composite change', 'number', 'percent', PERCENT),
    field('missing', 'Missing', 'text', 'category'),
  ],
}

export const CN_HISTORY_DATASETS: readonly DatasetDefinition[] = [
  CN_PERIOD_RANK,
  CN_RPS,
  CN_NEW_HIGH,
  CN_BOARD_MEMBERS,
  CN_SENTIMENT_HISTORY,
  CN_REGIME_HISTORY,
]
