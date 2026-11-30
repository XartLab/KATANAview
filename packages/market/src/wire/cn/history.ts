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

/** 信号对账的几类信号（#2461）：只用日线能判的。键写进 signal 列，界面按键换成当前语言的名字。 */
export const CN_SIGNALS = ['firstBoard', 'streak', 'broken', 'limitDown', 'newHigh'] as const
export type CnSignal = (typeof CN_SIGNALS)[number]

export const cnSignalAuditParams = cnTradeDateParams
/**
 * 信号对账：一类信号一行，看这类信号在本机日线存档（最近 260 个交易日）里触发以后实际怎么走。功能照 Borearis 短线信号页的「各类别成绩」
 * （https://borearis.com/market/short/ ，2026-11-29 读），它只对自己发的信号对账，这里对全市场的规则信号对账。口径是我们自定的：
 * - 信号：首板（收盘封涨停、前一个交易日没封）、连板（连续两天及以上收盘封涨停）、炸板（最高触及涨停价、收盘没封住）、跌停（收盘在跌停价）、
 *   百日新高（同 cn.newHigh）。涨跌停价按板块与风险警示算（market rules 的 limitPrices），风险警示按今天的简称认，同 cn.rps。
 * - 买入价是信号次一交易日的开盘价；那天开盘 = 最高 = 最低 = 涨停价（一字板）的记进 unfilled，不进样本。
 * - A 股 T+1：winRate、avgReturn1 按买入后第一个能卖的交易日收盘算，avgReturn5 是买入后第 5 个交易日收盘；价格按交易所昨收连乘，除权不失真。
 * - 窗口里缺一天日线的那一则不进样本，不插值。收益不扣佣金与印花税（口径在 #1971 待核对）。
 * - enough：样本数到没到 30（30 取自参考页「至少 30 则才列入排行」）；不到的界面标「样本不足」。
 * count 是表头那一天触发的只数。一则样本都没有的信号，比例与收益是 null。
 */
export const CN_SIGNAL_AUDIT: DatasetDefinition<typeof cnSignalAuditParams> = {
  id: 'cn.signalAudit',
  name: 'Signal track record',
  shape: 'table',
  params: cnSignalAuditParams,
  fields: [
    field('signal', 'Signal', 'text', 'key'),
    field('count', 'Triggered today', 'number', 'value'),
    field('samples', 'Samples', 'number', 'value'),
    field('enough', 'Enough samples', 'boolean', 'category'),
    field('winRate', 'Win rate', 'number', 'percent', PERCENT),
    field('avgReturn1', 'Average return, 1 day', 'number', 'percent', PERCENT),
    field('avgReturn5', 'Average return, 5 days', 'number', 'percent', PERCENT),
    field('samples5', 'Samples, 5 days', 'number', 'value'),
    /** 赚钱那些则的平均收益 ÷ 亏钱那些则的平均亏损（绝对值）；没有赚的或没有亏的是 null。 */
    field('payoff', 'Payoff ratio', 'number', 'value'),
    field('unfilled', 'Could not buy', 'number', 'value'),
    field('endDate', 'Date', 'text', 'category'),
  ],
}

export const cnSignalLogParams = cnTradeDateParams
/**
 * 昨日信号今日结果：前一个交易日触发的信号，一则一行（一只票同一天中了两类信号是两行）。entry 是今天的开盘价；changePercent 是今天收盘相对买入价的浮盈
 * （T+1，今天卖不了，所以是浮盈）。status：filled 买入；unfilled 一字涨停买不进（entry 与 changePercent 是 null）；noQuote 今天没有行情（停牌等）。
 * 信号的口径同 cn.signalAudit。
 */
export const CN_SIGNAL_LOG: DatasetDefinition<typeof cnSignalLogParams> = {
  id: 'cn.signalLog',
  name: 'Yesterday signals, today results',
  shape: 'table',
  params: cnSignalLogParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('signal', 'Signal', 'text', 'category'),
    field('status', 'Status', 'text', 'category'),
    field('entry', 'Entry', 'number', 'value', CNY),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Unrealised return', 'number', 'percent', PERCENT),
    field('signalDate', 'Signal date', 'text', 'category'),
    field('endDate', 'Date', 'text', 'category'),
  ],
}

const signalParam = z.enum(CN_SIGNALS)

/** days 的写法与上限同 cn.sentimentHistory（界面下拉写进参数的是字符串；不写是 30）。 */
export const cnSignalHistoryParams = z
  .object({ signal: signalParam, days: z.coerce.number().int().min(1).max(400).optional() })
  .strict()
/**
 * 一类信号逐日的账（#2461）：最近 days 个存了档的交易日，一天一行、从早到晚，看这类信号是哪几天好用、哪几天不好用。
 * count 是那天触发的只数；settled 是其中持有 1 日已经有数的则数，unfilled 是一字买不进的；winRate、avgReturn1、avgReturn5 是那天那一批之后的表现，口径同 cn.signalAudit。
 * 那天没有触发的行照样在（count 是 0，比例与收益是 null）；没存档的日子没有行。最近几天的那一批还没到能卖的那天，比例与收益是 null，不写 0。
 */
export const CN_SIGNAL_HISTORY: DatasetDefinition<typeof cnSignalHistoryParams> = {
  id: 'cn.signalHistory',
  name: 'Signal results by day',
  shape: 'series',
  params: cnSignalHistoryParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('signal', 'Signal', 'text', 'category'),
    field('count', 'Triggered', 'number', 'value'),
    field('settled', 'Settled', 'number', 'value'),
    field('unfilled', 'Could not buy', 'number', 'value'),
    field('winRate', 'Win rate', 'number', 'percent', PERCENT),
    field('avgReturn1', 'Average return, 1 day', 'number', 'percent', PERCENT),
    field('avgReturn5', 'Average return, 5 days', 'number', 'percent', PERCENT),
  ],
}

export const cnSignalBoardsParams = z.object({ signal: signalParam, date: cnTradeDateParams.shape.date }).strict()
/**
 * 一类信号按交易所分板拆开的账（#2461）：主板、创业板、科创板、北交所各一行，没有样本的板不出行；各列口径同 cn.signalAudit，triggered 是触发的总则数。
 * 各板涨跌幅不同（10%、20%、30%），同一类信号在不同板上不是一回事，所以拆开看。
 */
export const CN_SIGNAL_BOARDS: DatasetDefinition<typeof cnSignalBoardsParams> = {
  id: 'cn.signalBoards',
  name: 'Signal track record by board',
  shape: 'table',
  params: cnSignalBoardsParams,
  fields: [
    field('board', 'Board', 'text', 'key'),
    field('signal', 'Signal', 'text', 'category'),
    field('triggered', 'Triggered', 'number', 'value'),
    field('samples', 'Samples', 'number', 'value'),
    field('enough', 'Enough samples', 'boolean', 'category'),
    field('winRate', 'Win rate', 'number', 'percent', PERCENT),
    field('avgReturn1', 'Average return, 1 day', 'number', 'percent', PERCENT),
    field('avgReturn5', 'Average return, 5 days', 'number', 'percent', PERCENT),
    field('samples5', 'Samples, 5 days', 'number', 'value'),
    field('payoff', 'Payoff ratio', 'number', 'value'),
    field('unfilled', 'Could not buy', 'number', 'value'),
    field('endDate', 'Date', 'text', 'category'),
  ],
}

export const cnSignalSamplesParams = z.object({ signal: signalParam, date: cnTradeDateParams.shape.date }).strict()
/**
 * 一类信号在某一天触发的每一则（#2461）：date 是信号日（不写是存档里最后一天），一只票一行，带之后的结果。entry 是次一交易日开盘价；
 * dayReturn 是买入日收盘相对买入价，return1、return5 是持有到第 1、第 5 个交易日收盘，口径同 cn.signalAudit；还没到那一天的是 null。
 * status：filled 买入；unfilled 一字买不进；noQuote 买入日没有行情；pending 买入日还没到（信号在存档的最后一天）。
 */
export const CN_SIGNAL_SAMPLES: DatasetDefinition<typeof cnSignalSamplesParams> = {
  id: 'cn.signalSamples',
  name: 'Signals on a day and what followed',
  shape: 'table',
  params: cnSignalSamplesParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('signal', 'Signal', 'text', 'category'),
    field('status', 'Status', 'text', 'category'),
    field('entry', 'Entry', 'number', 'value', CNY),
    field('dayReturn', 'Entry-day return', 'number', 'percent', PERCENT),
    field('return1', 'Return, 1 day', 'number', 'percent', PERCENT),
    field('return5', 'Return, 5 days', 'number', 'percent', PERCENT),
    field('signalDate', 'Signal date', 'text', 'category'),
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
export const cnSentimentHistoryParams = z.object({ days: z.coerce.number().int().min(1).max(400).optional() }).strict()

/**
 * 情绪走势：一个交易日一行，从早到晚，最近 days 个交易日（不写是 30）。涨停、跌停、炸板、封板率、连板高度、晋级率来自本机存的涨停四池
 * （上游只留约 30 天，更早的没有）；上涨、下跌家数与成交额来自本机每天存的涨跌分布，只有存过的日子有；newHigh100 来自全市场日线存档。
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

export const CN_HISTORY_DATASETS: readonly DatasetDefinition[] = [
  CN_PERIOD_RANK,
  CN_RPS,
  CN_NEW_HIGH,
  CN_SIGNAL_AUDIT,
  CN_SIGNAL_LOG,
  CN_SIGNAL_HISTORY,
  CN_SIGNAL_BOARDS,
  CN_SIGNAL_SAMPLES,
  CN_BOARD_MEMBERS,
  CN_SENTIMENT_HISTORY,
]
