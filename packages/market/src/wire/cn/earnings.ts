// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股赚钱效应与强弱对比的逐日序列（#2423）。口径出处：通达信金融终端在线说明书 6-15「盘面分析」（2026-11-27 读），说明书没写、我们补的在市场包 cn-earnings.ts 里逐条写明。
// 字段与单位只在这里定义。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** days 收字符串也收数（界面下拉写进参数的是字符串）；不写是 30。 */
export const cnEarningsParams = z
  .object({
    days: z.coerce.number().int().min(1).max(400).optional(),
    /** 窗口截至的交易日；不写是最近一个已收盘的交易日（晚于它的当它），写了不是交易日的取它之前最近的交易日。 */
    date: cnTradeDateParams.shape.date,
  })
  .strict()

const bands = (prefix: string, label: string, unit: string | undefined, role: DatasetField['role']) =>
  [1, 2, 3, 4, 5, 6].map((index) => field(`${prefix}${index}`, `${label} ${index}`, 'number', role, unit))

/**
 * 赚钱效应：一个交易日一行，从早到晚，最近 days 个已收盘的交易日。
 * - 涨停对比：limitUp、limitDown、broken、limitUpGrowth（涨停数比上一个存了档的交易日的增幅，%）、sealRate（涨停 ÷（涨停 + 炸板），%）。
 *   说明书写「涨停剔除还没开板的新股」：我们没有上市日期的来源，剔不掉，limitUp 里含新股。
 * - 昨日涨停股：prevLimitUpCount 只数、prevLimitUpChange 今天的平均涨跌幅（%）、prevBand1…6 今天落在六个涨跌幅档里的只数（档界见 cn-earnings.ts 的 PREV_EDGES）。
 * - 市值分档涨幅：capBand1…6 是总市值六档（档界见 CAP_EDGES，亿元）各档今天的平均涨跌幅（%），要那天存下的全市场快照。
 * - 强弱分析：upShare 全市场上涨家数占比（%）、indexChange 上证指数涨跌幅（%）、techScore 与 moneyScore 各 1 到 10 分、strengthScore 两个分的平均（大于 5 走强）。
 * 哪一天缺哪一块（涨停四池、涨跌分布、快照、分时只有装机以后存下的），那几列是 null，missing 里写缺什么；行照样在，不补、不插值。
 */
export const CN_EARNINGS: DatasetDefinition<typeof cnEarningsParams> = {
  id: 'cn.earnings',
  name: 'Earning effect',
  shape: 'series',
  params: cnEarningsParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('limitUpGrowth', 'Limit-up growth', 'number', 'percent', '%'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('broken', 'Broken limit-ups', 'number', 'value'),
    field('sealRate', 'Seal rate', 'number', 'percent', '%'),
    field('prevLimitUpCount', 'Previous limit-ups', 'number', 'value'),
    field('prevLimitUpChange', 'Previous limit-ups change', 'number', 'percent', '%'),
    ...bands('prevBand', 'Previous limit-ups band', undefined, 'value'),
    ...bands('capBand', 'Market cap band change', '%', 'percent'),
    field('upShare', 'Rising share', 'number', 'percent', '%'),
    field('indexChange', 'Index change', 'number', 'percent', '%'),
    field('techScore', 'Technical score', 'number', 'value'),
    field('moneyScore', 'Capital score', 'number', 'value'),
    field('strengthScore', 'Strength score', 'number', 'value'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
