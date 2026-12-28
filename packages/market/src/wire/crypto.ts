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
  shape: 'table',
  params: z.object({}).strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'base', label: 'Base', type: 'text', role: 'label' },
    { name: 'product', label: 'Product', type: 'text', role: 'category' },
    { name: 'last', label: 'Last', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'changePercent', label: 'Change 24h', type: 'number', unit: '%', role: 'percent' },
    { name: 'high', label: 'High 24h', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'low', label: 'Low 24h', type: 'number', unit: 'USDT', role: 'value' },
    { name: 'quoteVolume', label: 'Volume 24h', type: 'number', unit: 'USDT', role: 'value', additive: true },
    { name: 'fundingRate', label: 'Funding rate', type: 'number', unit: '%', role: 'percent' },
  ],
} as const satisfies DatasetDefinition

/**
 * 永续的资金费率（#1995 M5，决策记录 0030）：一个永续品种已结算的历史加下一期，升序，一行一期。
 * - time 是结算时刻（毫秒 epoch）；settled 为假的那一行（最多一行、在最后）是还没结算的下一期：time 是预计结算时刻，
 *   fundingRate 是交易所当前给的这一期的费率（会随标记价变），界面据此写「当前费率与下次结算倒计时」。
 * - fundingRate 写成百分数（0.01 表示 0.01%），跟 crypto.tickers 一个口径；交易所给的是小数（0.0001），由数据源换。
 * - 现货没有资金费率：给现货品种是 invalid_request，不回空表冒充（决策记录 0005）。
 * - from、to 是结算时刻的闭区间（毫秒），不给 = 数据源默认的最近一段；取回的历史长短由数据源定，写在来源的 note 里。
 */
export const CRYPTO_FUNDING = {
  id: 'crypto.funding',
  name: 'Crypto perpetual funding rate',
  shape: 'series',
  params: z
    .object({
      symbol: z.string().min(1).max(64),
      from: z.number().finite().optional(),
      to: z.number().finite().optional(),
      /** 只要下一期（未结算的那一行），不取历史：盘口梯的倒计时只要这个，不该为它翻历史接口。 */
      upcomingOnly: z.boolean().optional(),
    })
    .strict(),
  fields: [
    { name: 'time', label: 'Settlement time', type: 'time', role: 'time' },
    { name: 'fundingRate', label: 'Funding rate', type: 'number', unit: '%', role: 'percent' },
    { name: 'settled', label: 'Settled', type: 'boolean', role: 'category' },
  ],
} as const satisfies DatasetDefinition

/** 持仓量历史的取样周期（交易所原生的，币安 openInterestHist 的 period 与 OKX rubik 的 period 的交集）。 */
export const OPEN_INTEREST_PERIODS = ['M5', 'M15', 'M30', 'H1', 'H2', 'H4'] as const
export type OpenInterestPeriod = (typeof OPEN_INTEREST_PERIODS)[number]

/**
 * 永续的持仓量历史（#1995 M5）：一个永续品种按 period 取样的未平仓量，升序，一行一个取样点。
 * - time 是取样点的时刻（毫秒 epoch，币安给的是这一段的结束时刻，OKX 给的是取样时刻，都原样给）。
 * - openInterest 是基础币数量（BTC 永续就是多少个 BTC），openInterestValue 是美元价值（币安 sumOpenInterestValue、OKX oiUsd）；
 *   源没给的那一格是 null。
 * - 取回多久的历史由数据源定（币安只有最近 1 个月，OKX 最近 1440 条），更早的靠本机服务从取过起累积，写在来源的 note 里。
 */
export const CRYPTO_OPEN_INTEREST = {
  id: 'crypto.openInterest',
  name: 'Crypto perpetual open interest history',
  shape: 'series',
  params: z
    .object({
      symbol: z.string().min(1).max(64),
      period: z.enum(OPEN_INTEREST_PERIODS),
      from: z.number().finite().optional(),
      to: z.number().finite().optional(),
    })
    .strict(),
  fields: [
    { name: 'time', label: 'Time', type: 'time', role: 'time' },
    { name: 'openInterest', label: 'Open interest', type: 'number', unit: 'base coin', role: 'value' },
    { name: 'openInterestValue', label: 'Open interest value', type: 'number', unit: 'USD', role: 'value' },
  ],
} as const satisfies DatasetDefinition
