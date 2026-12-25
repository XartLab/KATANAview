// SPDX-License-Identifier: AGPL-3.0-only
import { nearTrail, type NearPrice } from '../cn-near-limit'
import { CN_NEAR_LIMIT } from '../wire/cn/near-limit'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { simTradeDate } from './cn-pools'
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'

// 模拟的「快要封板的票」（#2453）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。每只票照一条写死的路走，同一时刻取两次逐项相等。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

/** 几条路：第几分钟离涨停还差百分之几，中间按直线走。一直封着、冲上去炸了又封、碰一下就掉、磨在边上、越走越远。 */
const ROUTES: readonly (readonly (readonly [number, number])[])[] = [
  [
    [0, 7],
    [20, 2.4],
    [32, 0],
    [240, 0],
  ],
  [
    [0, 5],
    [40, 0.8],
    [46, 0],
    [70, 1.9],
    [130, 0.6],
    [138, 0],
    [240, 0],
  ],
  [
    [0, 9],
    [90, 1.1],
    [96, 0],
    [100, 2.2],
    [180, 4.5],
    [240, 2.6],
  ],
  [
    [0, 6],
    [60, 1.4],
    [150, 0.7],
    [240, 0.5],
  ],
  [
    [0, 3],
    [15, 1.6],
    [120, 5],
    [240, 8],
  ],
  [
    [0, 0],
    [240, 0],
  ],
]

function gapAt(route: (typeof ROUTES)[number], minute: number): number {
  const next = route.findIndex(([at]) => at >= minute)
  if (next <= 0) return route[0]![1]
  const [[from, a], [to, b]] = [route[next - 1]!, route[next]!]
  return a + ((b - a) * (minute - from)) / (to - from)
}

export const simCnNearLimitSpecs = (): DatasetSpec[] => [
  describeDataset(CN_NEAR_LIMIT, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
]

export const isSimCnNearLimit = (dataset: string): boolean => dataset === CN_NEAR_LIMIT.id

export async function querySimCnNearLimit(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_NEAR_LIMIT.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, parsed.data.date)
  const open = Date.parse(`${date}T09:30:00Z`) - BEIJING
  const wall = Math.floor((now - open) / 60_000)
  const end = Math.max(0, Math.min(240, wall <= 120 ? wall : Math.max(120, wall - 90)))
  const stocks = SIM_INSTRUMENTS.filter(
    (item) => (item.venue === 'XSHG' || item.venue === 'XSHE' || item.venue === 'BJSE') && item.kind !== 'fund',
  )
  const rows = stocks.map((item, index): DatasetRow => {
    const limitPercent = item.board === 'main' ? 10 : item.venue === 'BJSE' ? 30 : 20
    const limitPrice = Math.round(item.sim.price * (100 + limitPercent)) / 100
    const route = ROUTES[index % ROUTES.length]!
    const prices = Array.from({ length: end + 1 }, (_, minute): NearPrice => {
      const gap = gapAt(route, minute)
      return {
        minute,
        price: gap === 0 ? limitPrice : limitPrice / (1 + gap / 100),
        amount: (minute + 1) * (index + 2) * 1_000_000 * (1 + minute / 240),
      }
    })
    const last = prices.at(-1)!
    const trail = nearTrail(prices, limitPrice)
    return {
      symbol: item.ref,
      name: item.name ?? item.code,
      gap: Math.round(gapAt(route, end) * 100) / 100,
      last: Math.round(last.price * 100) / 100,
      high: Math.round(Math.max(...prices.map((point) => point.price)) * 100) / 100,
      limitPrice,
      limitPercent,
      volumeRatio: 1 + index * 0.6,
      amount: last.amount,
      prevStreak: index % 3,
      trail: JSON.stringify(trail),
    }
  })
  const asOf = Math.min(now, open + (end <= 120 ? end : end + 90) * 60_000)
  return { dataset: CN_NEAR_LIMIT.id, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
