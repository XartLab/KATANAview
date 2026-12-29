// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simBars, simSessionDay } from './sim-market'
import { simCnSnapshotRows } from './cn-snapshot'
import { cnIntradaySignals, CN_HIGH_LOW_DAYS, signalQuoteOf, signalTableRows } from '../cn-intraday-signals'
import {
  cnSpeedRows,
  CN_SPEED_KEEP_MS,
  pushSample,
  sampleOf,
  speedNotOpen,
  speedSlot,
  type MarketSample,
} from '../cn-speed'
import { previousTradingDay } from '../rules'
import type { SimAshareRows } from './ashare-rows'
import { CN_INTRADAY_SIGNALS, CN_SPEED } from '../wire/cn/signals'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的盘中异动聚合与 5 分钟涨速（#2689）：只给开发与测试（决策记录 0009），跟真实源跑同一份纯函数。
// 真实源的涨速缓冲是服务按轮攒的；模拟按「每分钟存一份、一直开着」现算，同样不跨午休与隔夜。
// 前 59 天收盘没按除权调整：写死的几只里只有 004998 在 2026-06-15 除权一次，离它 60 天内新高新低会偏。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const MINUTE = 60_000

export const simCnSignalSpecs = (): DatasetSpec[] => [
  describeDataset(CN_INTRADAY_SIGNALS, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  describeDataset(CN_SPEED, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export const isSimCnSignals = (dataset: string): boolean =>
  dataset === CN_INTRADAY_SIGNALS.id || dataset === CN_SPEED.id

/** 此刻看得到的最后一个交易分钟：盘中是这一分钟，午休、收盘后、非交易日是上一段的末尾。 */
function lastMinute(now: number): number {
  const slot = speedSlot(now)
  if (slot) return Math.floor(slot.at / MINUTE) * MINUTE
  const date = new Date(now + 8 * 3_600_000).toISOString().slice(0, 10)
  return Date.parse(`${previousTradingDay(date, 'cn')}T15:00:00+08:00`)
}

/** 同一分钟里取几次给同一份：几个面板、几条测试车道会同时刷新，一次现算 50–180ms（2026-12-05 实测）。 */
let lastRing: { minute: number; source: SimAshareRows | undefined; ring: MarketSample[] } | null = null

export function simSpeedRing(now: number, source?: SimAshareRows): MarketSample[] {
  const minute = lastMinute(now)
  if (lastRing?.minute !== minute || lastRing.source !== source)
    lastRing = { minute, source, ring: buildRing(minute, source) }
  return lastRing.ring
}

function buildRing(last: number, source?: SimAshareRows): MarketSample[] {
  const times: number[] = []
  for (let at = last - CN_SPEED_KEEP_MS; at <= last; at += MINUTE)
    if (speedSlot(at)?.session === speedSlot(last)?.session) times.push(at)
  const prices = source?.pricesAt(times)
  return times.reduce<MarketSample[]>((ring, at, index) => {
    const sample = prices ? { ...speedSlot(at)!, prices: prices[index]! } : sampleOf(at, simCnSnapshotRows(at))
    return pushSample(ring, sample)
  }, [])
}

/** 前 59 个交易日的模拟收盘（从早到晚，不含今天）。 */
const closesCache = new Map<string, number[]>()
function closesOf(symbol: string, now: number): number[] | null {
  const instrument = SIM_INSTRUMENTS.find((item) => item.ref === symbol)
  const day = instrument && simSessionDay(instrument, now)
  if (!instrument || !day) return null
  // 前 59 天的日线只跟（品种，交易日）有关：记下来，同一天不重算。最多留 6 只 × 几天，超过就清空。
  const key = `${symbol}|${day.dayStart}`
  let closes = closesCache.get(key)
  if (!closes) {
    if (closesCache.size > 64) closesCache.clear()
    closes = simBars(instrument, 'D', { end: day.dayStart - 1, limit: CN_HIGH_LOW_DAYS - 1, now }).map(
      (bar) => bar.close,
    )
    closesCache.set(key, closes)
  }
  return closes
}

export async function querySimCnSignals(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  const definition = dataset === CN_SPEED.id ? CN_SPEED : CN_INTRADAY_SIGNALS
  if (!definition.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
  const now = clock.now()
  const rowsAt = (at: number) => (source ? source.snapshotRows(at) : simCnSnapshotRows(at))
  const table = (rows: DatasetTable['rows'], asOf = now): DatasetTable => ({
    dataset: definition.id,
    asOf,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  })
  if (definition === CN_SPEED) {
    const ring = simSpeedRing(now, source)
    const at = ring.at(-1)?.at ?? now
    const closed = speedNotOpen(at, now)
    if (closed) throw closed
    return table(cnSpeedRows(ring, rowsAt(at), at), at)
  }
  const snapshot = rowsAt(now)
  const quotes = snapshot.flatMap((row) => signalQuoteOf(row) ?? [])
  const closes = source?.priorCloses(now, CN_HIGH_LOW_DAYS - 1) ?? ((symbol: string) => closesOf(symbol, now))
  const { rows } = cnIntradaySignals(quotes, closes, now)
  return table(signalTableRows(rows, new Map(snapshot.map((row) => [String(row.symbol), row]))))
}
