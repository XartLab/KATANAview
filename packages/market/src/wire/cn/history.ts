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

/**
 * RPS 的三套阈值：50 / 120 / 250 三条线各一个（出处：复盘吧 /t/rps 的选项「精选 90/93/95、现代 90/90/90、经典 87/87/87」，2026-11-20 读；
 * 三个数按 50 / 120 / 250 的顺序对应是我们的读法，复盘吧没写，待核对）。一条线「红」= 这条线的 RPS ≥ 它的阈值。
 */
export const CN_RPS_PRESETS = {
  refined: [90, 93, 95],
  modern: [90, 90, 90],
  classic: [87, 87, 87],
} as const satisfies Record<string, readonly [number, number, number]>
export type CnRpsPreset = keyof typeof CN_RPS_PRESETS
/**
 * 池回溯看多少个交易日（含当天）。依据：复盘吧 Z96「池回溯 30 个交易日」（docs/parity/fupanba.md，2026-11-20 读）。
 * redHistory 多给一天（共 31 天），最早那一天的新入池 / 出池才有前一天可比。
 */
export const CN_RPS_POOL_DAYS = 30
/** 上市满多少个自然日才算「上市满一年」。依据：复盘吧 Z96 的筛选「上市满 365 日」（同上）。 */
export const CN_RPS_LISTED_DAYS = 365

export const cnRpsParams = z
  .object({
    date: cnTradeDateParams.shape.date,
    preset: z.enum(Object.keys(CN_RPS_PRESETS) as [CnRpsPreset, ...CnRpsPreset[]]).optional(),
  })
  .strict()
/**
 * RPS 相对强度：一只股票一行。rpsN 是这只票 N 日涨幅在全市场里的百分位（0–100，比它涨得少的票占的比例；口径照常见写法，
 * 复盘吧的算法没公开，待核对），N 取 50、120、250 个交易日；prevRpsN 是前一个交易日同样算的，用来看新入池与出池。
 * 存档里不够 N 个交易日的票，那一列是 null（不排名）；最短的窗口都凑不齐（整张表全是 null）时回 not_ready，不回空表。pricePosition 是收盘价在近 150 个交易日最高价里的位置（%），
 * 价格按交易所昨收连乘调到同一口径；st 按今天的简称带 ST。
 * redHistory 是池回溯（#2674）：最近 CN_RPS_POOL_DAYS + 1 个交易日（从早到晚，最后一个是 date 那天）每天一个字，按参数 preset（不写是 refined）的阈值，
 * 写那天有几条线红（0–3，没有数的线不算红）；那天判不了写「-」：那天没存档、这只票那天没有行情、或三条线都没有数。不拿别的日子顶、不插值。
 * listed365 是上市满不满 CN_RPS_LISTED_DAYS 个自然日：yes、no，或 unknown（确认不了）；firstDate 是这只票在日线存档里头一次有行情的那天。
 * 上市日只能从存档认：头一次出现在存档头一天之后的，那天当上市日（长期停牌后复牌的票也会这样认，认早不认晚的偏差写在界面上）；
 * 存档头一天就在的，只知道上市不晚于那天，那天离 date 不满 365 天时是 unknown。
 * date 那天没行情（停牌等）、但池回溯里往日有数的票也在表里：last、rpsN、pricePosition 是 null，redHistory 最后一个字是「-」
 * （情绪统计要数它往日的家数，不然有幸存者偏差）；今天的个股列表应当按「今天判不了」把它排除。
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
    field('redHistory', 'Red lines per day (pool lookback)', 'text', 'category'),
    field('listed365', 'Listed 365 days', 'text', 'category'),
    field('firstDate', 'First day in archive', 'text', 'category'),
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

/**
 * 近一年牛股的窗口（交易日数）。依据：复盘吧 Z63「历史上 10、20、60 日最大涨幅」的三档（docs/parity/fupanba.md 第 91 行，#2724 口径 1）。
 * 参数写成字符串，跟界面分段的值一致。
 */
export const CN_BULL_WINDOWS = ['10', '20', '60'] as const
export type CnBullWindow = (typeof CN_BULL_WINDOWS)[number]
/** 每档给前多少只：界面条数，不是判定阈值（#2724 口径 6）。 */
export const CN_BULL_TOP = 50

export const cnBullHistoryParams = z
  .object({
    window: z.enum(CN_BULL_WINDOWS),
    date: cnTradeDateParams.shape.date,
    /** 北交所：默认 exclude（排除），include 才算进来（#2724 口径 5）。 */
    bse: z.enum(['exclude', 'include']).optional(),
  })
  .strict()

/**
 * 近一年牛股（#2724，复盘吧 Z63 / Z102）：全市场日线存档里每只票取涨幅最大的一个 N 日窗口，按涨幅从高到低前 CN_BULL_TOP 只，rank 从 1 起。
 * - 区间涨幅 = 窗口里每天（收盘 ÷ 交易所昨收）的连乘 − 1（同 cn.periodRank，除权日不算大跌，不含现金分红）；窗口里缺一天日线（存档没有、这只票那天没行情）不算这个窗口。
 *   ST 按那一天的简称认（PIT），含 ST 日子的窗口不算；新股上市头几个交易日（规则表 noLimitListingDays）不设涨跌幅，含这几天的窗口不算；北交所默认排除。
 *   涨幅相同（到 0.0001%）的，起点早的在前，再按代码。
 * - path 是窗口里逐日的累计涨幅（%，逗号分隔，N 个数，第 1 个是第一天收盘相对启动价）；limitDays 是逐日一个字（1 涨停、0 不是），涨停按规则表（板块、那天的简称、上市初期）与取整算。
 * - 见顶日 peakDate 是从窗口第一天到 date 这段里（按昨收连乘调到同一口径）收盘最高的那天，peakPercent 是那天相对启动价的累计涨幅；
 *   drawdownPercent 是最近一个有行情的交易日的收盘相对见顶的回撤（≤ 0）。这段里有一天整天没存档就接不上：三项是 null，gapDate 写哪一天。
 * - reason 是窗口里各涨停日的涨停原因（本机存的同花顺涨停原因）出现最多的那条，一样多取先出现的；reasonState：found 找到、none 窗口里没有涨停、
 *   early 涨停日都早于涨停原因存档、missing 存档里那几天没有这只票。不编。
 * - reasonFrom：涨停原因存档从哪天起（不晚于 date；那天以前一天都没有是 null）。
 * - archiveFrom / archiveDays：存档到 date 为止的第一天与天数；archiveWanted 是存档要攒的天数（回补完的样子），差多少界面照写。
 * 回放（date 早于存档最新一天）只用 ≤ date 的日线，见顶与回撤也截在 date。
 */
export const CN_BULL_HISTORY: DatasetDefinition<typeof cnBullHistoryParams> = {
  id: 'cn.bullHistory',
  name: 'Biggest gainers of the past year',
  shape: 'table',
  params: cnBullHistoryParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('changePercent', 'Window change', 'number', 'percent', PERCENT),
    field('startDate', 'Window start', 'text', 'category'),
    field('endDate', 'Window end', 'text', 'category'),
    field('launchPrice', 'Launch price (previous close of the first day)', 'number', 'value', CNY),
    field('limitUpDays', 'Limit-up days in window', 'number', 'value'),
    field('maxStreak', 'Longest limit-up streak in window', 'number', 'value'),
    field('path', 'Cumulative change per day (%)', 'text', 'category'),
    field('limitDays', 'Limit-up per day', 'text', 'category'),
    field('peakDate', 'Peak date', 'text', 'category'),
    field('peakPercent', 'Change at peak', 'number', 'percent', PERCENT),
    field('drawdownPercent', 'Drawdown from peak', 'number', 'percent', PERCENT),
    field('lastClose', 'Latest close', 'number', 'value', CNY),
    field('lastDate', 'Latest close date', 'text', 'category'),
    field('gapDate', 'Archive gap after start', 'text', 'category'),
    field('reason', 'Limit-up reason', 'text', 'category'),
    field('reasonState', 'Reason state', 'text', 'category'),
    field('reasonFrom', 'Limit-up reason archive starts', 'text', 'category'),
    field('archiveFrom', 'Archive starts', 'text', 'category'),
    field('archiveDays', 'Archived trading days', 'number', 'value'),
    field('archiveWanted', 'Trading days the archive keeps', 'number', 'value'),
  ],
}

export const CN_HISTORY_DATASETS: readonly DatasetDefinition[] = [
  CN_PERIOD_RANK,
  CN_RPS,
  CN_NEW_HIGH,
  CN_BOARD_MEMBERS,
  CN_SENTIMENT_HISTORY,
  CN_BULL_HISTORY,
]
