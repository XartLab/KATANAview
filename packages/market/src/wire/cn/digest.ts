// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 每日数据汇总 cn.dailyDigest（#2681，复盘吧 Z104「每日股票数据汇总」、Z41 收盘速览的昨日对比）：一个交易日一行，收盘后十秒看懂今天跟昨天、跟最近一段比怎么样。
// 字段与单位只在这里定义；怎么合成在市场包的纯函数（cn-daily-digest.ts），真实源与模拟源跑同一份；来源与取不到的原因在各自的连接器里写。名字与列名用英文（决策记录 0034）。
// 情绪走势 cn.sentimentHistory 的列（涨停、炸板、涨跌家数、成交额、百日新高、赚钱效应）原样复用，这里只多派生：炸板率、成交额较前日、百日新低、三大指数、温度、前三题材。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 一天里前几个题材做成标签：3。依据：派活定的「每行最热的 3 个题材」（#2681），复盘吧那张表也是一行三个上下。 */
export const CN_DIGEST_THEMES = 3

/** 最多几个交易日：400，同 cn.sentimentHistory（日线存档 260 天，涨跌分布从装机那天攒起，留余量）。 */
export const cnDailyDigestParams = z
  .object({ days: z.coerce.number().int().min(1).max(400).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 每日数据汇总：到 date 那天（不写是最近一个已收盘的交易日）为止的 days 个交易日（不写是 20），从早到晚。只用那天及以前的数（PIT）：终点之后的日子不出现，
 * 「较前日」的前一天也在终点之前。缺哪一块那几列是 null，missing 写缺什么、为什么，行照样在。
 * - brokenRate = 炸板 ÷（涨停 + 炸板），sealRate 的补数；amountChange = 成交额 ÷ 前一个交易日的成交额 − 1，任一天缺就是 null。
 * - prevLimitUpChange 是赚钱效应：昨日涨停的票今天的平均涨跌幅（同 cn.sentimentHistory）。
 * - newLow100 与 newHigh100 对称：收盘不高于前 99 个交易日调整后收盘的最小值。
 * - shChange / szChange / cybChange：上证指数、深证成指、创业板指当天收盘涨跌幅。
 * - emotionScore：情绪总分 0–100（cn.sentiment 的 emotionScore，规则评分，没用历史校准）。
 * - theme1–3：当天涨停按题材归并（cn.themes）的前三个题材与涨停只数，不够三个的空着。
 */
export const CN_DAILY_DIGEST: DatasetDefinition<typeof cnDailyDigestParams> = {
  id: 'cn.dailyDigest',
  name: 'Daily market digest',
  shape: 'series',
  params: cnDailyDigestParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('rising', 'Rising', 'number', 'value'),
    field('unchanged', 'Unchanged', 'number', 'value'),
    field('falling', 'Falling', 'number', 'value'),
    field('limitUp', 'Limit-ups', 'number', 'value'),
    field('limitDown', 'Limit-downs', 'number', 'value'),
    field('broken', 'Broken limit-ups', 'number', 'value'),
    field('brokenRate', 'Broken rate', 'number', 'percent', PERCENT),
    field('sealRate', 'Seal rate', 'number', 'percent', PERCENT),
    field('maxStreak', 'Highest tier', 'number', 'value'),
    field('prevLimitUpChange', 'Money effect', 'number', 'percent', PERCENT),
    field('amount', 'Turnover value', 'number', 'value', CNY),
    field('amountChange', 'Turnover vs previous day', 'number', 'percent', PERCENT),
    field('newHigh100', '100-day new highs', 'number', 'value'),
    field('newLow100', '100-day new lows', 'number', 'value'),
    field('shChange', 'SSE Composite change', 'number', 'percent', PERCENT),
    field('szChange', 'SZSE Component change', 'number', 'percent', PERCENT),
    field('cybChange', 'ChiNext change', 'number', 'percent', PERCENT),
    field('emotionScore', 'Sentiment score', 'number', 'value'),
    field('theme1', 'Top theme 1', 'text', 'label'),
    field('theme1Count', 'Top theme 1 limit-ups', 'number', 'value'),
    field('theme2', 'Top theme 2', 'text', 'label'),
    field('theme2Count', 'Top theme 2 limit-ups', 'number', 'value'),
    field('theme3', 'Top theme 3', 'text', 'label'),
    field('theme3Count', 'Top theme 3 limit-ups', 'number', 'value'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
