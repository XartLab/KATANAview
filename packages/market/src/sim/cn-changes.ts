// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { isTradingDay } from '../rules'
import { CN_CHANGE_TYPES, CN_CHANGES, type CnChangeType } from '../wire/cn/changes'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import type { SimAshareRows } from './ashare-rows'

// 模拟 A 股的盘口异动（#630）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/changes.ts），A 股看板的异动流与浏览器测试拿它当夹具：
// 一天里写死的十条异动，落在模拟 A 股品种上，覆盖成交量类与价格类；只回到了时刻的那几条，最新的在前。
// 日子照真实源：今天是交易日且到了 09:15 是今天，否则是上一个交易日。

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

export const simCnChangesSpecs = (): DatasetSpec[] => [
  describeDataset(CN_CHANGES, {
    refresh: { kind: 'interval', seconds: 30 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnChanges = (dataset: string): boolean => dataset === CN_CHANGES.id

/** 一天的异动：北京时间几点几分几秒、哪只、哪类、涨跌幅（%），成交量类带量（股）。按时刻从早到晚。 */
const EVENTS: readonly {
  at: [number, number, number]
  code: string
  type: CnChangeType
  change: number
  volume?: number
}[] = [
  { at: [9, 24, 50], code: '605990', type: 'auction_up', change: 2.1 },
  { at: [9, 31, 2], code: '309790', type: 'rocket_launch', change: 6.5 },
  { at: [9, 45, 10], code: '605990', type: 'large_buy', change: 4.2, volume: 50_000 },
  { at: [10, 15, 0], code: '605990', type: 'limit_up_seal', change: 10 },
  // 同一只先炸板、再回封（#2236 异动事件源的夹具：涨停 10:15 → 炸板 10:30 → 回封 10:45，浏览器测试拨时钟一段一段喂）。
  { at: [10, 30, 0], code: '605990', type: 'limit_up_open', change: 8.7 },
  { at: [10, 40, 30], code: '689990', type: 'high_dive', change: 3.1 },
  { at: [10, 45, 0], code: '605990', type: 'limit_up_seal', change: 10 },
  { at: [13, 5, 0], code: '004997', type: 'large_sell', change: -3.4, volume: 120_000 },
  { at: [14, 5, 0], code: '004997', type: 'limit_down_seal', change: -5 },
  { at: [14, 30, 0], code: '689990', type: 'limit_up_open', change: 18.2 },
]

const GROUP = new Map(CN_CHANGE_TYPES.map((type) => [type.id, type.group]))

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)

/** 异动是哪个交易日的（同真实源 changes.ts 的 sessionDate）。 */
function sessionDate(now: number): string {
  const local = new Date(now + BEIJING)
  const today = dayOf(now + BEIJING)
  if (isTradingDay(today, 'cn') && local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 15) return today
  let time = Date.parse(`${today}T00:00:00Z`)
  do time -= DAY
  while (!isTradingDay(dayOf(time), 'cn'))
  return dayOf(time)
}

/** 取模拟异动；参数不对抛 invalid_request。 */
export async function querySimCnChanges(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  if (!isSimCnChanges(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_CHANGES.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const types = (parsed.data as { types?: CnChangeType[] }).types
  const now = clock.now()
  const date = sessionDate(now)
  const midnight = Date.parse(`${date}T00:00:00Z`) - BEIJING
  const rows: DatasetRow[] = []
  if (source) {
    for (const event of source.changeEvents(date)) {
      if (event.time > now || (types && !types.includes(event.type))) continue
      rows.unshift({ ...event, group: GROUP.get(event.type)!, volume: null, amount: null, detail: '' })
    }
    const asOf = Math.min(now, midnight + 15 * 3_600_000)
    return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
  }
  for (const event of EVENTS) {
    const time = midnight + ((event.at[0] * 60 + event.at[1]) * 60 + event.at[2]) * 1000
    if (time > now || (types && !types.includes(event.type))) continue
    const instrument = SIM_INSTRUMENTS.find((item) => item.code === event.code)!
    const price = Math.round(instrument.sim.price * (1 + event.change / 100) * 100) / 100
    rows.unshift({
      time,
      symbol: instrument.ref,
      name: instrument.name ?? instrument.code,
      type: event.type,
      group: GROUP.get(event.type)!,
      price,
      changePercent: event.change,
      volume: event.volume ?? null,
      amount: event.volume === undefined ? null : Math.round(event.volume * price * 100) / 100,
      detail: '',
    })
  }
  const asOf = Math.min(now, midnight + 15 * 3_600_000)
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}
