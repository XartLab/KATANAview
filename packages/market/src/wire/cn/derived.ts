// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 由涨停四池算出来的两个标准数据集（#631，跟踪票 #626）：连板梯队与市场情绪。算法是市场包的纯函数（cn-ladder.ts、cn-sentiment.ts），
// 真实源与模拟源跑同一份，所以口径只有一处。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/**
 * 连板梯队：一只票一行，按档（连板数）从高到低。每档有今天封住这一档的票（status sealed），
 * 还有昨天低一档、今天没接上的票（broken 炸板 / limitDown 跌停 / missed 没涨停），带今天的涨跌幅。
 * 每行带所在档的汇总：tierCount（封住的只数）、tierPromoted / tierCandidates（晋级 k/n；首板没有晋级，是 null）。
 */
export const CN_LADDER: DatasetDefinition = {
  id: 'cn.ladder',
  name: 'Limit-up ladder',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('tier', 'Tier', 'number', 'category'),
    field('status', 'Status', 'text', 'category'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('sealAmount', 'Seal order value', 'number', 'value', 'CNY'),
    field('breaks', 'Times opened', 'number', 'value'),
    field('industry', 'Industry', 'text', 'category'),
    field('tierCount', 'Sealed in tier', 'number', 'value'),
    field('tierPromoted', 'Promoted', 'number', 'value'),
    field('tierCandidates', 'Candidates', 'number', 'value'),
  ],
}

/**
 * 市场情绪：一个交易日一行。计数与比率由四池算；情绪分照 TSP 的 emotion_score（cn-sentiment.ts 的出处），
 * 这一版只有涨停四池，只能算出六个维度里的「投机」（speculationScore），总分要等全市场快照与涨跌分布接上才给（emotionScore 为空）。
 */
export const CN_SENTIMENT: DatasetDefinition = {
  id: 'cn.sentiment',
  name: 'Market sentiment',
  params: cnTradeDateParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('broken', 'Broken limit-ups', 'number', 'value'),
    /** 封板率 = 涨停 ÷（涨停 + 炸板），百分比。 */
    field('sealRate', 'Seal rate', 'number', 'percent', '%'),
    field('maxStreak', 'Highest tier', 'number', 'value'),
    field('tier2Plus', 'Two or more boards', 'number', 'value'),
    /** 晋级率：昨天 n 板今天 n+1 板的只数 ÷ 昨天 n 板的只数，百分比；昨天没有这一档是空。 */
    field('promote1to2', '1 to 2', 'number', 'percent', '%'),
    field('promote2to3', '2 to 3', 'number', 'percent', '%'),
    field('promote3plus', '3 and up', 'number', 'percent', '%'),
    /** 昨日涨停的票今天的平均涨跌幅与翻红率（涨的只数 ÷ 总数）。 */
    field('prevLimitUpChange', 'Previous limit-ups change', 'number', 'percent', '%'),
    field('prevLimitUpRedRate', 'Previous limit-ups up share', 'number', 'percent', '%'),
    field('speculationScore', 'Speculation score', 'number', 'value'),
    field('emotionScore', 'Sentiment score', 'number', 'value'),
    field('emotionLabel', 'Sentiment', 'text', 'category'),
  ],
}

export const CN_DERIVED: readonly DatasetDefinition[] = [CN_LADDER, CN_SENTIMENT]
