// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股的标准数据集（#462，决策记录 0030）：编号、参数、字段与单位只在这里定义一处，不属于某一家；哪个连接能提供就在能力声明里写上（describeDataset）。
// 单位一律换成「元」「股」，百分比写 %（3.66 表示 3.66%）。名字和列名用英文源文（决策记录 0034：新文件不写中文字面量，由应用按编号与字段名翻）。
// 字段出处：腾讯行情快照的字段位置（#462 调研笔记第 1 节；2026-10-23 对 600519、688981 的真实响应逐位核对过）。

const venue = z.enum(['XSHG', 'XSHE', 'BJSE'])

/**
 * 全市场快照：沪深京 A 股（不含 ETF、指数）的最新行情，一行一只。今开、最高、最低、昨收（#2689）给盘中异动判涨跌停与炸板、翘板用；
 * 昨收是交易所口径（除权除息日是参考价）。行业、地域这一版没有（只有东方财富给，它从实测机器连不上，见 #462）。
 */
export const CN_SNAPSHOT = {
  id: 'cn.snapshot',
  name: 'A-share market snapshot',
  shape: 'table',
  params: z
    .object({
      /** 只要这个交易所的；不写是沪深京全部。 */
      venue: venue.optional(),
      /** 往日的只有本机服务存过档的（上游只给当天）；不写是此刻。 */
      date: cnTradeDateParams.shape.date,
    })
    .strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'board', label: 'Board', type: 'text', role: 'category' },
    { name: 'last', label: 'Last', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
    { name: 'open', label: 'Open', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'high', label: 'High', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'low', label: 'Low', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'prevClose', label: 'Previous close', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'amount', label: 'Turnover', type: 'number', unit: 'CNY', role: 'value', additive: true },
    { name: 'volume', label: 'Volume', type: 'number', unit: 'shares', role: 'value', additive: true },
    { name: 'turnoverRate', label: 'Turnover rate', type: 'number', unit: '%', role: 'percent' },
    { name: 'volumeRatio', label: 'Volume ratio', type: 'number', role: 'value' },
    { name: 'marketCap', label: 'Market cap', type: 'number', unit: 'CNY', role: 'value', additive: true },
    { name: 'floatMarketCap', label: 'Float market cap', type: 'number', unit: 'CNY', role: 'value', additive: true },
  ],
} as const satisfies DatasetDefinition

/**
 * 主要指数的最新行情：上证、深证成指、创业板指、科创 50、沪深 300、中证 500、中证 1000、上证 50、北证 50。
 * 写了交易日（date）是那天的日 K：收盘点位、涨跌幅（对前一根日 K 的收盘）、成交额（上游日 K 不给额时空着），明日验证按它判（#2755）。
 */
export const CN_INDICES = {
  id: 'cn.indices',
  name: 'A-share major indices',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'last', label: 'Last', type: 'number', role: 'value' },
    { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
    { name: 'amount', label: 'Turnover', type: 'number', unit: 'CNY', role: 'value' },
  ],
} as const satisfies DatasetDefinition

/**
 * 一只股票的后复权因子，按生效日从早到晚：从 date 那个交易日起，不复权价 × factor = 后复权价，直到下一行的 date。
 * 比例口径（#460）：前复权价 = 不复权价 × factor ÷ 最新一行的 factor。没有过除权的、指数，表是空的；ETF 的口径不同（份额拆分与现金分红分开记），这一版不支持。
 */
export const CN_ADJUST_FACTORS = {
  id: 'cn.adjustFactors',
  name: 'A-share adjustment factors',
  shape: 'series',
  params: z
    .object({
      /** 品种（600519.XSHG 这种写法）。 */
      symbol: z.string().regex(/^\d{6}\.(XSHG|XSHE|BJSE)$/),
    })
    .strict(),
  fields: [
    { name: 'date', label: 'Effective date', type: 'time', role: 'time' },
    { name: 'factor', label: 'Backward factor', type: 'number', role: 'value' },
  ],
} as const satisfies DatasetDefinition
