// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 大盘指标与趋势强度（#2654，TSP 对齐表 D04、D05、D07）：两张标准数据集，字段与单位只在这里定义；口径都在市场包 cn-market-stats.ts，
// 本机服务的 market-trend.ts 只把快照、快照存档、日线存档摆成「每只票一天」。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const PERCENT = '%'

/** 两张表共有的读数列（cn-market-stats.ts 的 MarketStats）。 */
const STATS_FIELDS: readonly DatasetField[] = [
  field('total', 'Traded stocks', 'number', 'value'),
  field('rising', 'Rising', 'number', 'value'),
  field('unchanged', 'Unchanged', 'number', 'value'),
  field('falling', 'Falling', 'number', 'value'),
  /** 涨跌幅 ≥ +3% / ≤ −3% 的只数（TSP 的强势 / 弱势）。 */
  field('strongUp', 'Strong (≥ +3%)', 'number', 'value'),
  field('strongDown', 'Weak (≤ −3%)', 'number', 'value'),
  /** 涨跌幅 > +5% / < −5% 的只数（复盘吧的「涨 >5%」「跌 >5%」）。 */
  field('up5', 'Up > 5%', 'number', 'value'),
  field('down5', 'Down > 5%', 'number', 'value'),
  field('avgChange', 'Average change', 'number', 'percent', PERCENT),
  field('medianChange', 'Median change', 'number', 'percent', PERCENT),
  field('avgTurnover', 'Average turnover rate', 'number', 'percent', PERCENT),
  /** 换手率 ≥ 5% 的只数。 */
  field('highTurnover', 'High turnover (≥ 5%)', 'number', 'value'),
  field('avgVolumeRatio', 'Average volume ratio', 'number', 'value'),
  field('medianVolumeRatio', 'Median volume ratio', 'number', 'value'),
  /** 量比 ≥ 1.5 的只数 ÷ 有成交的只数。 */
  field('highVolumeShare', 'Volume surge share (ratio ≥ 1.5)', 'number', 'percent', PERCENT),
]

/**
 * 大盘指标：某个交易日的一行读数。basis 写这行由什么算的：snapshot 是全市场快照（当天的行情，或本机存下的那天收盘后的快照），
 * dayBars 是本机全市场日线存档（那天没有快照存档时；日线里没有流通股本，换手两列是 null，量比是 当日量 ÷ 前 5 日均量）。
 * 两样都没有的日子没有这一行（报「没有存档」），不拿别的日子顶。missing 写缺了什么、为什么。
 */
export const CN_MARKET_STATS: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.marketStats',
  name: 'Market indicators',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('basis', 'Computed from', 'text', 'category'),
    ...STATS_FIELDS,
    field('missing', 'Missing', 'text', 'category'),
  ],
}

/** days 收字符串也收数（界面下拉写进参数的是字符串）；date 是最后一天（不写是存档里最近的一天）。 */
export const cnMarketTrendParams = z
  .object({ days: z.coerce.number().int().min(1).max(260).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 趋势强度：一个交易日一行，从早到晚，最近 days 个交易日（不写是 60），全由本机全市场日线存档算。
 * 站上 MA5 / MA20 / MA60 的占比 = 收盘 ≥ N 日均线的只数 ÷ 当天有成交的只数；60 日新高 / 新低 = 收盘 ≥ / ≤ 近 60 个交易日（含当天）收盘的最高 / 最低，
 * 价格按交易所昨收换成同一口径（除权日不当成大跌）；高低比 = 新高 ÷（新高 + 新低）。窗口里缺日的票不判；一只都判不了的列是 null（不写 0）。
 * 换手两列只有那天存过全市场快照才有。那天没有日线存档：各列 null，missing 写原因，行照样在（横轴不少一天）。
 */
export const CN_MARKET_TREND: DatasetDefinition<typeof cnMarketTrendParams> = {
  id: 'cn.marketTrend',
  name: 'Trend strength',
  shape: 'series',
  params: cnMarketTrendParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('aboveMa5', 'Above MA5', 'number', 'percent', PERCENT),
    field('aboveMa20', 'Above MA20', 'number', 'percent', PERCENT),
    field('aboveMa60', 'Above MA60', 'number', 'percent', PERCENT),
    field('newHigh60', '60-day new highs', 'number', 'value'),
    field('newLow60', '60-day new lows', 'number', 'value'),
    field('highLowRatio', 'High-low ratio', 'number', 'percent', PERCENT),
    ...STATS_FIELDS,
    field('missing', 'Missing', 'text', 'category'),
  ],
}

export const CN_MARKET_STATS_DATASETS: readonly DatasetDefinition[] = [CN_MARKET_STATS, CN_MARKET_TREND]
