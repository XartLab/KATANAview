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
 * date（#2661，YYYY-MM-DD）：要哪一个交易日的分时；不写是最近一个有分时的交易日。上游只给最近几个交易日的（腾讯 5 个），
 * 更早的读本机存档，都没有就失败并写原因，不拿别的日子顶。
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
 * #2661 加的三列：prevClose 是这一天的昨收（分时的基准，上游给的，没有是空）；amount 是这一分钟的成交额（累计额相邻两点之差，
 * 第一点就是它的累计额；上游不给成交额的是空）；avgPrice 是到这一分钟为止的成交额加权均价（Σ 价 × 这一分钟的额 ÷ Σ 这一分钟的额，
 * 单位同 price；指数的这条线不是通达信的黄线，那是不含权重的领先指标，上游不给）。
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
    field('prevClose', 'Previous close', 'number', 'value'),
    field('amount', 'Minute turnover', 'number', 'value', 'CNY'),
    field('avgPrice', 'Turnover-weighted average', 'number', 'value'),
  ],
}

/**
 * 日 K 的参数（#2661）：品种必填（A 股的股票、指数都行）；start、end 是起止日子（YYYY-MM-DD，含两头），不写 start 是 end 往前最近
 * CN_DAILY_DEFAULT_BARS 根，不写 end 是到最近一个交易日。
 */
export const cnDailyBarsParams = z
  .object({
    symbol: z.string().regex(CN_REF),
    start: z.string().regex(YMD).optional(),
    end: z.string().regex(YMD).optional(),
  })
  .strict()
export type CnDailyBarsParams = z.infer<typeof cnDailyBarsParams>

/** 不写起点时给几根：120 个交易日约半年，同 tick-stock-panel 指数页默认的 6 个月（frontend/src/pages/Indices.tsx 的 defaultRange，51f0929）。 */
export const CN_DAILY_DEFAULT_BARS = 120
/** 一次最多给几根：两年多的日 K；再多就是拿看板当数据导出了（同分析组件的 MAX_BARS 一个意思，取它的四分之一够画清楚）。 */
export const CN_DAILY_MAX_BARS = 500

/**
 * 日 K（#2661）：一个品种一天一行，从早到晚；date 是交易日（YYYY-MM-DD，北京时间），time 是那一天的 UTC 0 点（日线的约定，#193）；
 * 开高低收是不复权的（指数没有复权），volume 是成交量（股，指数是成分股合计）；changePercent 是收盘对前一个交易日收盘的涨跌幅，
 * 区间第一根也按它前一天算（服务多取一根），取不到前一天的是空。
 */
export const CN_DAILY_BARS: DatasetDefinition<typeof cnDailyBarsParams> = {
  id: 'cn.dailyBars',
  name: 'Daily bars',
  shape: 'series',
  params: cnDailyBarsParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('date', 'Date', 'text', 'category'),
    field('time', 'Time', 'time', 'time'),
    field('open', 'Open', 'number', 'value'),
    field('high', 'High', 'number', 'value'),
    field('low', 'Low', 'number', 'value'),
    field('close', 'Close', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    field('volume', 'Volume', 'number', 'value'),
  ],
}
