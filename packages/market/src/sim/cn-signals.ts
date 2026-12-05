// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simBars, simSessionDay } from './sim-market'
import { simCnSnapshotRows } from './cn-snapshot'
import { cnIntradaySignals, CN_HIGH_LOW_DAYS, signalQuoteOf, signalTableRows } from '../cn-intraday-signals'
import { cnSpeedRows, CN_SPEED_KEEP_MS, pushSample, sampleOf, type MarketSample } from '../cn-speed'
import { isTradingDay } from '../rules'
import { CN_INTRADAY_SIGNALS, CN_SPEED } from '../wire/cn/signals'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的盘中异动聚合（cn.intradaySignals）与 5 分钟涨速（cn.speed，#2689）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 跟真实源跑同一份纯函数（cn-intraday-signals.ts、cn-speed.ts）：
// - 信号：输入是模拟快照（cn.snapshot）的行，前 59 个交易日的收盘取模拟日线（没有按除权调整：模拟里只有 004998 在 2026-06-15 除权一次，
//   离它 60 个交易日以内那只票的新高新低会偏，真实源用调整后的收盘）。
// - 涨速：真实源是服务按轮存快照攒出来的；模拟按「服务从开盘起一直开着、每分钟存一份」现算：从此刻（不在连续竞价里就取最近一次收市的那一分钟）
//   往回每个交易分钟取一份模拟快照，跨午休、隔夜的不取，所以开盘、午后开盘头 5 分钟同样是「样本不足」。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const MINUTE = 60_000

export const simCnSignalSpecs = (): DatasetSpec[] => [
  describeDataset(CN_INTRADAY_SIGNALS, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  describeDataset(CN_SPEED, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export const isSimCnSignals = (dataset: string): boolean =>
  dataset === CN_INTRADAY_SIGNALS.id || dataset === CN_SPEED.id

/** 这一分钟在不在沪深的连续竞价里（09:30–11:30、13:00–15:00，含两头）。 */
function inSession(time: number): boolean {
  // 北京时间 1991 年以后没有夏令时，固定 UTC+8：直接加 8 小时取字，不走 Intl（往回找最多一万多分钟，Intl 逐分钟换太慢）。
  const local = new Date(time + 8 * 3_600_000).toISOString()
  const date = local.slice(0, 10)
  const clock = local.slice(11, 16)
  if (!isTradingDay(date, 'cn')) return false
  return (clock >= '09:30' && clock <= '11:30') || (clock >= '13:00' && clock <= '15:00')
}

/** 最多往回找几分钟的交易时段：12 天。依据：推导，2026 年最长的休市是春节（2-14 周六到 2-23，rules-cn.ts 的休市表）共 10 个自然日，留两天余量。 */
const LOOKBACK_MINUTES = 12 * 24 * 60

/** 模拟服务存下的快照：从最近一个交易分钟往回、在保留时长里的每个交易分钟一份，从早到晚。 */
/**
 * 同一分钟里取几次给同一份（只看到分钟，同一分钟结果本来就一样）：几个面板、几条测试车道同时刷新时不重算。
 * 依据：实测 2026-12-05，现算一次约 50–180ms（11 份快照 × 6 只的当日合并 K 线），并行跑浏览器测试时服务里会同时来好几次。
 */
let lastRing: { minute: number; ring: MarketSample[] } | null = null

export function simSpeedRing(now: number): MarketSample[] {
  const minute = Math.floor(now / MINUTE)
  if (lastRing?.minute !== minute) lastRing = { minute, ring: buildRing(now) }
  return lastRing.ring
}

function buildRing(now: number): MarketSample[] {
  let at = Math.floor(now / MINUTE) * MINUTE
  for (let step = 0; step < LOOKBACK_MINUTES && !inSession(at); step++) at -= MINUTE
  if (!inSession(at)) return []
  let ring: MarketSample[] = []
  for (let back = at; back >= at - CN_SPEED_KEEP_MS; back -= MINUTE)
    if (inSession(back)) ring = pushSample(ring, sampleOf(back, simCnSnapshotRows(back)))
  return ring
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
): Promise<DatasetTable> {
  const definition = dataset === CN_SPEED.id ? CN_SPEED : CN_INTRADAY_SIGNALS
  if (!definition.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
  const now = clock.now()
  const snapshot = simCnSnapshotRows(now)
  const table = (rows: DatasetTable['rows'], asOf = now): DatasetTable => ({
    dataset: definition.id,
    asOf,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  })
  if (definition === CN_SPEED) {
    const ring = simSpeedRing(now)
    return table(cnSpeedRows(ring, ring.at(-1) ? simCnSnapshotRows(ring.at(-1)!.at) : snapshot), ring.at(-1)?.at ?? now)
  }
  const quotes = snapshot.flatMap((row) => signalQuoteOf(row) ?? [])
  const { rows } = cnIntradaySignals(quotes, (symbol) => closesOf(symbol, now), now)
  return table(signalTableRows(rows, new Map(snapshot.map((row) => [String(row.symbol), row]))))
}
