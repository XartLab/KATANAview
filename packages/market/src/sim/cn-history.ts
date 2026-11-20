// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { simTradeDate } from './cn-pools'
import { previousTradingDay } from '../rules'
import { CN_HISTORY_DATASETS } from '../wire/cn/history'
import { CN_FUND_FLOW } from '../wire/cn/flows'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的盘面补齐数据（#2167）：区间涨跌、RPS、百日新高、板块成分、情绪走势，外加板块资金流向（板块成分工具要它列新浪板块）。
// 只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。和真实源同样的编号与字段（market wire/cn/history.ts）：
// 数全是由（交易日、品种种子）算出来的固定值，同一天取两次逐项相等；名字用英文（这个文件不进翻译）。
// 故意留的形状（给界面测试用）：RPS 里有一只票 rps250 是 null（上市不满一年）；情绪走势里中间有一天什么都没存（各列 null、missing 写原因），横轴不少那一天。

const PROVIDER = 'sim'
const DAY = 86_400_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const DEFINITIONS = [...CN_HISTORY_DATASETS, CN_FUND_FLOW]

export const simCnHistorySpecs = (): DatasetSpec[] =>
  DEFINITIONS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnHistory = (dataset: string): boolean => DEFINITIONS.some((definition) => definition.id === dataset)

/** 模拟 A 股股票（有板块的人民币品种）。 */
const stocks = () => SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

/** 模拟的新浪板块：行业、概念各两个，代码与名字写死（真实的是 new_blhy、gn_rzrq 这种）。 */
const BOARDS = {
  industry: [
    { code: 'new_sim1', name: 'Sim industry one', change: 1.2 },
    { code: 'new_sim2', name: 'Sim industry two', change: -0.8 },
  ],
  concept: [
    { code: 'gn_sim1', name: 'Sim concept one', change: 2.4 },
    { code: 'gn_sim2', name: 'Sim concept two', change: -1.6 },
  ],
} as const

function fundFlow(type: 'industry' | 'concept'): DatasetRow[] {
  const leader = stocks()[0]
  return BOARDS[type].map((board, index) => ({
    rank: index + 1,
    code: board.code,
    name: board.name,
    changePercent: board.change,
    inflow: 6e9,
    outflow: 5e9,
    netInflow: 1e9 - index * 2e9,
    netRatio: 2.5,
    leader: leader?.name ?? null,
    leaderSymbol: leader?.ref ?? null,
    leaderChangePercent: 5,
  }))
}

/** 每只模拟股票在 date 这天、窗口 days 天的区间涨幅（%，−20 到 +20 的固定值）。 */
const periodChange = (seed: number, days: number, date: string) =>
  round((((seed * 31 + days * 17 + dayIndex(date) * 7) % 4001) - 2000) / 100)

function periodRank(date: string, days: number, now: number): DatasetRow[] {
  const startDate = windowStart(date, days)
  return stocks()
    .map((instrument) => {
      const quote = simQuote(instrument, now)
      return {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board ?? null,
        last: quote?.last ?? null,
        changePercent: periodChange(instrument.sim.seed, days, date),
        amount: (instrument.sim.seed % 50) * 1e8 + 1e9,
        startDate,
        endDate: date,
      }
    })
    .sort((a, b) => b.changePercent - a.changePercent)
    .map((row, index) => ({ ...row, rank: index + 1 }))
}

function windowStart(date: string, days: number): string {
  let at = date
  for (let step = 1; step < days; step++) at = previousTradingDay(at, 'cn')
  return at
}

/**
 * RPS：写死的表，按品种次序取（界面测试要有的票过线、有的不过、有的昨天不过今天过）；第二只票 rps250 是 null（上市不满一年）。
 * 阈值 87 下：第 1、3、5、6 只有至少一条线过；第 1 只三线都过；第 4 只是昨天只有两线、今天三线（新入池，need=3）。
 */
const RPS_TABLE = [
  { now: [95, 92, 90], before: [95, 92, 90] },
  { now: [60, 80, null], before: [60, 80, null] },
  { now: [88, 40, 50], before: [70, 40, 50] },
  { now: [91, 89, 88], before: [91, 89, 80] },
  { now: [30, 70, 20], before: [30, 70, 20] },
  { now: [75, 91, 92], before: [75, 91, 92] },
] as const

function rps(date: string): DatasetRow[] {
  return stocks().map((instrument, index) => {
    const row = RPS_TABLE[index % RPS_TABLE.length]!
    const seed = instrument.sim.seed
    return {
      symbol: instrument.ref,
      name: instrument.name ?? instrument.code,
      board: instrument.board ?? null,
      st: false,
      last: round(10 + (seed % 90)),
      rps50: row.now[0],
      rps120: row.now[1],
      rps250: row.now[2],
      prevRps50: row.before[0],
      prevRps120: row.before[1],
      prevRps250: row.before[2],
      pricePosition: round(60 + (seed % 40)),
      endDate: date,
    }
  })
}

function newHigh(date: string): DatasetRow[] {
  return stocks()
    .filter((instrument) => (instrument.sim.seed + dayIndex(date)) % 3 === 0)
    .map((instrument) => ({
      symbol: instrument.ref,
      name: instrument.name ?? instrument.code,
      board: instrument.board ?? null,
      last: round(10 + (instrument.sim.seed % 90)),
      changePercent: round((instrument.sim.seed % 11) - 3),
      amount: (instrument.sim.seed % 50) * 1e8 + 1e9,
      endDate: date,
    }))
    .sort((a, b) => b.changePercent - a.changePercent)
}

/** 板块成分：模拟股票按板块代码分——第一个板块放前半、第二个放后半；涨停标记是涨幅 ≥ 9.9 的那只。 */
function boardMembers(board: string, now: number): DatasetRow[] {
  const known = [...BOARDS.industry, ...BOARDS.concept]
  const hit = known.find((item) => item.code === board || item.name === board)
  if (!hit)
    throw new WireError('source_error', `模拟行情没有板块 ${board}`, { code: 'not_ready', text: `没有板块 ${board}` })
  const all = stocks()
  const half = Math.ceil(all.length / 2)
  const first = hit.code.endsWith('1')
  return (first ? all.slice(0, half) : all.slice(half))
    .map((instrument) => {
      const quote = simQuote(instrument, now)
      const change = round(((instrument.sim.seed * 7) % 2100) / 100 - 5)
      return {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        last: quote?.last ?? null,
        changePercent: change,
        amount: (instrument.sim.seed % 50) * 1e8 + 1e9,
        turnoverRate: round(1 + (instrument.sim.seed % 97) / 10),
        marketCap: Math.round((quote?.last ?? 10) * 2e9),
        floatMarketCap: Math.round((quote?.last ?? 10) * 1e9),
        limitUp: change >= 9.9,
      }
    })
    .sort((a, b) => b.changePercent - a.changePercent)
    .map((row, index) => ({ ...row, rank: index + 1 }))
}

/** 情绪走势：最近 days 个交易日（含终点），从早到晚；倒数第二天（days ≥ 3 时）什么都没存。 */
function sentimentHistory(end: string, days: number): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  return dates.map((date, index): DatasetRow => {
    const gap = days >= 3 && index === dates.length - 2
    const n = dayIndex(date)
    const limitUp = 20 + ((n * 7) % 40)
    const broken = 8 + ((n * 3) % 15)
    const rising = 1500 + ((n * 131) % 2500)
    const falling = 5000 - rising - 150
    const row: DatasetRow = {
      date,
      limitUp: gap ? null : limitUp,
      limitDown: gap ? null : (n * 5) % 12,
      broken: gap ? null : broken,
      sealRate: gap ? null : round((limitUp / (limitUp + broken)) * 100),
      maxStreak: gap ? null : 2 + (n % 6),
      tier2Plus: gap ? null : 3 + (n % 9),
      promote1to2: gap ? null : round(10 + (n % 30)),
      promote2to3: gap ? null : round(20 + (n % 40)),
      promote3plus: gap ? null : round(30 + (n % 40)),
      prevLimitUpChange: gap ? null : round(((n * 11) % 900) / 100 - 3),
      prevLimitUpRedRate: gap ? null : round(30 + (n % 50)),
      rising: gap ? null : rising,
      unchanged: gap ? null : 150,
      falling: gap ? null : falling,
      risingShare: gap ? null : round((rising / (rising + falling + 150)) * 100),
      amount: gap ? null : 1.1e12 + (n % 10) * 5e10,
      newHigh100: gap ? null : 20 + ((n * 17) % 100),
      missing: gap ? 'No archive for this day (simulated gap)' : null,
    }
    return row
  })
}

/** 取一张模拟数据集；参数不对抛 invalid_request。 */
export async function querySimCnHistory(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = DEFINITIONS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const input = parsed.data as { date?: string; days?: string | number; board?: string; type?: 'industry' | 'concept' }
  let rows: DatasetRow[]
  let asOf = now
  switch (dataset) {
    case 'cn.fundFlow':
      rows = fundFlow(input.type ?? 'industry')
      break
    case 'cn.boardMembers':
      rows = input.board ? boardMembers(input.board, now) : []
      break
    case 'cn.sentimentHistory': {
      const end = simTradeDate(now, undefined)
      rows = sentimentHistory(end, typeof input.days === 'number' ? input.days : 30)
      break
    }
    default: {
      const date = simTradeDate(now, input.date)
      asOf = Math.min(now, Date.parse(`${date}T07:00:00Z`))
      rows =
        dataset === 'cn.periodRank'
          ? periodRank(date, Number(input.days), now)
          : dataset === 'cn.rps'
            ? rps(date)
            : newHigh(date)
    }
  }
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
