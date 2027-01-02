// SPDX-License-Identifier: AGPL-3.0-only
// 本机日线湖当日 K 的备用（#2499）：服务自己存的全市场日线（day-bars.ts，不复权，量是股），只给日、周、月线。
// 它只盖得住「从最新一天往回、中间一个交易日不缺」的那一段：要的更早、或这只票没有存（指数、ETF），就说给不了让下一家来，
// 不回空数组（空数组图表当作「没有更早的了」）。没有实时；显示的最后一天就是存下的最后一天。

import { isTradingDay } from '@katanaview/market/rules'
import { combineBars } from '@katanaview/market/resample'
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { textOf, type Message } from '@katanaview/market/wire/message'
import { WireError, type Reason } from '@katanaview/market/wire/protocol'
import type { DayBarsStore, SymbolDay } from './day-bars.ts'
import { dailyBarTime, dayTime, isoDate, periodOf } from './periods.ts'
import type { AshareProvider } from './routing.ts'
import { parseRef, refOf } from './symbols.ts'

export const LOCAL_DAYS_PROVIDER_ID = 'local-days'

const INTERVALS: readonly string[] = ['D', 'W', 'MN']
const DAY = 86_400_000
/** 多久重看一次湖里有哪些天（能不能用靠它）。 */
const LOOK_MS = 60_000
/** 记着几只票读出来的日线。 */
const CACHED = 100

const NAME: Message = /*i18n*/ { id: 'service.ashare.localDays.name', message: '本机日线' }
const EMPTY: Message = /*i18n*/ { id: 'service.ashare.localDays.empty', message: '本机还没有存下日线' }

/** 离 from 最近的上一个交易日；missing 里记着的休市日不算。 */
function previousDay(from: string, missing: Readonly<Record<string, string>>): string {
  let at = dayTime(from)
  for (let guard = 0; guard < 60; guard++) {
    at -= DAY
    const date = isoDate(at)
    if (isTradingDay(date, 'cn') && missing[date] === undefined) return date
  }
  return isoDate(at)
}

/** 从最新一天往回连续存着的那一段从哪天起。days 从早到晚。 */
export function runStart(days: readonly string[], missing: Readonly<Record<string, string>>): string {
  const have = new Set(days)
  let start = days.at(-1)!
  while (have.has(previousDay(start, missing))) start = previousDay(start, missing)
  return start
}

export type LocalDaysOptions = {
  store: DayBarsStore
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export function createLocalDays(options: LocalDaysOptions): AshareProvider {
  const { store } = options
  const now = options.now ?? Date.now
  const listeners = new Set<() => void>()
  let latest: string | null = null
  let lookedAt = -Infinity
  const cache = new Map<string, { stamp: string; rows: SymbolDay[] }>()
  const lastDays = new Map<string, string>()

  async function look(): Promise<string[]> {
    const days = await store.days()
    const before = latest
    latest = days.at(-1) ?? null
    if ((before === null) !== (latest === null)) for (const listener of listeners) listener()
    return days
  }

  function unavailable(): Reason | null {
    if (now() - lookedAt >= LOOK_MS) {
      lookedAt = now()
      look().catch((error: unknown) => options.log?.('本机日线：湖读不了', error))
    }
    return latest === null ? { code: 'not_configured', text: EMPTY } : null
  }

  async function rowsOf(ref: string, days: readonly string[]): Promise<SymbolDay[]> {
    const version = await store.version()
    const stamp = `${days.length}:${days[0]}:${days.at(-1)}:${version}`
    const hit = cache.get(ref)
    const rows = hit?.stamp === stamp ? hit.rows : await store.readSymbol(ref)
    cache.delete(ref)
    cache.set(ref, { stamp, rows })
    if (cache.size > CACHED) cache.delete(cache.keys().next().value!)
    return rows
  }

  const cannot = (text: Message) => new WireError('source_error', textOf(text), { code: 'error', text })

  async function getBars(request: BarsRequest): Promise<Bar[]> {
    const period = periodOf(request.interval)
    if (!INTERVALS.includes(request.interval) || period?.kind !== 'daily')
      throw new WireError('unsupported', `本机日线没有这个周期：${request.interval}`)
    const symbol = parseRef(request.symbol)
    if (!symbol) throw new WireError('invalid_request', `不是 A 股的品种：${request.symbol}`)
    const days = await look()
    if (days.length === 0) throw cannot(EMPTY)
    const missing = await store.missing()
    const from = runStart(days, missing)
    const rows = (await rowsOf(refOf(symbol), days)).filter((row) => row.date >= from)

    const groups = new Map<number, Bar[]>()
    for (const { date, open, high, low, close, volume } of rows) {
      const time = dailyBarTime(period.unit, date)
      const bar = { time: dayTime(date), open, high, low, close, volume }
      const group = groups.get(time)
      if (group) group.push(bar)
      else groups.set(time, [bar])
    }
    // 头一周 / 月在存档开头被截掉一半的，合出来的开高低量是错的：不给。
    if (
      period.unit !== 'day' &&
      dailyBarTime(period.unit, previousDay(from, missing)) === dailyBarTime(period.unit, from)
    )
      groups.delete(dailyBarTime(period.unit, from))
    const bars = [...groups]
      .map(([time, group]) => combineBars(time, group as [Bar, ...Bar[]]))
      .filter(
        (bar) =>
          (request.start === undefined || bar.time >= request.start) &&
          (request.end === undefined || bar.time <= request.end),
      )
      .slice(-Math.max(0, request.limit))

    const short = request.start !== undefined && request.start <= dayTime(previousDay(from, missing))
    if (bars.length === 0 || short)
      throw cannot(
        /*i18n*/ {
          id: 'service.ashare.localDays.reach',
          message: '本机日线只有 {from} 到 {to} 的股票数据，要的这一段给不了',
          values: { from, to: days.at(-1)! },
        },
      )
    const last = rows.at(-1)!.date
    if (last > (lastDays.get(request.symbol) ?? '')) lastDays.set(request.symbol, last)
    return bars
  }

  return {
    id: LOCAL_DAYS_PROVIDER_ID,
    name: NAME,
    provides: ['bars.daily'],
    intervals: INTERVALS,
    auto: true,
    offline: { through: (symbol) => lastDays.get(symbol) ?? latest },
    unavailable,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    open: () => ({
      feed: {
        getBars,
        // 只有手动选了它才订到这里：没有实时，如实报断开。
        subscribeBars: (request, _onBar, onStatus) => {
          onStatus?.(
            false,
            textOf(
              latest === null
                ? EMPTY
                : /*i18n*/ {
                    id: 'service.ashare.localDays.offline',
                    message: '本机日线没有实时行情，数据停在 {date}',
                    values: { date: lastDays.get(request.symbol) ?? latest },
                  },
            ),
          )
          return () => {}
        },
      },
    }),
  }
}
