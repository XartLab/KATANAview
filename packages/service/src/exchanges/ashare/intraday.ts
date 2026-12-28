// SPDX-License-Identifier: AGPL-3.0-only
// 分时 cn.intraday（#1801，标准定义在 market wire/cn/intraday.ts）：腾讯分时（tencent.ts 的 days，一次给最近 5 个交易日），
// 取最近一个有点的交易日当「今天」，再往前一天当「昨天」，按「HH:MM」对上昨天同一时刻的累计成交额。
// 不写品种时是看板用的五个：上证、深证成指、创业板指、科创 50，和深证综指（两市成交额要沪市综指加深市综指，深证成指只是 500 只成分股的，
// 口径同 boards.ts 的涨跌家数用的综指）。一个品种取不到、或者几个品种最近一天不是同一天，整张就失败，写原因，不拼残缺的表。
// 表按参数缓存（盘中 60 秒、盘后 10 分钟，同全市场快照），几个格子共用一次；腾讯的请求口串行、至少隔 150 毫秒。
// 按日取（#2661，参数 date）：腾讯一次给最近 5 个交易日，要的那天在里面就取那天（「昨天」是它前一天）；不在里面写清上游给到哪几天，
// 不拿别的日子顶。更早的日子读本机存档（day-series.ts 存核心指数的分时），那一层包在适配器外面，不在这里。

import { CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { CN_TURNOVER_PROJECTION } from '@katanaview/market/wire/cn/turnover'
import {
  ashareSumByClock,
  ashareTurnoverProjection,
  hasNativeEngine,
  type AshareCumPoint,
  type AshareTurnoverRow,
} from '@katanaview/data-engine'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { isTradingDay } from '@katanaview/market/rules'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import { marketHours } from './periods.ts'
import { parseRef, refOf, type AshareSymbol } from './symbols.ts'
import { PoolUnavailableError } from './pools.ts'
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
    .sort()

export const intradaySpec = (): DatasetSpec =>
  describeDataset(CN_INTRADAY, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Tencent intraday minutes, latest trading day plus the day before for the turnover comparison (public web data, not an official API)',
    },
  })

export const turnoverProjectionSpec = (): DatasetSpec =>
  describeDataset(CN_TURNOVER_PROJECTION, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Two-market turnover (SSE Composite + SZSE Composite) divided by the median completion share of the previous trading days in the same minute; Tencent intraday gives the last 5 trading days (public web data, not an official API)',
    },
  })

/** 两市 = 上证综指 + 深证综指（同 INTRADAY_DEFAULT 的头尾两只，口径见文件头）。 */
const TWO_MARKETS: readonly AshareSymbol[] = [
  { venue: 'XSHG', code: '000001' },
  { venue: 'XSHE', code: '399106' },
]

const cumOf = (day: TencentDays['days'][number]): AshareCumPoint[] =>
  day.points.flatMap((point) => (point.cumAmount === null ? [] : [{ clock: point.clock, cum: point.cumAmount }]))

/**
 * 两市预测成交：腾讯分时一次给最近 5 个交易日，两只指数按分钟相加，所选那天（不写是最近一个有点的交易日）当「今天」，
 * 更早的几天当节奏，算在 data-engine（ashare/turnover.rs）。所选那天不在这 5 天里就失败，写原因，不拿别的日子顶。
 */
export function turnoverProjectionTable(
  fetched: readonly TencentDays[],
  date: string | undefined,
  now: number,
): DatasetTable {
  const [sh, sz] = fetched
  const byDate = (days: TencentDays) => new Map(days.days.map((day) => [day.date, cumOf(day)]))
  const shDays = byDate(sh!)
  const szDays = byDate(sz!)
  // 两市各自最近一个有点的交易日要是同一天（照 createIntraday.load 的核对）：沪市已经有今天、深市还停在昨天时，
  // 取两边都有的日子会悄悄退回昨天还报 ok（#2741 Codex P2），所以不一致就报还没就绪，不回退。
  const latestOf = (days: ReadonlyMap<string, AshareCumPoint[]>) =>
    [...days]
      .filter(([, points]) => points.length > 0)
      .map(([day]) => day)
      .sort()
      .at(-1)
  const shLatest = latestOf(shDays)
  const szLatest = latestOf(szDays)
  if (date === undefined && shLatest !== szLatest)
    throw new PoolUnavailableError(
      'not_ready',
      `腾讯分时沪市最新是 ${shLatest ?? '无'}、深市是 ${szLatest ?? '无'}，两市还没对齐，不拿更早的一天顶`,
    )
  const wanted = date ?? shLatest
  const shToday = wanted === undefined ? undefined : shDays.get(wanted)
  const szToday = wanted === undefined ? undefined : szDays.get(wanted)
  if (!wanted || !shToday?.length || !szToday?.length) {
    if (wanted && (shToday?.length || szToday?.length))
      throw new PoolUnavailableError('not_ready', `腾讯分时 ${wanted} 只有一个市场有分时，两市还没对齐`)
    if (!wanted) throw new UpstreamError('腾讯分时一天都没给')
    // 不是取坏了，再问也没有：不让界面写「多少秒后重试」。
    throw new PoolUnavailableError('source_unsupported', `腾讯分时只给最近 5 个交易日，没有 ${wanted} 的两市分时`)
  }
  const days = [...shDays.keys()]
    .filter((day) => szDays.has(day))
    .map((day) => ({ date: day, points: ashareSumByClock(shDays.get(day)!, szDays.get(day)!) }))
  const today = days.find((day) => day.date === wanted)!
  const rows = turnoverRowsOf(wanted, ashareTurnoverProjection(today, days))
  const last = rows.at(-1)?.time
  const asOf = Math.min(typeof last === 'number' ? last : now, now)
  return {
    dataset: CN_TURNOVER_PROJECTION.id,
    asOf,
    availableAt: now,
    source: { provider: 'tencent', fallback: false },
    rows,
  }
}

/** 引擎给的每分钟一行换成数据集的行（补上那一分钟的时刻）。 */
export function turnoverRowsOf(date: string, rows: readonly AshareTurnoverRow[]): DatasetRow[] {
  return rows.map((row) => ({
    time: Date.parse(`${date}T${row.clock}:00Z`) - BEIJING,
    clock: row.clock,
    cumAmount: row.cumAmount,
    ratio: row.ratio ?? null,
    projected: row.projected ?? null,
    profileDays: row.profileDays,
    status: row.status,
    prevTotal: row.prevTotal ?? null,
  }))
}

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
    /** 两市预测成交；date 不写是最近一个有分时的交易日。 */
    projection(date: string | undefined): Promise<DatasetTable> {
      if (!hasNativeEngine())
        return Promise.reject(new UpstreamError('预测成交要本机的数据引擎（data-engine 原生模块），这台机器上没有编'))
      return cache(`projection:${date ?? ''}`, marketHours(now()) ? LIVE_TTL : IDLE_TTL, async () =>
        turnoverProjectionTable(
          await Promise.all(TWO_MARKETS.map((symbol) => options.tencent.days(symbol))),
          date,
          now(),
        ),
      )
    },
    query(ref: string | undefined, date?: string): Promise<DatasetTable> {
      if (date !== undefined && !isTradingDay(date, 'cn'))
        return Promise.reject(new UpstreamError(`${date} 不是交易日`))
      const symbol = ref === undefined ? null : parseRef(ref)
      const symbols = symbol ? [symbol] : INTRADAY_DEFAULT
      return cache(`${ref ?? ''}@${date ?? ''}`, marketHours(now()) ? LIVE_TTL : IDLE_TTL, () => load(symbols, date))
    },
  }
}
