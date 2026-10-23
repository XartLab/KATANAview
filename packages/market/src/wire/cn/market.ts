// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition } from '../dataset.ts'

// A 股的标准数据集（#462，决策记录 0030）：编号、参数、字段与单位只在这里定义一处，不属于某一家；哪个连接能提供就在能力声明里写上（describeDataset）。
// 单位一律换成「元」「股」，百分比写 %（3.66 表示 3.66%）。名字和列名用英文源文（决策记录 0034：新文件不写中文字面量，由应用按编号与字段名翻）。
// 字段出处：腾讯行情快照的字段位置（#462 调研笔记第 1 节；2026-10-23 在 AU-5090 上对 600519、688981 的真实响应逐位核对过）。

const venue = z.enum(['sse', 'szse', 'bse'])

/** 全市场快照：沪深京 A 股（不含 ETF、指数）的最新行情，一行一只。行业、地域这一版没有（只有东方财富给，它从 AU-5090 连不上，见 #462）。 */
export const CN_SNAPSHOT = {
  id: 'cn.snapshot',
  name: 'A-share market snapshot',
  params: z
    .object({
      /** 只要这个交易所的；不写是沪深京全部。 */
      venue: venue.optional(),
    })
    .strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'board', label: 'Board', type: 'text', role: 'category' },
    { name: 'last', label: 'Last', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
    { name: 'amount', label: 'Turnover', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'volume', label: 'Volume', type: 'number', unit: 'shares', role: 'value' },
    { name: 'turnoverRate', label: 'Turnover rate', type: 'number', unit: '%', role: 'percent' },
    { name: 'volumeRatio', label: 'Volume ratio', type: 'number', role: 'value' },
    { name: 'marketCap', label: 'Market cap', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'floatMarketCap', label: 'Float market cap', type: 'number', unit: 'CNY', role: 'value' },
  ],
} as const satisfies DatasetDefinition

/** 主要指数的最新行情：上证、深证成指、创业板指、科创 50、沪深 300、中证 500、中证 1000、上证 50、北证 50。 */
export const CN_INDICES = {
  id: 'cn.indices',
  name: 'A-share major indices',
  params: z.object({}).strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'last', label: 'Last', type: 'number', role: 'value' },
    { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
    { name: 'amount', label: 'Turnover', type: 'number', unit: 'CNY', role: 'value' },
  ],
} as const satisfies DatasetDefinition
