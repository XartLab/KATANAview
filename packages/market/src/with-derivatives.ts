// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed, Liquidation } from '@katanaview/chart/datafeed'
import { parseSymbolRef } from './catalog'
import { frameMs, parseFrame } from './frames'
import { bucketEnd, bucketRule, bucketStart, type BucketRule } from './resample'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, OPEN_INTEREST_PERIODS, type OpenInterestPeriod } from './wire/crypto'
import type { DatasetTable } from './wire/dataset'

// 把永续的衍生品维度（持仓量、资金费率、强平）对到 K 线上（#1995 M5）：图表的指标只读柱上的字段（Bar.openInterest 等），
// 这一层在数据源之外按时间对上去，数据来自数据集 crypto.openInterest、crypto.funding 与数据源自己的强平（getLiquidations）。
// 没有的不写（不拿 0、不拿上一根冒充）：现货、数据源没有这个数据集、取不到都原样返回柱，指标在那些位置是空的。
//
// 对法：
// - 持仓量：取柱结束（含）之前最近的一个取样点；这个点比「一个取样周期与一根柱的较大者」还老就不用（历史只有一段，
//   更早的柱留空，不把窗口最早那个点铺到前面去）。取样周期选原生周期里不长于柱长的最大那个（柱比 5 分钟短就用 5 分钟）。
// - 资金费率：取柱结束（含）之前最近一次已结算的费率，阶梯延续；老过 MAX_FUNDING_AGE_MS 的不用。
// - 强平：按柱的桶规则（同 K 线合成）把强平数量加到那根柱，多头被强平（sell）进 liqLong，空头被强平（buy）进 liqShort；没有强平的柱不写。

/**
 * 资金费率延续多久：结算间隔最长 8 小时（币安、OKX 的常规间隔；OKX 文档写间隔可能缩短到 1 小时，没有更长的），
 * 取 3 个 8 小时：错过两期结算（接口取不到）也不把旧费率铺过去。
 * 待定：这个值是推导，没有实测；按各品种实际结算间隔算还是保持固定，由测量票 #2008 定。
 */
export const MAX_FUNDING_AGE_MS = 24 * 3_600_000

/**
 * 实时那一根的衍生品数据多久刷新一次：持仓量最短的取样周期是 5 分钟（币安 openInterestHist 的 5m、OKX rubik 的 5m），
 * 每分钟问一次，新取样点出来后最多晚一分钟；请求量远低于两家的限频（币安该接口 1000 次 / 5 分钟 / IP，OKX 10 次 / 2 秒 / 品种；2026-11-15 读文档）。
 * 待定：这是按限频推导的，没有实测请求量与滞后，测量票 #2008。
 */
export const DERIVATIVES_REFRESH_MS = 60_000

type Query = (dataset: string, params: Record<string, unknown>, signal: AbortSignal) => Promise<DatasetTable>

/** 要对哪几类：图上没有用到的那类不取（不白占接口，也不白订强平流）。 */
export type Wanted = { openInterest: boolean; funding: boolean; liquidations: boolean }

type Sample = { time: number; value: number }
type Funding = { time: number; rate: number }

const PERIOD_MS: Readonly<Record<OpenInterestPeriod, number>> = {
  M5: 300_000,
  M15: 900_000,
  M30: 1_800_000,
  H1: 3_600_000,
  H2: 7_200_000,
  H4: 14_400_000,
}

/** 取样周期：不长于柱长的最大原生周期；柱比最短的还短就用最短的。 */
export function pickPeriod(barMs: number): OpenInterestPeriod {
  let best: OpenInterestPeriod = OPEN_INTEREST_PERIODS[0]
  for (const period of OPEN_INTEREST_PERIODS) if (PERIOD_MS[period] <= barMs) best = period
  return best
}

const isPerp = (symbol: string): boolean => parseSymbolRef(symbol).code.endsWith('.P')

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 最后一个 time ≤ at 的下标（升序数组）；没有是 -1。 */
function lastAtOrBefore(times: readonly { time: number }[], at: number): number {
  let low = 0
  let high = times.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (times[mid]!.time <= at) {
      found = mid
      low = mid + 1
    } else high = mid - 1
  }
  return found
}

/** 一笔强平记到它那根柱的多空合计里：sell 是多头被强平（Liquidation 的约定），buy 是空头。历史与实时两条路径共用这一处。 */
function accumulate(sums: Map<number, { long: number; short: number }>, rule: BucketRule, item: Liquidation): void {
  const key = bucketStart(item.time, rule)
  const sum = sums.get(key) ?? { long: 0, short: 0 }
  if (item.side === 'sell') sum.long += item.amount
  else sum.short += item.amount
  sums.set(key, sum)
}

/** 把已取到的三类数据对到柱上，返回新数组（不改传进来的柱）。 */
export function attachDerivatives(
  bars: readonly Bar[],
  interval: string,
  data: { openInterest: readonly Sample[]; funding: readonly Funding[]; liquidations: readonly Liquidation[] },
  period: OpenInterestPeriod,
  /** 现在（毫秒）：还没收完的那一根按「到现在」算，不然刚开的新柱永远等不到它的取样点。不给就不截。 */
  now = Number.POSITIVE_INFINITY,
): Bar[] {
  const frame = parseFrame(interval)
  const rule: BucketRule | null = frame ? bucketRule(frame) : null
  const liquidated = new Map<number, { long: number; short: number }>()
  if (rule) for (const item of data.liquidations) accumulate(liquidated, rule, item)
  return bars.map((bar) => {
    const end = rule ? bucketEnd(bar.time, rule) : bar.time + (frameMs(interval) ?? 0)
    const next: Bar = { ...bar }
    // 持仓量取样点的时间是它那一段的结束（币安 openInterestHist 的 timestamp，2026-11-15 读文档）：只取结束在柱结束之前（含）的，
    // 不让一根柱看到它之后才结束的取样；最近的那一段没有记录（没成交的段不返回）就留空，不把更早的值铺过来。
    const ref = Math.min(end, now)
    const oi = data.openInterest[lastAtOrBefore(data.openInterest, ref)]
    if (oi && ref - oi.time < PERIOD_MS[period]) next.openInterest = oi.value
    const funding = data.funding[lastAtOrBefore(data.funding, end)]
    if (funding && end - funding.time <= MAX_FUNDING_AGE_MS) next.fundingRate = funding.rate
    const sums = liquidated.get(bar.time)
    if (sums) {
      if (sums.long > 0) next.liqLong = sums.long
      if (sums.short > 0) next.liqShort = sums.short
    }
    return next
  })
}

const rowsOf = (table: DatasetTable, valueOf: (row: DatasetTable['rows'][number]) => number | null): Sample[] =>
  table.rows
    .flatMap((row) => {
      const time = numberOf(row.time)
      const value = valueOf(row)
      return time === null || value === null ? [] : [{ time, value }]
    })
    .sort((a, b) => a.time - b.time)

/**
 * 给数据源的 Datafeed 套上衍生品对齐：getBars 与 subscribeBars 交出的柱带上 openInterest、fundingRate、liqLong、liqShort（有的才带）。
 * query 是数据源的 query（能力 query）；没有它（或不是永续）就原样返回 feed。取数据集失败时那一类留空、柱照常给，
 * 不让一个附加数据把整张图拖垮；onError 收到原因（给日志，不进界面）。
 */
export function withDerivatives(
  feed: Datafeed,
  query: Query | undefined,
  options: { onError?: (what: string, error: unknown) => void; refreshMs?: number; want?: Partial<Wanted> } = {},
): Datafeed {
  const want: Wanted = { openInterest: true, funding: true, liquidations: true, ...options.want }
  if (!query || !(want.openInterest || want.funding || want.liquidations)) return feed
  const refreshMs = options.refreshMs ?? DERIVATIVES_REFRESH_MS

  async function load(symbol: string, interval: string, from: number, to: number, signal: AbortSignal) {
    const barMs = frameMs(interval) ?? 86_400_000
    const period = pickPeriod(barMs)
    const guard = <T>(what: string, run: Promise<T>, empty: T): Promise<T> =>
      run.catch((error: unknown) => {
        if (!signal.aborted) options.onError?.(what, error)
        return empty
      })
    const [oiTable, fundingTable, liquidations] = await Promise.all([
      want.openInterest
        ? guard(
            'openInterest',
            query!(CRYPTO_OPEN_INTEREST.id, { symbol, period, from: from - 2 * PERIOD_MS[period], to }, signal),
            null,
          )
        : Promise.resolve(null),
      want.funding
        ? guard('funding', query!(CRYPTO_FUNDING.id, { symbol, from: from - MAX_FUNDING_AGE_MS, to }, signal), null)
        : Promise.resolve(null),
      guard(
        'liquidations',
        feed.getLiquidations && want.liquidations
          ? feed.getLiquidations({ symbol, start: from, end: to, limit: 5000, signal })
          : Promise.resolve([] as Liquidation[]),
        [] as Liquidation[],
      ),
    ])
    return {
      period,
      openInterest: oiTable ? rowsOf(oiTable, (row) => numberOf(row.openInterest)) : [],
      funding: fundingTable
        ? rowsOf(fundingTable, (row) => (row.settled === false ? null : numberOf(row.fundingRate))).map(
            ({ time, value }) => ({ time, rate: value }),
          )
        : [],
      liquidations,
    }
  }

  // 历史最后一根上的值：实时那一根在第一次刷新回来之前沿用它，免得实时柱一替换，图上最后一个点就没了。
  const carry = new Map<string, Pick<Bar, 'openInterest' | 'fundingRate'>>()

  return {
    ...feed,
    async getBars(request) {
      const bars = await feed.getBars(request)
      if (bars.length === 0 || !isPerp(request.symbol)) return bars
      const last = bars[bars.length - 1]!
      const frame = parseFrame(request.interval)
      const to = frame ? bucketEnd(last.time, bucketRule(frame)) : last.time + (frameMs(request.interval) ?? 0)
      const data = await load(request.symbol, request.interval, bars[0]!.time, to, request.signal)
      const attached = attachDerivatives(bars, request.interval, data, data.period, Date.now())
      const tail = attached[attached.length - 1]!
      carry.set(`${request.symbol}|${request.interval}`, {
        ...(tail.openInterest === undefined ? {} : { openInterest: tail.openInterest }),
        ...(tail.fundingRate === undefined ? {} : { fundingRate: tail.fundingRate }),
      })
      return attached
    },
    subscribeBars(request, onBar, onStatus, onResetCacheNeeded) {
      if (!isPerp(request.symbol)) return feed.subscribeBars(request, onBar, onStatus, onResetCacheNeeded)
      const abort = new AbortController()
      let latest: Awaited<ReturnType<typeof load>> | null = null
      // 实时强平：订阅就让数据源开始收（币安、OKX 没人订阅就不收，没有历史），收到的按柱累加；同一笔（id）只算一次，
      // 因为 refresh 取回的最近强平里也有它。
      const sums = new Map<number, { long: number; short: number }>()
      const counted = new Set<string>()
      const frame = parseFrame(request.interval)
      const rule = frame ? bucketRule(frame) : null
      const count = (items: readonly Liquidation[]) => {
        if (!rule) return
        for (const item of items) {
          if (counted.has(item.id)) continue
          counted.add(item.id)
          accumulate(sums, rule, item)
        }
      }
      const refresh = async () => {
        const now = Date.now()
        // 实时那一根只要最近的：持仓量往前多取几个取样点、资金费率往前取一个最长间隔，强平从最近一小时起。
        latest = await load(request.symbol, request.interval, now - 3_600_000, now, abort.signal)
        count(latest.liquidations)
      }
      void refresh().catch(() => {})
      const timer = setInterval(() => void refresh().catch(() => {}), refreshMs)
      const stopLiquidations = want.liquidations
        ? feed.subscribeLiquidations?.({ symbol: request.symbol }, count)
        : undefined
      const stop = feed.subscribeBars(
        request,
        (bar) => {
          const sum = sums.get(bar.time)
          const attached = latest
            ? attachDerivatives([bar], request.interval, { ...latest, liquidations: [] }, latest.period, Date.now())[0]!
            : { ...bar, ...carry.get(`${request.symbol}|${request.interval}`) }
          onBar(
            sum
              ? {
                  ...attached,
                  ...(sum.long > 0 ? { liqLong: sum.long } : {}),
                  ...(sum.short > 0 ? { liqShort: sum.short } : {}),
                }
              : attached,
          )
        },
        onStatus,
        onResetCacheNeeded,
      )
      return () => {
        abort.abort()
        clearInterval(timer)
        stopLiquidations?.()
        stop()
      }
    },
  }
}
