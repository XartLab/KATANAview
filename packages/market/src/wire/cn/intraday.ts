// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'

// A 股分时（#1801）：当天每分钟的价，和上一个交易日同一时刻的累计成交额，给看板的分时与「今天比昨天放量还是缩量」。
// 列照腾讯分时接口（appstock/app/day/query：每分钟「HHMM 价 累计量 累计额」，带每天的昨收，2026-11-12 读自真实响应）。
// 名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CN_REF = /^\d{6}\.(XSHG|XSHE|BJSE)$/
const YMD = /^\d{4}-\d{2}-\d{2}$/

/**
 * 品种：600519.XSHG 这种写法；不写是看板用的几个指数（上证、深证成指、创业板指、科创 50，再加算两市成交用的深证综指）。
 * date（#2704，YYYY-MM-DD；写法同 #2661）：要哪一个交易日的分时；不写是最近一个有分时的交易日。上游只给最近几个交易日的（腾讯 5 个），
 * 不在里面就失败并写原因，不拿别的日子顶（复盘只用那一天的数）。
 */
export const cnIntradayParams = z
  .object({
    symbol: z.string().regex(CN_REF).optional(),
    date: z.string().regex(YMD).optional(),
  })
  .strict()
export type CnIntradayParams = z.infer<typeof cnIntradayParams>

/**
 * 分时：一个品种一分钟一行，品种之间按请求的顺序、同一品种从早到晚。只有最近一个有分时的交易日（盘前是上一个交易日的）。
 * time 是那一分钟（北京时间 09:30 是开盘集合竞价那一点，11:30 与 13:00 各一点，15:00 收盘；15:00 之后的盘后固定价格交易不收）；
 * clock 是同一时刻写成「HH:MM」。changePercent 按上游给的昨收算；cumAmount 是到这一分钟为止的累计成交额（上游不给成交额的品种是空，
 * 如北交所），prevCumAmount 是上一个交易日同一个「HH:MM」的累计成交额（没有是空）。
 */
export const CN_INTRADAY: DatasetDefinition<typeof cnIntradayParams> = {
  id: 'cn.intraday',
  name: 'Intraday minutes',
  shape: 'series',
  params: cnIntradayParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('price', 'Price', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    field('cumAmount', 'Cumulative turnover', 'number', 'value', 'CNY'),
    field('prevCumAmount', 'Previous day cumulative turnover', 'number', 'value', 'CNY'),
  ],
}
