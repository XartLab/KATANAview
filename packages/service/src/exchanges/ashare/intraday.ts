// SPDX-License-Identifier: AGPL-3.0-only
// 分时 cn.intraday（#1801，标准定义在 market wire/cn/intraday.ts）：腾讯分时（tencent.ts 的 days，一次给最近 5 个交易日），
// 取最近一个有点的交易日当「今天」，再往前一天当「昨天」，按「HH:MM」对上昨天同一时刻的累计成交额。
// 不写品种时是看板用的五个：上证、深证成指、创业板指、科创 50，和深证综指（两市成交额要沪市综指加深市综指，深证成指只是 500 只成分股的，
// 口径同 boards.ts 的涨跌家数用的综指）。一个品种取不到、或者几个品种最近一天不是同一天，整张就失败，写原因，不拼残缺的表。
// 表按参数缓存（盘中 60 秒、盘后 10 分钟，同全市场快照），几个格子共用一次；腾讯的请求口串行、至少隔 150 毫秒。
// 按日取（#2661，参数 date）：腾讯一次给最近 5 个交易日，要的那天在里面就取那天（「昨天」是它前一天）；不在里面写清上游给到哪几天，
// 不拿别的日子顶。更早的日子读本机存档（day-series.ts 存核心指数的分时），那一层包在适配器外面，不在这里。

import { CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { isTradingDay } from '@katanaview/market/rules'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import { marketHours } from './periods.ts'
import { parseRef, refOf, type AshareSymbol } from './symbols.ts'
import { createTableCache } from './table-cache.ts'
import type { Tencent, TencentDays } from './tencent.ts'

const BEIJING = 8 * 3_600_000
const LIVE_TTL = 60_000
const IDLE_TTL = 600_000

/** 不写品种时取的几个（顺序就是表里的顺序）。 */
export const INTRADAY_DEFAULT: readonly AshareSymbol[] = [
  { venue: 'XSHG', code: '000001' },
  { venue: 'XSHE', code: '399001' },
  { venue: 'XSHE', code: '399006' },
  { venue: 'XSHG', code: '000688' },
  { venue: 'XSHE', code: '399106' },
]

/** 要的那一天在上游给的几天里排第几（新的在前）：不写日子是最近一个有点的；没有返回 -1。 */
const dayIndex = (fetched: TencentDays, date: string | undefined): number =>
  fetched.days.findIndex((day) => day.points.length > 0 && (date === undefined || day.date === date))

/**
 * 一个品种的分时 → 标准行：要的那一天（不写是最近一个有点的交易日），每分钟一行；那天没有点是空列表。
 * 每分钟的成交额是累计额相邻两点之差（第一点就是它的累计额）；均价是到这一分钟为止按成交额加权的价，一分钱成交都没有时是空。
 */
export function intradayRows(symbol: AshareSymbol, fetched: TencentDays, date?: string): DatasetRow[] {
  const index = dayIndex(fetched, date)
  if (index < 0) return []
  const today = fetched.days[index]
  const before = new Map((fetched.days[index + 1]?.points ?? []).map((point) => [point.clock, point.cumAmount]))
  const ref = refOf(symbol)
  let previous = 0
  let weighted = 0
  let traded = 0
  return today.points.map((point) => {
    const amount = point.cumAmount === null ? null : Math.max(0, point.cumAmount - previous)
    if (point.cumAmount !== null) previous = point.cumAmount
    if (amount !== null && amount > 0) {
      weighted += point.price * amount
      traded += amount
    }
    return {
      symbol: ref,
      name: fetched.name,
      time: Date.parse(`${today.date}T${point.clock}:00Z`) - BEIJING,
      clock: point.clock,
      price: point.price,
      changePercent:
        today.prevClose === null ? null : Math.round((point.price / today.prevClose - 1) * 1_000_000) / 10_000,
      cumAmount: point.cumAmount,
      prevCumAmount: before.get(point.clock) ?? null,
      prevClose: today.prevClose,
      amount,
      avgPrice: traded > 0 ? Math.round((weighted / traded) * 100) / 100 : null,
    }
  })
}

/** 上游给了哪几天（有点的，从早到晚）：写进「不在里面」的原因。 */
const daysOf = (fetched: TencentDays): string[] =>
  fetched.days
    .filter((day) => day.points.length > 0)
    .map((day) => day.date)
    .toSorted()

export const intradaySpec = (): DatasetSpec =>
  describeDataset(CN_INTRADAY, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Tencent intraday minutes, latest trading day plus the day before for the turnover comparison (public web data, not an official API)',
    },
  })

export function createIntraday(options: { tencent: Tencent; now?: () => number }) {
  const now = options.now ?? Date.now
  const cache = createTableCache(now)

  async function load(symbols: readonly AshareSymbol[], date: string | undefined): Promise<DatasetTable> {
    const fetched = await Promise.all(symbols.map((symbol) => options.tencent.days(symbol)))
    const parts = symbols.map((symbol, index) => ({
      ref: refOf(symbol),
      day: fetched[index].days[dayIndex(fetched[index], date)]?.date ?? null,
      rows: intradayRows(symbol, fetched[index], date),
    }))
    if (date !== undefined && parts.every((part) => part.rows.length === 0)) {
      const given = daysOf(fetched[0])
      // 上游不给这一天是预期的限制，不是出错（原因编号 source_unsupported，看板画中性空态，#2661）。
      const text =
        given.length === 0
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因的原文，同别的 WireError 的文字直接给人看，不进界面的翻译
            `腾讯分时没有一个交易日有数据，${date} 也没有`
          : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因的原文，同别的 WireError 的文字直接给人看，不进界面的翻译
            `腾讯分时只给最近 ${given.length} 个交易日（${given[0]} 到 ${given.at(-1)}），${date} 不在里面`
      throw new WireError('source_error', text, { code: 'source_unsupported', text })
    }
    if (parts.every((part) => part.rows.length === 0))
      throw new UpstreamError('腾讯分时没有一个交易日有数据', 'format_changed')
    // 每个品种都要有、而且是同一个交易日的（#1804 审查）：缺一只或混了别的日子，看板会把沪市一家的成交额当成两市的、把两天的线画在一起。
    const missing = parts.filter((part) => part.rows.length === 0).map((part) => part.ref)
    if (missing.length > 0) throw new UpstreamError(`腾讯分时没有 ${missing.join('、')} 的数据，不拼残缺的表`)
    const latestDay = parts.map((part) => part.day!).reduce((a, b) => (a > b ? a : b))
    const stale = parts.filter((part) => part.day !== latestDay)
    if (stale.length > 0)
      throw new UpstreamError(
        `腾讯分时 ${stale.map((part) => `${part.ref}（${part.day}）`).join('、')} 最近一天不是 ${latestDay}，不拼两天的表`,
      )
    const rows = parts.flatMap((part) => part.rows)
    const latest = Math.max(...rows.map((row) => row.time as number))
    const asOf = Math.min(latest, now())
    return { dataset: CN_INTRADAY.id, asOf, availableAt: now(), source: { provider: 'tencent', fallback: false }, rows }
  }

  return {
    /** 一个品种（ref）某一天（date，不写是最近一个交易日）的分时；不写品种是看板用的那几个指数。参数已由调用方核对过。 */
    query(ref: string | undefined, date?: string): Promise<DatasetTable> {
      if (date !== undefined && !isTradingDay(date, 'cn'))
        return Promise.reject(new UpstreamError(`${date} 不是交易日`))
      const symbol = ref === undefined ? null : parseRef(ref)
      const symbols = symbol ? [symbol] : INTRADAY_DEFAULT
      return cache(`${ref ?? ''}@${date ?? ''}`, marketHours(now()) ? LIVE_TTL : IDLE_TTL, () => load(symbols, date))
    },
  }
}
