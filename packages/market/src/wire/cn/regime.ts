// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股市场环境的逐日序列（#2423，TSP 对齐表 E01、E02、E04、E06、E08、D04）：情绪总分与六维、梯队五项指标与历史分位、六阶段、强弱势家数。
// 字段与单位只在这里定义；算法在市场包 cn-regime.ts 与 cn-pools-derived.ts，口径与出处写在那里。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** days 收字符串也收数（界面下拉写进参数的是字符串）；不写是 30。 */
export const cnRegimeParams = z
  .object({
    days: z.coerce.number().int().min(1).max(400).optional(),
    /** 窗口截至的交易日；不写是最近一个已收盘的交易日（晚于它的当它），写了不是交易日的取它之前最近的交易日。 */
    date: cnTradeDateParams.shape.date,
  })
  .strict()

/**
 * 市场环境：一个交易日一行，从早到晚，最近 days 个交易日。
 * - 情绪总分 emotionScore、档位 emotionLabel 与六个维度的分（indexScore … mainlineScore）：往日的全市场行情与板块行情上游没有，只能当天收盘后存下来；
 *   存档开始以前的日子这几列是空，不补（missing 里写）。strongUp、strongDown 同理。
 * - 梯队五项指标（height 市场高度、firstBoard 首板宽度、ge2 / ge3 / ge5 二板以上宽度、promoRate 晋级率、completeness 梯队完整度）由涨停四池存档算，
 *   各带历史分位（xxxPercentile，0 到 100：这一天的值在这张表里有数的日子中不高于它的占比，口径我们自定）。晋级率池不足 10 家、梯队完整度高度不到 3 板是空。
 * - phase 六阶段（ice 冰点、ignite 启动、rally 主升、climax 高潮、ebb 退潮、repair 修复），照 TSP 的规则（cn-regime.ts）在这张表的日子上算；
 *   缺涨停四池存档的日子是空。起点的几天还没有足够的历史，阶段不可靠。
 */
export const CN_REGIME: DatasetDefinition<typeof cnRegimeParams> = {
  id: 'cn.regime',
  name: 'Market regime',
  shape: 'series',
  params: cnRegimeParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('emotionScore', 'Sentiment score', 'number', 'value'),
    field('emotionLabel', 'Sentiment', 'text', 'category'),
    field('indexScore', 'Index score', 'number', 'value'),
    field('profitScore', 'Profit score', 'number', 'value'),
    field('moneyScore', 'Money score', 'number', 'value'),
    field('speculationScore', 'Speculation score', 'number', 'value'),
    field('resilienceScore', 'Resilience score', 'number', 'value'),
    field('mainlineScore', 'Mainline score', 'number', 'value'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('sealRate', 'Seal rate', 'number', 'percent', '%'),
    field('height', 'Highest tier', 'number', 'value'),
    field('firstBoard', 'First boards', 'number', 'value'),
    field('ge2', 'Two or more boards', 'number', 'value'),
    field('ge3', 'Three or more boards', 'number', 'value'),
    field('ge5', 'Five or more boards', 'number', 'value'),
    field('promoRate', 'Promotion rate', 'number', 'percent', '%'),
    field('promoPool', 'Promotion pool', 'number', 'value'),
    field('completeness', 'Ladder completeness', 'number', 'percent', '%'),
    field('heightPercentile', 'Highest tier percentile', 'number', 'percent', '%'),
    field('firstBoardPercentile', 'First boards percentile', 'number', 'percent', '%'),
    field('ge2Percentile', 'Two or more boards percentile', 'number', 'percent', '%'),
    field('promoPercentile', 'Promotion rate percentile', 'number', 'percent', '%'),
    field('completenessPercentile', 'Ladder completeness percentile', 'number', 'percent', '%'),
    field('phase', 'Phase', 'text', 'category'),
    field('strongUp', 'Strong up', 'number', 'value'),
    field('strongDown', 'Strong down', 'number', 'value'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
