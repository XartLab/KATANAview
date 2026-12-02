// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { simTradeDate } from './cn-pools'
import { simBoardRows } from './cn-boards'
import { previousTradingDay } from '../rules'
import { CN_HISTORY_DATASETS } from '../wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的盘面补齐数据（#2167）：区间涨跌、RPS、百日新高、板块成分、情绪走势。板块成分认的板块就是模拟板块排行与资金流向（cn-boards.ts）里的那批，点哪一行都查得到。
// 只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。和真实源同样的编号与字段（market wire/cn/history.ts）：
// 数全是由（交易日、品种种子）算出来的固定值，同一天取两次逐项相等；名字用英文（这个文件不进翻译）。
// 故意留的形状（给界面测试用）：RPS 里有一只票 rps250 是 null（上市不满一年）；情绪走势里中间有一天什么都没存（各列 null、missing 写原因），横轴不少那一天。

const PROVIDER = 'sim'
const DAY = 86_400_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const DEFINITIONS = CN_HISTORY_DATASETS

export const simCnHistorySpecs = (): DatasetSpec[] =>
  DEFINITIONS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnHistory = (dataset: string): boolean => DEFINITIONS.some((definition) => definition.id === dataset)

/** 模拟 A 股股票（有板块的人民币品种）。 */
const stocks = () => SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board)

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits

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

/** 板块成分：认模拟板块排行里的板块（代码或名字，行业与概念都认），模拟股票按板块代码末位分——奇数的放前半、偶数的放后半（排名每天转，按代码分才稳）；涨停标记是涨幅 ≥ 9.9 的那只。 */
function boardMembers(board: string, now: number): DatasetRow[] {
  const date = simTradeDate(now, undefined)
  const known = [...simBoardRows('industry', date), ...simBoardRows('concept', date)]
  const hit = known.find((item) => item.code === board || item.name === board)
  // 不认识的板块是请求不对，同真实源（board-members.ts）。
  if (!hit) throw new WireError('invalid_request', `模拟行情没有板块 ${board}`)
  const all = stocks()
  const half = Math.ceil(all.length / 2)
  const first = Number(String(hit.code).slice(-1)) % 2 === 1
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

/** 各市场在模拟全 A 里的份额（只管把数摊开，不是真实占比）：主板、创业板、科创板、北交所加起来是 1；沪 = 主板的一半多 + 科创，深 = 主板其余 + 创业板。 */
const MARKET_SHARE: Record<string, number> = {
  all: 1,
  main: 0.5,
  chinext: 0.27,
  star: 0.18,
  bse: 0.05,
  sh: 0.5 * 0.55 + 0.18,
  sz: 0.5 * 0.45 + 0.27,
}
/** 模拟的投机分最少要这么多触板（同真实源，TSP 区间下限 5）。 */
const SIM_MIN_TOUCHED = 5

/** 情绪走势：最近 days 个交易日（含终点），从早到晚；倒数第二天（days ≥ 3 时）什么都没存。market 是份额缩小的同一批数，小市场会出现「样本太少」。 */
function sentimentHistory(end: string, days: number, market: string): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  const share = MARKET_SHARE[market] ?? 1
  const scaled = (value: number) => Math.round(value * share)
  return dates.map((date, index): DatasetRow => {
    const gap = days >= 3 && index === dates.length - 2
    const n = dayIndex(date)
    const limitUp = scaled(20 + ((n * 7) % 40))
    const broken = scaled(8 + ((n * 3) % 15))
    const rising = scaled(1500 + ((n * 131) % 2500))
    const falling = scaled(5000 - (1500 + ((n * 131) % 2500)) - 150)
    const unchanged = scaled(150)
    const tier2Plus = Math.min(limitUp, scaled(3 + (n % 9)))
    const tier2 = Math.ceil(tier2Plus * 0.6)
    const tier3 = Math.floor((tier2Plus - tier2) * 0.6)
    const tier4Plus = tier2Plus - tier2 - tier3
    const touched = limitUp + broken
    const tooFew = touched < SIM_MIN_TOUCHED
    const note = [
      gap ? 'No archive for this day (simulated gap)' : null,
      !gap && tooFew ? `Speculation score: too few samples (${touched} touched, fewer than ${SIM_MIN_TOUCHED})` : null,
    ].filter(Boolean)
    return {
      date,
      market,
      limitUp: gap ? null : limitUp,
      limitDown: gap ? null : scaled((n * 5) % 12),
      broken: gap ? null : broken,
      sealRate: gap || touched === 0 ? null : round((limitUp / touched) * 100),
      maxStreak: gap
        ? null
        : tier2Plus > 0
          ? Math.max(2, 2 + (n % 6) - Math.floor((1 - share) * 2))
          : limitUp > 0
            ? 1
            : 0,
      tier2Plus: gap ? null : tier2Plus,
      tier1: gap ? null : limitUp - tier2Plus,
      tier2: gap ? null : tier2,
      tier3: gap ? null : tier3,
      tier4Plus: gap ? null : tier4Plus,
      speculationScore: gap || tooFew ? null : Math.min(100, Math.round(40 + (limitUp / touched) * 40 + (n % 10))),
      promote1to2: gap ? null : round(10 + (n % 30)),
      promote2to3: gap ? null : round(20 + (n % 40)),
      promote3plus: gap ? null : round(30 + (n % 40)),
      prevLimitUpChange: gap ? null : round(((n * 11) % 900) / 100 - 3),
      prevLimitUpRedRate: gap ? null : round(30 + (n % 50)),
      rising: gap ? null : rising,
      unchanged: gap ? null : unchanged,
      falling: gap ? null : falling,
      risingShare: gap ? null : round((rising / (rising + falling + unchanged)) * 100),
      amount: gap ? null : (1.1e12 + (n % 10) * 5e10) * share,
      newHigh100: gap ? null : scaled(20 + ((n * 17) % 100)),
      missing: note.length > 0 ? note.join('; ') : null,
    }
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
  const input = parsed.data as {
    date?: string
    days?: string | number
    board?: string
    type?: 'industry' | 'concept'
    market?: string
  }
  let rows: DatasetRow[]
  let asOf = now
  switch (dataset) {
    case 'cn.boardMembers':
      rows = input.board ? boardMembers(input.board, now) : []
      break
    case 'cn.sentimentHistory': {
      const end = simTradeDate(now, input.date)
      rows = sentimentHistory(end, typeof input.days === 'number' ? input.days : 30, input.market ?? 'all')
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
