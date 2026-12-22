// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股选股公式库的两张标准数据集（#2733，复盘吧 Z94、tick-stock-panel S03 / S09）：命中表 cn.formulaHits 与每条公式的命中数 cn.formulaCounts。
// 公式与口径在市场包 cn-formulas.ts（18 条，纯函数）；数由本机服务对全市场日线存档（day-bars.ts）跑出来，模拟源跑同一份纯函数。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** 命中数的走势看几个交易日（含当天）。依据：#2733 实现决定 3「近 20 个交易日每条公式的命中数」。 */
export const CN_FORMULA_HISTORY_DAYS = 20
/** 本机改过的阈值（JSON 文本）最长多少字：18 条公式每条几个阈值，写满约 1 KB，留四倍余量。依据：推导。 */
export const CN_FORMULA_SETTINGS_MAX = 4000

/**
 * date 是回放日（不写是最近一个已收盘的交易日）；scope：filtered（默认）排除 ST 与北交所（同 RPS 强度的默认范围、近一年牛股默认排除北交所），all 是全部；
 * settings 是本机改过的阈值，JSON 文本 { 公式编号: { 阈值名: 数 } }，没写的用默认、越界的夹回范围（cn-formulas.ts 的 cnFormulaParams）；写坏了回 invalid_request。
 */
export const cnFormulaParamsSchema = z
  .object({
    date: cnTradeDateParams.shape.date,
    scope: z.enum(['filtered', 'all']).optional(),
    settings: z.string().max(CN_FORMULA_SETTINGS_MAX).optional(),
  })
  .strict()
export type CnFormulaQuery = z.infer<typeof cnFormulaParamsSchema>

/**
 * 选股公式命中表：date 那天至少命中一条公式的票，一只一行，按命中条数从多到少（一样多的按代码）。
 * - hits：命中的公式编号，逗号分隔，按公式库的次序；hitCount 是条数（多条同时命中 = 共振）。
 * - newHits：hits 里前一个交易日没命中的（前一天判不了、没行情的不算「新」）。
 * - detail：JSON 文本 { 公式编号: [[条件编号, 实际值, 比较符, 阈值或比较的读数, 过没过, 阈值名?], …] }，只写命中的公式（界面「为什么命中」）；
 *   价格类读数是当天的口径（不复权的价位），其余是百分比、比值、天数或指标值。
 * - volumeRatio 是量比（今天的量 ÷ 前 5 个交易日的均量），change5 是近 5 个交易日涨幅（%，收盘 ÷ 昨收连乘），streak 是到 date 为止连续涨停的天数，amount 是成交额。
 * - bars 是迷你 K 线用的最近 60 根日 K（停牌跳过、碰到没存档的日子停下），按 date 那天的价位前复权，一根写「开,高,低,收,量（手）」，分号连起来、从早到晚；
 *   barsFrom 是第一根的日期（最后一根就是 date）。
 * - st 按 date 那天的简称（存档里最晚那天）认；last 与 changePercent 是 date 那天的收盘与涨跌幅（收盘 ÷ 交易所昨收 − 1）。
 * 口径：日线按交易所昨收后复权，每条公式在 date 只用 ≤ date 的日线（回放 PIT）；存档里有一整天没存到的，只用那天之后的日线（不跳过、不插值）；
 * 新股上市头几个交易日（不设涨跌幅）不算进去。日线不够这条公式要的根数时这只票判不了这条，不算没命中。
 */
export const CN_FORMULA_HITS: DatasetDefinition<typeof cnFormulaParamsSchema> = {
  id: 'cn.formulaHits',
  name: 'Stock screening formula hits',
  shape: 'table',
  params: cnFormulaParamsSchema,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'ST', 'boolean', 'category'),
    field('last', 'Last', 'number', 'value', 'CNY'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    field('hitCount', 'Formulas hit', 'number', 'value'),
    field('hits', 'Formula ids hit', 'text', 'category'),
    field('newHits', 'Formula ids newly hit', 'text', 'category'),
    field('detail', 'Conditions per formula (JSON)', 'text', 'category'),
    field('endDate', 'Date', 'text', 'category'),
    field('volumeRatio', 'Volume ratio (5 days)', 'number', 'value'),
    field('change5', 'Change over 5 days', 'number', 'percent', '%'),
    field('streak', 'Limit-up streak', 'number', 'value'),
    field('amount', 'Turnover value', 'number', 'value', 'CNY'),
    field('bars', 'Recent daily bars (open,high,low,close,lots; oldest first)', 'text', 'category'),
    field('barsFrom', 'First day of the recent bars', 'text', 'category'),
  ],
}

/**
 * 每条公式的命中数：一条公式一行，按公式库的次序。hits 是 date 那天命中的只数，prevHits 是前一个交易日的（那天没存档是 null），
 * judged 是 date 那天判得了这条公式的只数（日线够根数的）。history 是最近 CN_FORMULA_HISTORY_DAYS 个交易日（从早到晚，最后一个是 date）每天的命中只数，
 * 逗号分隔，那天没存档的空着；historyDates 是对应的日期。范围（scope）与阈值（settings）跟命中表一样。
 * scanned 是这次扫了几只票（范围筛过以后），elapsedMs 是算这两张表用了多少毫秒（结果有缓存，缓存命中时是当初算的那一次）。
 */
export const CN_FORMULA_COUNTS: DatasetDefinition<typeof cnFormulaParamsSchema> = {
  id: 'cn.formulaCounts',
  name: 'Stock screening formula hit counts',
  shape: 'table',
  params: cnFormulaParamsSchema,
  fields: [
    field('formula', 'Formula id', 'text', 'key'),
    field('group', 'Group', 'text', 'category'),
    field('hits', 'Hits', 'number', 'value'),
    field('prevHits', 'Hits on the previous trading day', 'number', 'value'),
    field('judged', 'Stocks judged', 'number', 'value'),
    field('history', 'Hits per day', 'text', 'category'),
    field('historyDates', 'Days of the history', 'text', 'category'),
    field('endDate', 'Date', 'text', 'category'),
    field('scanned', 'Stocks scanned', 'number', 'value'),
    field('elapsedMs', 'Computing time', 'number', 'value', 'ms'),
  ],
}

export const CN_FORMULA_DATASETS: readonly DatasetDefinition[] = [CN_FORMULA_HITS, CN_FORMULA_COUNTS]
