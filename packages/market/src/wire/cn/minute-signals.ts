// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'

// A 股盘中分钟信号的两张表（#3043，TSP G03 / G04）：逐分钟读数（cn.minuteFeatures）与条件回放（cn.minuteReplay）。
// 算法在市场包 cn-minute-features.ts、cn-minute-replay.ts，本机服务取分钟 K 交给它们，表的行由 cn-minute-rows.ts 拼。
// 能回看到哪天由数据源定（A 股公开数据：腾讯分时最近 5 个交易日，其中一分钟 K 的开高低只到最近 320 根，见服务端 minute-signals.ts），
// 不假装有更长的历史：区间里够不到的日子在回放的覆盖里写 outOfRange。
// 这两张表没登记进 CN_DATASETS（datasets.ts，枢纽文件串行）：按配置接的数据源暂时映射不到它们；钟点按北京时间写在 clock 列里，界面不靠数据集时区。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const SYMBOL = z.string().regex(/^\d{6}\.(XSHG|XSHE|BJSE)$/)
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const cnMinuteFeaturesParams = z.object({ symbol: SYMBOL, date: DATE.optional() }).strict()
export type CnMinuteFeaturesParams = z.infer<typeof cnMinuteFeaturesParams>

/**
 * 一只股票一个交易日逐分钟的读数（不写 date 是最近一个有分钟 K 的交易日，盘中只到走完的最后一分钟）。
 * 比例列（单位 %）是百分数（2 是 2%）；放量比是倍数；time 是那一分钟柱的开盘时刻，clock 是柱的收盘钟点（北京时间，09:31 是 09:30–09:31）。
 * 读数取不到是空（窗口不足、基准为 0、缺昨收），不写 0。issues 是这一天的问题（逗号分隔：suspended 停牌、halfDay 半天市、gaps 缺分钟、
 * oneWord 一字板、closeOnly 只有每分钟收盘价、noAmount 没有成交额、noPrevClose 没有昨收），每行都带。
 */
export const CN_MINUTE_FEATURES: DatasetDefinition<typeof cnMinuteFeaturesParams> = {
  id: 'cn.minuteFeatures',
  name: 'Intraday minute features',
  shape: 'series',
  params: cnMinuteFeaturesParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('date', 'Date', 'text', 'category'),
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('price', 'Price', 'number', 'value', 'CNY'),
    field('vwap', 'Average price', 'number', 'value', 'CNY'),
    field('pctVsPrevClose', 'Change vs previous close', 'number', 'percent', '%'),
    field('pctFromOpen', 'Change from open', 'number', 'percent', '%'),
    field('volRatio1', 'Volume ratio 1m', 'number', 'value'),
    field('volRatio3', 'Volume ratio 3m', 'number', 'value'),
    field('volRatio5', 'Volume ratio 5m', 'number', 'value'),
    field('dayHighDist', 'From day high', 'number', 'percent', '%'),
    field('dayLowDist', 'From day low', 'number', 'percent', '%'),
    field('open30HighDist', 'From opening 30m high', 'number', 'percent', '%'),
    field('open30LowDist', 'From opening 30m low', 'number', 'percent', '%'),
    field('limitUpDist', 'From limit up', 'number', 'percent', '%'),
    field('limitDownDist', 'From limit down', 'number', 'percent', '%'),
    field('volume', 'Volume', 'number', 'value', 'shares'),
    field('amount', 'Turnover', 'number', 'value', 'CNY'),
    field('prevClose', 'Previous close', 'number', 'value', 'CNY'),
    field('limitUp', 'Limit up', 'number', 'value', 'CNY'),
    field('limitDown', 'Limit down', 'number', 'value', 'CNY'),
    field('issues', 'Day issues', 'text', 'category'),
    field('barsError', '1-minute bar error', 'text', 'category'),
    field('limitError', 'Limit price error', 'text', 'category'),
  ],
}

export const MINUTE_FEATURE_IDS = [
  'price',
  'vwap',
  'pctVsPrevClose',
  'pctFromOpen',
  'volRatio1',
  'volRatio3',
  'volRatio5',
  'dayHighDist',
  'dayLowDist',
  'open30HighDist',
  'open30LowDist',
  'limitUpDist',
  'limitDownDist',
] as const
export const MINUTE_OP_IDS = ['gt', 'gte', 'lt', 'lte', 'crossUp', 'crossDown'] as const

/** 回放的上限（TSP backend/app/api/signals.py:337–344：区间最长 60 天、一次最多 200 只，2026-12-24 读，提交 e86be45）。 */
export const MINUTE_REPLAY_MAX_DAYS = 60
export const MINUTE_REPLAY_MAX_SYMBOLS = 200

const DAY = 86_400_000

export const cnMinuteReplayParams = z
  .object({
    feature: z.enum(MINUTE_FEATURE_IDS),
    op: z.enum(MINUTE_OP_IDS),
    /** 阈值，跟表里的读数同一个写法：比例是百分数（2 是 2%），放量比是倍数，价是元。 */
    threshold: z.number().finite(),
    symbols: z.array(SYMBOL).min(1).max(MINUTE_REPLAY_MAX_SYMBOLS),
    start: DATE,
    end: DATE,
  })
  .strict()
  .refine((params) => params.start <= params.end, { message: 'start must not be after end', path: ['start'] })
  .refine((params) => (Date.parse(params.end) - Date.parse(params.start)) / DAY <= MINUTE_REPLAY_MAX_DAYS, {
    message: `the range must be at most ${MINUTE_REPLAY_MAX_DAYS} days`,
    path: ['end'],
  })
export type CnMinuteReplayParams = z.infer<typeof cnMinuteReplayParams>

/**
 * 条件回放：一张表三种行（kind）——
 * - trigger：一次触发。date、clock、time（那一分钟柱的开盘时刻），value 与 prev 是这一根与前一根的读数（跟阈值同一个写法）。
 * - day：一只 × 一个交易日的覆盖。status：ok 算了、outOfRange 比能回看的最早一天还早、suspended 能回看的范围里却没有柱（停牌）、
 *   undecidable 条件要的高低价或涨跌停价不知道（判断不了，不算次数）、
 *   unusable 有柱但不能算（没从开盘给起）、error 取数出错；expected / present / missing 是应有、实有、缺的分钟数，firstMissing 第一处缺口，
 *   upTo 盘中算到哪一分钟；issues 同 cn.minuteFeatures；hits 这一天触发几次。
 * - symbol：一只的小结。hits 触发几次，reason 一次没触发的原因（noData 没有数据、notMet 条件没成立过、unusable 有柱的日子都不能算、error 取数出错），
 *   earliest 这一只的分钟数据最早到哪天，error 取数出错的原话。
 * feature、op、threshold 每行都带（这次回放的条件）。
 */
export const CN_MINUTE_REPLAY: DatasetDefinition<typeof cnMinuteReplayParams> = {
  id: 'cn.minuteReplay',
  name: 'Intraday minute signal replay',
  shape: 'table',
  params: cnMinuteReplayParams,
  fields: [
    field('kind', 'Row kind', 'text', 'category'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('date', 'Date', 'text', 'category'),
    field('clock', 'Clock', 'text', 'category'),
    field('time', 'Time', 'time', 'value'),
    field('feature', 'Feature', 'text', 'category'),
    field('op', 'Comparison', 'text', 'category'),
    field('threshold', 'Threshold', 'number', 'value'),
    field('value', 'Reading', 'number', 'value'),
    field('prev', 'Previous reading', 'number', 'value'),
    field('status', 'Day status', 'text', 'category'),
    field('issues', 'Day issues', 'text', 'category'),
    field('expected', 'Minutes expected', 'number', 'value'),
    field('present', 'Minutes present', 'number', 'value'),
    field('missing', 'Minutes missing', 'number', 'value'),
    field('firstMissing', 'First missing', 'text', 'category'),
    field('upTo', 'Up to', 'text', 'category'),
    field('hits', 'Triggers', 'number', 'value'),
    field('closeOnlyHits', 'Triggers on close-only days', 'number', 'value'),
    field('note', 'Data note', 'text', 'category'),
    field('reason', 'No-trigger reason', 'text', 'category'),
    field('earliest', 'Earliest day', 'text', 'category'),
    field('error', 'Error', 'text', 'category'),
  ],
}
