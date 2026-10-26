// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition } from './dataset.ts'

// 加密的标准数据集（#705，决策记录 0030）：编号、参数、字段与单位只在这里定义一处，哪个连接能提供就在能力声明里写上（describeDataset）。
// 名字和列名用英文源文（决策记录 0034），由应用按字段名翻。

/**
 * 全市场 24 小时行情：一个数据源里以 USDT 计价、正在交易的现货与永续，一行一个品种（筛选器的数据）。
 * 只收 USDT 计价的，价格、成交额的单位才能写成同一个（照 TSP 的单位要写明、不猜）。
 * 涨跌幅是最新价对 24 小时前开盘价；资金费率是永续当前这一期的（现货没有，是空的），都写成百分数（0.01 表示 0.01%）。
 */
export const CRYPTO_TICKERS = {
  id: 'crypto.tickers',
  name: 'Crypto 24h tickers',
  params: z.object({}).strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'base', label: 'Base', type: 'text', role: 'label' },
    { name: 'product', label: 'Product', type: 'text', role: 'category' },
    { name: 'last', label: 'Last', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'changePercent', label: 'Change 24h', type: 'number', unit: '%', role: 'percent' },
    { name: 'high', label: 'High 24h', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'low', label: 'Low 24h', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'quoteVolume', label: 'Volume 24h', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'fundingRate', label: 'Funding rate', type: 'number', unit: '%', role: 'percent' },
  ],
} as const satisfies DatasetDefinition
