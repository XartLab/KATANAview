// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股短线情绪与市场情绪的逐日序列（#2423）。口径出处：通达信金融终端在线说明书 7-3「短线情绪」（2026-11-27 读），说明书没写、我们补的在市场包 cn-mood.ts 里逐条写明。
// 字段与单位只在这里定义。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** days 收字符串也收数；不写是 30。 */
export const cnShortTermParams = z
  .object({
    days: z.coerce.number().int().min(1).max(400).optional(),
    /** 窗口截至的交易日；不写是最近一个已收盘的交易日（晚于它的当它），写了不是交易日的取它之前最近的交易日。 */
    date: cnTradeDateParams.shape.date,
  })
  .strict()

/**
 * 短线情绪与市场情绪：一个交易日一行，从早到晚。
 * - 短线情绪：昨天大涨（涨幅不低于 BIG_RISE）的股票今天的平均涨跌幅（%）：bigRiseAvg 全部、…Main 主板、…Chinext 创业板、…Star 科创板；bigRiseCount 是样本只数；
 *   mood 是全部的那个数落在哪一档：active 活跃（大于 1%）、swing 震荡、low 低迷（−4% 到 −2%）、crash 大跌（小于 −4%）。
 * - 市场情绪：bigMeat 大肉只数、bigFace 大面只数（主板 9%、创业板与科创板 15%，北交所不算）；pressureHeight 是截至这一天往回看一个月，最近一次最高板断板时的板位，
 *   pressureDate 是那次断板的日子。
 * 这几列要全市场日线存档（通达信盘后包）里那天与前一天都有，涨停四池存档决定压力高度；缺哪一块那几列是 null，missing 里写原因，行照样在。
 */
export const CN_SHORT_TERM: DatasetDefinition<typeof cnShortTermParams> = {
  id: 'cn.shortTerm',
  name: 'Short-term mood',
  shape: 'series',
  params: cnShortTermParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('bigRiseCount', 'Big risers yesterday', 'number', 'value'),
    field('bigRiseAvg', 'Big risers change', 'number', 'percent', '%'),
    field('bigRiseAvgMain', 'Big risers change (main board)', 'number', 'percent', '%'),
    field('bigRiseAvgChinext', 'Big risers change (ChiNext)', 'number', 'percent', '%'),
    field('bigRiseAvgStar', 'Big risers change (STAR)', 'number', 'percent', '%'),
    field('mood', 'Mood', 'text', 'category'),
    field('bigMeat', 'Big gains', 'number', 'value'),
    field('bigFace', 'Big losses', 'number', 'value'),
    field('pressureHeight', 'Pressure height', 'number', 'value'),
    field('pressureDate', 'Pressure date', 'text', 'category'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
