// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'

// A 股涨停四池的标准数据集（#627，跟踪票 #626）：涨停、炸板、跌停、昨日涨停今日表现。字段与单位只在这里定义，哪个连接能提供就在能力声明里写上。
// 字段照 stock-sdk 的 ZTPoolItem（chengzuopeng/stock-sdk 2.4.6，src/types/marketEvent.ts，ISC，2026-10-23 读）与 #447 调研笔记第 3 节，
// 名字改成我们的叫法；价格与金额是元，百分比是「3.66 表示 3.66%」，封板时间是那一刻的毫秒 epoch。
// 名字与列名用英文（新文件不进 i18n 允许清单，决策记录 0034）。

/** 交易日（北京时间的日期）；不写是今天。 */
export const cnTradeDateParams = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict()
export type CnTradeDateParams = z.infer<typeof cnTradeDateParams>

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 四池共有的列：品种（ref，600519.XSHG）、名字、价格、涨跌幅、成交额、市值、换手、行业。 */
const COMMON: readonly DatasetField[] = [
  field('symbol', 'Symbol', 'text', 'key'),
  field('name', 'Name', 'text', 'label'),
  field('price', 'Price', 'number', 'value', CNY),
  field('changePercent', 'Change', 'number', 'percent', PERCENT),
  additive(field('amount', 'Turnover value', 'number', 'value', CNY)),
  additive(field('floatMarketCap', 'Float market cap', 'number', 'value', CNY)),
  additive(field('marketCap', 'Market cap', 'number', 'value', CNY)),
  field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
  field('industry', 'Industry', 'text', 'category'),
]

export const CN_LIMIT_UP: DatasetDefinition = {
  id: 'cn.limitUp',
  name: 'Limit-up pool',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    ...COMMON,
    field('streak', 'Consecutive limit-ups', 'number', 'value'),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('lastSealedAt', 'Last sealed', 'time', 'time'),
    additive(field('sealAmount', 'Seal order value', 'number', 'value', CNY)),
    field('breaks', 'Times opened', 'number', 'value'),
    /** 「N 天 M 板」：近 statDays 天里涨停 statCount 次。 */
    field('statDays', 'Window days', 'number', 'value'),
    field('statCount', 'Limit-ups in window', 'number', 'value'),
  ],
}

export const CN_BROKEN: DatasetDefinition = {
  id: 'cn.broken',
  name: 'Broken limit-up pool',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    ...COMMON,
    field('limitPrice', 'Limit-up price', 'number', 'value', CNY),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('breaks', 'Times opened', 'number', 'value'),
    field('amplitude', 'Amplitude', 'number', 'percent', PERCENT),
    field('speed', 'Speed', 'number', 'percent', PERCENT),
  ],
}

export const CN_LIMIT_DOWN: DatasetDefinition = {
  id: 'cn.limitDown',
  name: 'Limit-down pool',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    ...COMMON,
    field('streak', 'Consecutive limit-downs', 'number', 'value'),
    field('lastSealedAt', 'Last sealed', 'time', 'time'),
    additive(field('sealAmount', 'Seal order value', 'number', 'value', CNY)),
    field('opens', 'Times opened', 'number', 'value'),
  ],
}

export const CN_PREV_LIMIT_UP: DatasetDefinition = {
  id: 'cn.prevLimitUp',
  name: 'Previous limit-ups today',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    ...COMMON,
    field('limitPrice', 'Limit-up price', 'number', 'value', CNY),
    field('prevStreak', 'Previous consecutive limit-ups', 'number', 'value'),
    /** 上游的 yfbt：上一个交易日最后一次封板的时刻（#447 调研笔记：vibe-astock 实测是最后封板，不是首封）。 */
    field('prevSealedAt', 'Previous last sealed', 'time', 'time'),
    field('amplitude', 'Amplitude', 'number', 'percent', PERCENT),
    field('speed', 'Speed', 'number', 'percent', PERCENT),
    field('statDays', 'Window days', 'number', 'value'),
    field('statCount', 'Limit-ups in window', 'number', 'value'),
  ],
}

/** 涨停四池，按编号。 */
export const CN_POOLS: readonly DatasetDefinition[] = [CN_LIMIT_UP, CN_BROKEN, CN_LIMIT_DOWN, CN_PREV_LIMIT_UP]

/**
 * 涨停原因（#447，题材标签）：同花顺「涨停揭秘」的涨停池，每只带上游写的涨停原因。题材轮动（#632）按「+」拆 reasons 统计。
 * 和东方财富的涨停池是两家各自的口径，不合并：这一张不含北交所（上游就没有），没有行业。
 * 字段照 #447 调研笔记第 3 节，2026-10-23 真接口核对：封单额 = 封单量（股）× 现价，是元；封板时间是 Unix 秒，换成毫秒。
 */
export const CN_LIMIT_UP_REASONS: DatasetDefinition = {
  id: 'cn.limitUpReasons',
  name: 'Limit-up reasons',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('price', 'Price', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    /** 上游原样的原因，多个题材用「+」连起来（日用陶瓷+锆钛精炼+摘帽）。 */
    field('reasons', 'Limit-up reasons', 'text', 'category'),
    /** 一字板、换手板、T字板。 */
    field('boardType', 'Board type', 'text', 'category'),
    /** 「首板」或「N天M板」。 */
    field('streakLabel', 'Streak', 'text', 'label'),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('lastSealedAt', 'Last sealed', 'time', 'time'),
    field('opens', 'Times opened', 'number', 'value'),
    additive(field('sealAmount', 'Seal order value', 'number', 'value', CNY)),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    /** 上游的「封板成功率」：近一段时间这只票摸到涨停后封住的比例，口径上游没写。 */
    field('sealSuccessRate', 'Seal success rate', 'number', 'percent', PERCENT),
  ],
}
