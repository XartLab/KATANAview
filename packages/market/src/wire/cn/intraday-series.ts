// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股盘中分钟序列（#2367，跟踪票 #2164）：交易时段里每分钟一行的盘面读数，给「盘中走势」类的图（市场温度、炸板率、涨跌家数趋势、涨跌停家数、
// 昨日涨停 / 连板 / 破板表现分时与量能）。上游只给此刻的数，往日的分钟数补不回来，所以由本机服务在交易时段每分钟存一行（intraday-series.ts），
// 存下的才有；没存到的分钟就没有那一行（不补、不插值），一天的行数少于 242 时来源里写明缺几分钟。名字与列名用英文（决策记录 0034）。
// 每分钟的读数都由现有数据集算出，不另外请求上游：全市场快照 cn.snapshot（涨跌平家数）、市场情绪 cn.sentiment（涨停、跌停、炸板、情绪分）、
// 昨日涨停今日表现 cn.prevLimitUp、昨日的炸板池 cn.broken（往前一个交易日）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'
const STOCKS = 'stocks'

/**
 * 盘中分钟序列：一个交易日里每分钟一行，从早到晚；不写 date 是今天（交易日且过了 09:30），否则是上一个交易日（休市时取最近一个交易日，
 * 每行的 date 写明是哪一天，调用方拿它跟今天比就知道是不是休市）。
 * 一分钟的行有的列取不到时那几列是 null、missing 写原因（行照样在），不写 0。只缺一部分（快照或某个池里有的票没有涨跌幅 / 成交额）时，
 * 家数、均值、合计只算有数的，missing 写缺了几只；真的空池是只数 0、均值与合计 null、missing 不写。
 * - time 是这一行描述的那一分钟（毫秒 epoch，取全市场快照里最新的行情时间落到的那一分钟；09:30、11:30、13:00、15:00 各有一点，同分时 cn.intraday 的约定），
 *   clock 是同一时刻写成「HH:MM」（北京时间）。
 * - rising、unchanged、falling：涨、平、跌的家数，来自全市场快照的涨跌幅，停牌的（没有成交量、涨跌幅是 0 或没有）不计，口径同情绪分（cn-pools-derived.ts）。
 * - limitUp、limitDown、broken：涨停、跌停、炸板家数（涨停池、跌停池、炸板池）；brokenRate = 炸板 ÷（涨停 + 炸板）× 100，同封板率的分母。
 * - emotionScore：市场情绪总分 0–100（cn.sentiment 的总分，规则评分，未经历史校准）；全市场行情还没取到时是 null。
 * - prevLimitUp*：昨日涨停的票今天的表现（cn.prevLimitUp）：只数、平均涨幅、成交额合计；prevStreak*：其中昨天连板（2 板及以上）的；
 *   prevBroken*：昨天炸板池里的票，今天的涨幅与成交额取全市场快照里的同一只。「破板」按炸板池理解，复盘吧的口径没公开，待核对。
 *   平均涨幅是等权平均；成交额是这些票今天到这一分钟的累计成交额之和。
 * 没有新高、新低家数：要拿今天的最高最低价跟往日的日线比，需要全市场日线存档，不在这一版里。
 */
export const CN_INTRADAY_SERIES: DatasetDefinition = {
  id: 'cn.intradaySeries',
  name: 'Intraday market series',
  shape: 'series',
  params: cnTradeDateParams,
  fields: [
    field('time', 'Minute', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('date', 'Trading day', 'text', 'category'),
    field('rising', 'Rising', 'number', 'value', STOCKS),
    field('unchanged', 'Unchanged', 'number', 'value', STOCKS),
    field('falling', 'Falling', 'number', 'value', STOCKS),
    field('limitUp', 'Limit-ups', 'number', 'value', STOCKS),
    field('limitDown', 'Limit-downs', 'number', 'value', STOCKS),
    field('broken', 'Broken limit-ups', 'number', 'value', STOCKS),
    field('brokenRate', 'Broken rate', 'number', 'percent', PERCENT),
    field('emotionScore', 'Sentiment score', 'number', 'value', 'score'),
    field('prevLimitUpCount', 'Yesterday limit-ups', 'number', 'value', STOCKS),
    field('prevLimitUpChange', 'Yesterday limit-ups average change', 'number', 'percent', PERCENT),
    field('prevLimitUpAmount', 'Yesterday limit-ups turnover', 'number', 'value', CNY),
    field('prevStreakCount', 'Yesterday consecutive limit-ups', 'number', 'value', STOCKS),
    field('prevStreakChange', 'Yesterday consecutive limit-ups average change', 'number', 'percent', PERCENT),
    field('prevStreakAmount', 'Yesterday consecutive limit-ups turnover', 'number', 'value', CNY),
    field('prevBrokenCount', 'Yesterday broken limit-ups', 'number', 'value', STOCKS),
    field('prevBrokenChange', 'Yesterday broken limit-ups average change', 'number', 'percent', PERCENT),
    field('prevBrokenAmount', 'Yesterday broken limit-ups turnover', 'number', 'value', CNY),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
