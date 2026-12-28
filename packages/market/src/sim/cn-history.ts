// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { simTradeDate } from './cn-pools'
import { simIntradayBoards } from './cn-board-intraday'
import { simBoardRows } from './cn-boards'
import { previousTradingDay } from '../rules'
import {
  CN_EMOTION_STOCKS,
  CN_HISTORY_DATASETS,
  CN_RPS_POOL_DAYS,
  CN_RPS_PRESETS,
  type CnRpsPreset,
} from '../wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { regimeRows, type RegimeDay } from '../cn-regime-rows'

// 模拟 A 股的盘面补齐数据（#2167）：区间涨跌、RPS、百日新高、板块成分、情绪走势、市场环境走势。板块成分认的板块就是模拟板块排行与资金流向（cn-boards.ts）里的那批，点哪一行都查得到。
// 只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。和真实源同样的编号与字段（market wire/cn/history.ts）：
// 数全是由（交易日、品种种子）算出来的固定值，同一天取两次逐项相等；名字用英文（这个文件不进翻译）。
// 故意留的形状（给界面测试用）：RPS 里有一只票 rps250 是 null（上市不满一年），池回溯里有一天整天缺档，另有两只最坏形状的票（RPS_EXTRA）；情绪走势里中间有一天什么都没存（各列 null、missing 写原因），横轴不少那一天；存档只回到最近 260 个交易日（更早的行全是 null）。
// 市场环境走势的读数按 40 个交易日一个周期起落，冰点、启动、主升、高潮、退潮、修复都会出现；综合分与阶段由市场包 cn-regime.ts 算，同真实源。

const PROVIDER = 'sim'
const DAY = 86_400_000
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
/** 情绪曲线明细 cn.emotionStocks 在本机服务的模拟源里由 Rust 给（service/dev/sim-ashare-emotion.ts），这里不出。 */
const DEFINITIONS = CN_HISTORY_DATASETS.filter((definition) => definition.id !== CN_EMOTION_STOCKS.id)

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
 * listed 是上市满 365 日的三种判法（yes、no、unknown 都有，界面测筛选）。
 */
const RPS_TABLE = [
  { now: [95, 92, 90], before: [95, 92, 90], listed: 'yes' },
  { now: [60, 80, null], before: [60, 80, null], listed: 'no' },
  { now: [88, 40, 50], before: [70, 40, 50], listed: 'yes' },
  { now: [91, 89, 88], before: [91, 89, 80], listed: 'unknown' },
  { now: [30, 70, 20], before: [30, 70, 20], listed: 'yes' },
  { now: [75, 91, 92], before: [75, 91, 92], listed: 'yes' },
] as const

/**
 * 只在 RPS 表里的两只（不在模拟品种目录里，悬停卡取不到 K 线、走空态）：最坏的数据形状，给界面压测（break-ui）。
 * 一只是带 *ST 的超长简称、三线都很强（排除 ST 时看不到）；一只是次新股：池回溯里大半是「-」（存档里还没有它），RPS 120 / 250 没有数。
 */
const RPS_EXTRA = [
  {
    symbol: '600999.XSHG',
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
    name: '*ST模拟超长简称退市整理股份',
    board: 'main',
    st: true,
    now: [99.5, 98.2, 97.7],
    before: [99.1, 97.9, 96],
    listed: 'yes',
    from: 0,
  },
  {
    symbol: '301999.XSHE',
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 品种名是行情数据（照交易所的中文简称），不是界面文案
    name: '模拟次新',
    board: 'chinext',
    st: false,
    now: [96.4, null, null],
    before: [93, null, null],
    listed: 'no',
    from: CN_RPS_POOL_DAYS - 5,
  },
] as const

/** 存档里缺的那一天（池回溯里倒数第 8 个字，所有票都是「-」）：给界面画虚格用。 */
const RPS_GAP = CN_RPS_POOL_DAYS - 7

type Triple = readonly (number | null)[]
const redOf = (triple: Triple, limits: readonly number[]) =>
  triple.reduce<number>((count, value, line) => count + (value !== null && value >= limits[line]! ? 1 : 0), 0)

/**
 * 池回溯：最后两天用表里的 now / before 算（跟 RPS 那几列对得上），更早的由（品种种子、那天）算一个固定的 RPS 三元组；
 * from 之前（次新股还没上市）与 RPS_GAP 那天是「-」。
 */
function simRedHistory(
  seed: number,
  date: string,
  row: { now: Triple; before: Triple },
  preset: CnRpsPreset,
  from = 0,
) {
  const limits = CN_RPS_PRESETS[preset]
  const today = dayIndex(date)
  let out = ''
  for (let offset = 0; offset <= CN_RPS_POOL_DAYS; offset++) {
    if (offset < from || offset === RPS_GAP) out += '-'
    else if (offset === CN_RPS_POOL_DAYS) out += String(redOf(row.now, limits))
    else if (offset === CN_RPS_POOL_DAYS - 1) out += String(redOf(row.before, limits))
    else {
      const n = seed * 13 + (today - (CN_RPS_POOL_DAYS - offset)) * 7
      const wave = (k: number) => 60 + ((n * (k + 3) + k * 11) % 40)
      out += String(redOf([wave(0), wave(1), row.now[2] === null ? null : wave(2)], limits))
    }
  }
  return out
}

function rps(date: string, preset: CnRpsPreset): DatasetRow[] {
  const listed = stocks().map((instrument, index) => {
    const row = RPS_TABLE[index % RPS_TABLE.length]!
    const seed = instrument.sim.seed
    const name = instrument.name ?? instrument.code
    return {
      symbol: instrument.ref,
      name,
      board: instrument.board ?? null,
      st: /ST/.test(name),
      last: round(10 + (seed % 90)),
      rps50: row.now[0],
      rps120: row.now[1],
      rps250: row.now[2],
      prevRps50: row.before[0],
      prevRps120: row.before[1],
      prevRps250: row.before[2],
      pricePosition: round(60 + (seed % 40)),
      endDate: date,
      redHistory: simRedHistory(seed, date, row, preset),
      listed365: row.listed,
      firstDate: row.listed === 'no' ? windowStart(date, 120) : windowStart(date, 260),
    }
  })
  const extra = RPS_EXTRA.map((row, index) => ({
    symbol: row.symbol,
    name: row.name,
    board: row.board,
    st: row.st,
    last: round(1.23 + index * 40.5),
    rps50: row.now[0],
    rps120: row.now[1],
    rps250: row.now[2],
    prevRps50: row.before[0],
    prevRps120: row.before[1],
    prevRps250: row.before[2],
    pricePosition: round(88 + index * 9),
    endDate: date,
    redHistory: simRedHistory(97 + index, date, row, preset, row.from),
    listed365: row.listed,
    firstDate: windowStart(date, row.from === 0 ? 260 : CN_RPS_POOL_DAYS + 1 - row.from),
  }))
  return [...listed, ...extra]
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

/** 板块成分：认模拟板块排行与盘中轮动里的板块（代码或名字，行业与概念都认），模拟股票按板块代码末位分——奇数的放前半、偶数的放后半（排名每天转，按代码分才稳）；涨停标记是涨幅 ≥ 9.9 的那只。 */
function boardMembers(board: string, now: number): DatasetRow[] {
  const date = simTradeDate(now, undefined)
  const known = [...simBoardRows('industry', date), ...simBoardRows('concept', date), ...simIntradayBoards()]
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

/**
 * 模拟存档从多少个交易日以前开始：最近一个交易日往前 260 个交易日（同真实服务日线存档的深度，sentiment-history.ts）；更早的日子什么都没存。
 * 给恐贪指数（#2679）翻到很早的日子时看「校准样本不足」用。
 */
const SIM_ARCHIVE_DAYS = 260

/** 模拟情绪走势的 days 行（终点 end，存档头同 query），给本机服务的模拟每日数据汇总用。 */
export const simSentimentHistory = (end: string, days: number): DatasetRow[] =>
  sentimentHistory(end, days, windowStart(end, SIM_ARCHIVE_DAYS))

/** 情绪走势：最近 days 个交易日（含终点），从早到晚；倒数第二天（days ≥ 3 时）什么都没存，存档头 head 以前也没存。 */
function sentimentHistory(end: string, days: number, head: string): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days) dates.unshift(previousTradingDay(dates[0], 'cn'))
  return dates.map((date, index): DatasetRow => {
    const before = date < head
    const gap = before || (days >= 3 && index === dates.length - 2)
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
      missing: before ? 'Before the simulated archive starts' : gap ? 'No archive for this day (simulated gap)' : null,
    }
    return row
  })
}

/** 市场环境走势前面多算的天数：阶段要整段平滑，从更早开始判，截最后 days 天（同真实源从存档的头算起）。 */
const REGIME_WARMUP = 60

/** 市场环境走势：最近 days 个交易日（含终点），从早到晚；倒数第二天（days ≥ 3 时）没存日线。 */
function regimeHistory(end: string, days: number): DatasetRow[] {
  const dates: string[] = [end]
  while (dates.length < days + REGIME_WARMUP) dates.unshift(previousTradingDay(dates[0], 'cn'))
  const gapAt = days >= 3 ? dates.length - 2 : -1
  return regimeRows(
    dates.map((date, index): RegimeDay => {
      if (index === gapAt)
        return {
          date,
          metrics: null,
          ladder: null,
          broken: null,
          limitDown: null,
          missing: ['No daily bars for this day (simulated gap)'],
        }
      const n = dayIndex(date)
      // 周期约 40 个交易日（按 56 个自然日算），−1 到 1；加一点按日子变的抖动，同一天取两次逐项相等。
      const wave = Math.sin((2 * Math.PI * n) / 56)
      const jitter = ((n * 37) % 11) / 10 - 0.5
      const maxStreak = Math.max(1, Math.round(5 + 5 * wave + jitter * 2))
      const ge2 = Math.max(0, Math.round(16 + 30 * wave + jitter * 6))
      const firstBoard = Math.max(5, Math.round(60 + 80 * wave + jitter * 20))
      const limitUp = firstBoard + ge2
      const broken = Math.max(0, Math.round(limitUp * (0.32 - 0.12 * wave)))
      const promoPool = 30 + Math.round(10 * (wave + 1))
      const upShare = round(50 + 28 * wave + jitter * 8)
      return {
        date,
        metrics: {
          upShare,
          avgChange: round(1.4 * wave + jitter * 0.4),
          medianChange: round(1.1 * wave + jitter * 0.3),
          strongUpShare: round(Math.max(0, 9 + 9 * wave)),
          strongDownShare: round(Math.max(0, 9 - 9 * wave)),
          limitUp,
          sealRate: limitUp + broken > 0 ? limitUp / (limitUp + broken) : null,
          maxStreak,
          indexChange: round(1.6 * wave + jitter * 0.5),
          aboveMa20: Math.max(0, Math.min(1, 0.5 + 0.3 * wave)),
        },
        ladder: {
          maxStreak,
          firstBoard,
          ge2,
          ge3: Math.round(ge2 * 0.5),
          ge5: Math.round(ge2 * 0.15),
          rungsFilled: Math.max(0, Math.min(maxStreak - 1, 1 + (n % 4))),
          promoPool,
          promoOk: Math.max(0, Math.round(promoPool * (0.2 + 0.12 * wave))),
        },
        broken,
        limitDown: Math.max(0, Math.round(10 - 8 * wave)),
        missing: [],
      }
    }),
    days,
  )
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
    preset?: CnRpsPreset
  }
  let rows: DatasetRow[]
  let asOf = now
  switch (dataset) {
    case 'cn.boardMembers':
      rows = input.board ? boardMembers(input.board, now) : []
      break
    case 'cn.sentimentHistory': {
      const end = simTradeDate(now, input.date)
      // 同真服务：序列的 asOf 是最后一天的收盘，选往日时不是此刻。
      asOf = Math.min(now, Date.parse(`${end}T07:00:00Z`))
      rows = sentimentHistory(
        end,
        typeof input.days === 'number' ? input.days : 30,
        windowStart(simTradeDate(now, undefined), SIM_ARCHIVE_DAYS),
      )
      break
    }
    case 'cn.regimeHistory': {
      const end = simTradeDate(now, input.date)
      rows = regimeHistory(end, typeof input.days === 'number' ? input.days : 120)
      break
    }
    default: {
      const date = simTradeDate(now, input.date)
      asOf = Math.min(now, Date.parse(`${date}T07:00:00Z`))
      rows =
        dataset === 'cn.periodRank'
          ? periodRank(date, Number(input.days), now)
          : dataset === 'cn.rps'
            ? rps(date, input.preset ?? 'refined')
            : newHigh(date)
    }
  }
  return { dataset, asOf, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
