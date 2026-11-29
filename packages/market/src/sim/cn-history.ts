// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { simTradeDate } from './cn-pools'
import { simBoardRows } from './cn-boards'
import { previousTradingDay } from '../rules'
import { CN_HISTORY_DATASETS, CN_SIGNALS, type CnSignal } from '../wire/cn/history'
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

/**
 * 信号对账（#2461）：每类信号一行，数按信号次序与交易日定死。故意留的形状：最后一类（百日新高）样本只有 12，enough 是 false，界面要标「样本不足」。
 */
function signalAudit(date: string): DatasetRow[] {
  const n = dayIndex(date)
  return CN_SIGNALS.map((signal, index) => {
    const samples = index === CN_SIGNALS.length - 1 ? 12 : 400 + index * 150 + (n % 7)
    return {
      signal,
      count: 3 + ((n + index * 5) % 40),
      samples,
      enough: samples >= 30,
      winRate: round(40 + ((index * 7 + n) % 25)),
      avgReturn1: round(((index * 13 + n) % 30) / 10 - 1),
      avgReturn5: round(((index * 17 + n) % 50) / 10 - 2),
      samples5: Math.max(0, samples - 5),
      payoff: round(1 + ((index * 3 + n) % 10) / 10),
      unfilled: index < 2 ? 4 + (n % 5) : 0,
      endDate: date,
    }
  })
}

/** 昨日信号今日结果：模拟股票按种子分到各类信号；每类的第一只是一字买不进（entry 与浮盈是 null），界面要有这种行。 */
function signalLog(date: string): DatasetRow[] {
  const signalDate = previousTradingDay(date, 'cn')
  const seen = new Set<string>()
  return stocks()
    .map((instrument) => {
      const seed = instrument.sim.seed
      const signal = CN_SIGNALS[(seed + dayIndex(date)) % CN_SIGNALS.length]!
      const unfilled = !seen.has(signal) && signal !== 'limitDown' && signal !== 'broken'
      seen.add(signal)
      const entry = round(10 + (seed % 90))
      const change = round((seed % 13) - 5)
      return {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board ?? null,
        signal,
        status: unfilled ? 'unfilled' : 'filled',
        entry: unfilled ? null : entry,
        last: round(entry * (1 + change / 100)),
        changePercent: unfilled ? null : change,
        signalDate,
        endDate: date,
      }
    })
    .sort(
      (a, b) =>
        CN_SIGNALS.indexOf(a.signal) - CN_SIGNALS.indexOf(b.signal) ||
        (b.changePercent ?? -Infinity) - (a.changePercent ?? -Infinity),
    )
}

/**
 * 一类信号逐日的账（#2461）：最近 days 个交易日一天一行。故意留的形状：最后两天那一批还没到能卖的那天（比例与收益是 null）；
 * 倒数第四天这类信号一只没触发（count 是 0，比例与收益是 null），行照样在。
 */
function signalHistory(end: string, signal: CnSignal, days: number): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  const offset = CN_SIGNALS.indexOf(signal)
  return dates.map((date, index): DatasetRow => {
    const n = dayIndex(date) + offset * 3
    const pending = index >= dates.length - 2
    const none = days >= 5 && index === dates.length - 4
    const count = none ? 0 : 5 + ((n * 7) % 40)
    const unfilled = none ? 0 : n % 4
    const blank = pending || none
    return {
      date,
      signal,
      count,
      settled: blank ? 0 : count - unfilled,
      unfilled,
      winRate: blank ? null : round(30 + ((n * 13) % 45)),
      avgReturn1: blank ? null : round(((n * 11) % 60) / 10 - 2.5),
      avgReturn5: blank || index >= dates.length - 6 ? null : round(((n * 17) % 90) / 10 - 4),
    }
  })
}

/** 一类信号按分板拆开的账：四个板各一行，北交所样本只有 9（enough 是 false）。 */
function signalBoards(date: string, signal: CnSignal): DatasetRow[] {
  const n = dayIndex(date) + CN_SIGNALS.indexOf(signal)
  return (['main', 'chinext', 'star', 'bse'] as const).map((board, index) => {
    const samples = board === 'bse' ? 9 : 600 - index * 180 + (n % 9)
    return {
      board,
      signal,
      triggered: samples + 6 + index,
      samples,
      enough: samples >= 30,
      winRate: round(42 + ((n + index * 9) % 20)),
      avgReturn1: round(((n + index * 7) % 30) / 10 - 1),
      avgReturn5: round(((n + index * 11) % 50) / 10 - 2),
      samples5: Math.max(0, samples - 4),
      payoff: round(1 + ((n + index * 3) % 10) / 10),
      unfilled: index < 2 ? 3 + index : 0,
      endDate: date,
    }
  })
}

/** 一类信号在信号日 date 触发的每一则：模拟股票全上，第一只是一字买不进，最后一只买入日没有行情；信号日是最近一个交易日时买入日还没到（pending）。 */
function signalSamples(date: string, signal: CnSignal, latest: string): DatasetRow[] {
  const offset = CN_SIGNALS.indexOf(signal)
  const all = stocks()
  return all
    .map((instrument, index) => {
      const seed = instrument.sim.seed + offset + dayIndex(date)
      const status =
        date === latest ? 'pending' : index === 0 ? 'unfilled' : index === all.length - 1 ? 'noQuote' : 'filled'
      const filled = status === 'filled'
      return {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board ?? null,
        signal,
        status,
        entry: filled ? round(10 + (seed % 90)) : null,
        dayReturn: filled ? round((seed % 9) - 4) : null,
        return1: filled ? round((seed % 13) - 5) : null,
        return5: filled ? round((seed % 21) - 9) : null,
        signalDate: date,
        endDate: latest,
      }
    })
    .sort((a, b) => (b.return1 ?? -Infinity) - (a.return1 ?? -Infinity))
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
  const input = parsed.data as {
    date?: string
    days?: string | number
    board?: string
    type?: 'industry' | 'concept'
    signal?: CnSignal
  }
  let rows: DatasetRow[]
  let asOf = now
  switch (dataset) {
    case 'cn.boardMembers':
      rows = input.board ? boardMembers(input.board, now) : []
      break
    case 'cn.signalHistory':
      rows = signalHistory(
        simTradeDate(now, undefined),
        input.signal!,
        typeof input.days === 'number' ? input.days : 30,
      )
      break
    case 'cn.signalBoards':
      rows = signalBoards(simTradeDate(now, input.date), input.signal!)
      break
    case 'cn.signalSamples':
      rows = signalSamples(simTradeDate(now, input.date), input.signal!, simTradeDate(now, undefined))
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
            : dataset === 'cn.signalAudit'
              ? signalAudit(date)
              : dataset === 'cn.signalLog'
                ? signalLog(date)
                : newHigh(date)
    }
  }
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
