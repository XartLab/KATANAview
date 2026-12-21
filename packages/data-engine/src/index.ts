// SPDX-License-Identifier: AGPL-3.0-only
// 本机历史数据层的 Node 入口：加载本平台的原生模块（Rust，见 src/lib.rs），包一层好用的类型。
// 过界的数据按列：文字列与日期列是字符串数组（日期 YYYY-MM-DD），数字列是 Float64Array；数字列里的空是 NaN。
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 湖里的表（Rust 侧 src/schema.rs 的 TABLES）。 */
export type LakeTable = 'daily_raw'

export type LakeColumn = readonly (string | null)[] | Float64Array
export type LakeColumns = Readonly<Record<string, LakeColumn>>

export type LakeScanOptions = {
  /** 要哪些列；不写 = 全部。 */
  columns?: readonly string[]
  /** 起止交易日（YYYY-MM-DD，含两端）。 */
  from?: string
  to?: string
  /** 只要这些代码（代码.交易所）；不写 = 全市场。 */
  symbols?: readonly string[]
}

/**
 * 读出来的文字列或日期列，字典编码：dictionary 是去重后的值，codes 是每行在字典里的下标，空是 -1。
 * 全市场一年的代码列有一百多万行、只有五千多个不同的值，逐行造字符串是过界最慢的一步；要逐行的字符串用 textValues。
 */
export type LakeTextColumn = { dictionary: string[]; codes: Int32Array }

export type LakeFrame = {
  rows: number
  /** 按日期、代码排好的各列（不管要了哪几列，行序都一样）。没有数的日子就没有行。 */
  columns: Record<string, LakeTextColumn | Float64Array>
}

/** 文字列摊成逐行的字符串（空是 null）。行多的时候别用：慢就慢在这一步。 */
export function textValues(column: LakeTextColumn | Float64Array | undefined): (string | null)[] {
  if (!column || column instanceof Float64Array) throw new TypeError('Not a text column')
  return Array.from(column.codes, (code) => (code < 0 ? null : (column.dictionary[code] ?? null)))
}

export type Lake = {
  /** 已有数的交易日，从早到晚。 */
  days(table: LakeTable): Promise<string[]>
  /** 写一个交易日；这一天已经有数就整天替换。日期列不用给。 */
  append(table: LakeTable, day: string, columns: LakeColumns): Promise<{ rows: number; replaced: boolean }>
  scan(table: LakeTable, options?: LakeScanOptions): Promise<LakeFrame>
  /** 同 scan，但整块按 Arrow IPC 流给：过界只拷一次内存。用任何 Arrow 的实现解，或原样转发。 */
  scanArrow(table: LakeTable, options?: LakeScanOptions): Promise<Uint8Array>
}

/** 调用方给的东西不对（表、列、日期、重复的代码）。湖本身出错（读写文件、目录库）是普通的 Error。 */
export class LakeInputError extends Error {
  override name = 'LakeInputError'
}

type NativeColumn = {
  name: string
  strings?: (string | null)[]
  numbers?: Float64Array
  dictionary?: string[]
  codes?: Int32Array
}
type NativeScanOptions = { columns?: string[]; from?: string; to?: string; symbols?: string[] }
type NativeLake = {
  days(table: string): Promise<string[]>
  append(table: string, day: string, columns: NativeColumn[]): Promise<{ rows: number; replaced: boolean }>
  scan(table: string, options: NativeScanOptions): Promise<NativeColumn[]>
  scanArrow(table: string, options: NativeScanOptions): Promise<Uint8Array>
}
type NativeModule = {
  NativeLake: { open(dir: string): NativeLake }
  simAshareMarketPhase(dates: string[], keep: number): AsharePhaseDay[]
  simAshareMainline(dates: string[], kind: AshareMainlineKind, filter?: AshareMainlineFilter): AshareMainlineRow[]
  simAshareAbnormalEdge(dates: string[]): AshareEdgeRow[]
  simAsharePhaseSegments(dates: string[], keep: number, filter?: AshareMainlineFilter): AsharePhaseSegment[]
  simAshareMainlineLeaders(
    dates: string[],
    keep: number,
    kind: AshareMainlineKind,
    filter?: AshareMainlineFilter,
  ): AshareMainlineLeader[]
  simAshareLimitLadder(dates: string[], direction: AshareLadderDirection): AshareLadderRow[]
  simAshareBoardRotation(dates: string[], keep: number, kind: AshareMainlineKind): AshareRotationRow[]
  simAshareBoardMembers(dates: string[], member: string): AshareMemberStock[]
  simAshareListing(): AshareListing[]
  simAshareUniverseDay(dates: string[]): AshareUniverseRow[]
  simAshareBoards(dates: string[], kind: AshareMainlineKind): AshareBoardRow[]
  simAshareBreadth(dates: string[]): { buckets: number[]; amount: number }
  simAshareHistory(symbol: string, dates: string[]): AshareDayBar[]
  simAshareMinutes(symbol: string, dates: string[]): AshareMinutes
  ashareEvents(raw: AshareRawEvent[], tradingDays: string[], from: string, to: string, anchor: string): AshareEvent[]
  ashareDailyDigest(history: AshareDigestDay[], end: string, keep: number): AshareDigestDay[]
  ashareCloseCompare(history: AshareDigestDay[], end: string): AshareCompareItem[]
  ashareKeyNews(items: AshareNewsItem[]): AshareNewsEvent[]
  ashareEmotionDay(rows: AshareEmotionBar[], lossRatio?: number, gainRatio?: number): AshareEmotionDay
  simAshareEmotion(dates: string[], keep: number): AshareEmotionDay[]
  ashareSumByClock(a: AshareCumPoint[], b: AshareCumPoint[]): AshareCumPoint[]
  ashareTurnoverProjection(today: AshareCumDay, history: AshareCumDay[]): AshareTurnoverRow[]
  ashareDailyBasics(closes: Float64Array, volumes: Float64Array, prevs: Float64Array): AshareDailyBasics
  ashareSealVerdict(input: AshareSealInput): AshareSealVerdict
  ashareSealEvents(points: AshareSealPoint[], dropRatio?: number): AshareSealEvent[]
  NativeAshareTape: new () => AshareTape
  NativeAshareMembers: new (concept: AshareMemberColumns, industry: AshareMemberColumns) => AshareMembers
  NativeSealTracker: new (dropRatio?: number) => AshareSealTracker
}

/** 本平台原生模块的位置：native/data-engine.<平台>-<架构>.node。 */
export function nativeModulePath(platform: string = process.platform, arch: string = process.arch): string {
  return fileURLToPath(new URL(`../native/data-engine.${platform}-${arch}.node`, import.meta.url))
}

let loaded: NativeModule | undefined

function native(): NativeModule {
  if (loaded) return loaded
  const file = nativeModulePath()
  if (!existsSync(file))
    throw new Error(
      `No prebuilt data engine for ${process.platform}-${process.arch} (${file}). Build it with: pnpm --filter @katanaview/data-engine build:native`,
    )
  loaded = createRequire(import.meta.url)(file) as NativeModule
  return loaded
}

async function translated<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code === 'InvalidArg')
      throw new LakeInputError(error.message, { cause: error })
    throw error
  }
}

/** 这个进程里已经开着的湖：一个湖同一时间只许一个实例开着（Rust 侧拿着文件锁），同一个目录再开就给回同一个。 */
const opened = new Map<string, Lake>()

/**
 * 打开（没有就建）目录 dir 下的湖；dir 是服务数据目录下的 data/lake。会清掉上次没写完的东西、删掉被换掉的旧文件。
 * 别的进程正开着这个湖时抛错（不等、不抢）。
 */
export function openLake(dir: string): Lake {
  const key = resolve(dir)
  const existing = opened.get(key)
  if (existing) return existing
  const lake = wrap(native().NativeLake.open(key))
  opened.set(key, lake)
  return lake
}

const nativeOptions = (options: LakeScanOptions): NativeScanOptions => ({
  columns: options.columns && [...options.columns],
  from: options.from,
  to: options.to,
  symbols: options.symbols && [...options.symbols],
})

function wrap(lake: NativeLake): Lake {
  return {
    days: (table) => translated(() => lake.days(table)),
    append: (table, day, columns) =>
      translated(() =>
        lake.append(
          table,
          day,
          Object.entries(columns).map(([name, values]) =>
            values instanceof Float64Array ? { name, numbers: values } : { name, strings: [...values] },
          ),
        ),
      ),
    scan: (table, options = {}) =>
      translated(async () => {
        const frame: LakeFrame = { rows: 0, columns: {} }
        for (const column of await lake.scan(table, nativeOptions(options))) {
          const values = column.numbers ?? {
            dictionary: column.dictionary ?? [],
            codes: column.codes ?? new Int32Array(),
          }
          frame.columns[column.name] = values
          frame.rows = values instanceof Float64Array ? values.length : values.codes.length
        }
        return frame
      }),
    scanArrow: (table, options = {}) => translated(() => lake.scanArrow(table, nativeOptions(options))),
  }
}

// A 股盘面计算的模拟全市场（Rust 侧 src/ashare/）：情绪周期阶段、主线、异动边缘。比例都是小数。只给本机服务的模拟行情源用。

export type AsharePhase = 'ice' | 'ignite' | 'rally' | 'climax' | 'ebb' | 'repair'
export type AsharePhaseDay = {
  date: string
  phase: AsharePhase
  state: string | null
  height: number
  firstBoard: number
  ge2: number
  ge3: number
  ge5: number
  ladderCompleteness: number | null
  promoPool: number
  promoRate: number | null
  sealRate: number | null
}
export type AshareMainlineKind = 'concept' | 'industry'
/** 主线的标签过滤；不写的项用 TSP 的默认（成分 4–600、黑名单空）。 */
export type AshareMainlineFilter = { minMembers?: number; maxMembers?: number; blacklist?: string[] }
export type AshareMainlineRow = {
  rank: number
  member: string
  score: number
  limitUpCount: number
  ge2Count: number
  maxBoards: number
  boardsSum: number
  rungsFilled: number
  leaderSymbol: string
  leaderName: string | null
}
export type AshareEdgeRow = {
  symbol: string
  name: string
  board: 'main' | 'chinext' | 'star' | 'bse'
  st: boolean
  close: number | null
  change: number | null
  deviate3: number | null
  threshold3: number | null
  closeness3: number | null
  deviate10: number | null
  threshold10: number | null
  closeness10: number | null
  deviate30: number | null
  threshold30: number | null
  closeness30: number | null
  maxCloseness: number
  status: 'triggered' | 'edge' | 'watch'
}

/** 情绪周期阶段：dates 从早到晚、含预热的交易日，回最后 keep 天。 */
export const simAshareMarketPhase = (dates: readonly string[], keep: number): AsharePhaseDay[] =>
  native().simAshareMarketPhase([...dates], keep)
/** dates 最后一天的主线排行（前面的日子用来走出连板数）。 */
export const simAshareMainline = (
  dates: readonly string[],
  kind: AshareMainlineKind,
  filter?: AshareMainlineFilter,
): AshareMainlineRow[] => native().simAshareMainline([...dates], kind, filter)
/** dates（模拟市场起点到那天）最后一天的异动边缘。 */
export const simAshareAbnormalEdge = (dates: readonly string[]): AshareEdgeRow[] =>
  native().simAshareAbnormalEdge([...dates])
export type AsharePhaseSegment = {
  phase: AsharePhase
  start: string
  end: string
  days: number
  avgHeight: number
  avgFirstBoard: number
  avgGe2: number
  avgPromo: number | null
  avgSealRate: number
  nextPhase: AsharePhase | null
  /** 段内主导主线前 3；没有成分可用是空。 */
  mainlines: string | null
  leaderSymbol: string | null
  leaderName: string | null
}
export type AshareMainlineLeader = {
  rank: number
  member: string
  top1Days: number
  avgScore: number
  maxBoards: number
}

/** 最后 keep 天的阶段段，每段附段内主导主线前 3（dates 含预热的日子）。 */
export const simAsharePhaseSegments = (
  dates: readonly string[],
  keep: number,
  filter?: AshareMainlineFilter,
): AsharePhaseSegment[] => native().simAsharePhaseSegments([...dates], keep, filter)
/** 最后 keep 天里当过第一的主线，前 10。 */
export const simAshareMainlineLeaders = (
  dates: readonly string[],
  keep: number,
  kind: AshareMainlineKind,
  filter?: AshareMainlineFilter,
): AshareMainlineLeader[] => native().simAshareMainlineLeaders([...dates], keep, kind, filter)
export type AshareLadderDirection = 'up' | 'down'
export type AshareLadderRow = {
  symbol: string
  name: string
  boards: number
  status: 'limit_up' | 'broken' | 'limit_down' | 'recovery' | 'failed'
  change: number | null
  close: number
  oneWord: boolean
  tierSealed: number
  tierCandidates: number | null
}

/** dates 最后一天的连板（up）或连跌（down）梯队，由当天日线判。 */
export const simAshareLimitLadder = (dates: readonly string[], direction: AshareLadderDirection): AshareLadderRow[] =>
  native().simAshareLimitLadder([...dates], direction)
export type AshareRotationRow = {
  member: string
  latestRank: number
  earliestRank: number
  rankChange: number
  avgRank: number
  rankStd: number
  latestChange: number
  signals: string
  signal: string | null
  pcts: string
  cumulative: string
  ranks: string
}
/** 停牌的涨跌幅与成交额是空的。 */
export type AshareMemberStock = {
  symbol: string
  name: string
  change: number | null
  boards: number
  amount: number | null
}

/** 最后 keep 天的板块涨幅轮动，每个成员一行，按最新名次排。 */
export const simAshareBoardRotation = (
  dates: readonly string[],
  keep: number,
  kind: AshareMainlineKind,
): AshareRotationRow[] => native().simAshareBoardRotation([...dates], keep, kind)
/** dates 最后一天一个概念（行业）的成分股，按涨跌幅排。 */
export const simAshareBoardMembers = (dates: readonly string[], member: string): AshareMemberStock[] =>
  native().simAshareBoardMembers([...dates], member)

// 真实的全市场日线（Rust 侧 src/ashare/tape.rs，计算跟模拟行情共用 cycle.rs）。

/**
 * 要写进 AshareTape 的一批：日历、名单、基准是这一刻整份的，格子只给 days 这几天。
 * 数字列按 [第几天][票] 摊平：下标 = 第几天 × 票数 + 票，那天没有这只票是 NaN。停牌的那天照盘后包给（最高价 0）。
 */
export type AshareTapeUpdate = {
  dates: string[]
  /** 每天存没存（没存的那天前后接不上）。 */
  stored: boolean[]
  symbols: string[]
  /** 每只票到哪一天（下标，不含）为止不设涨跌幅。 */
  free: Uint32Array
  /** 简称的变动：第 stock 只票从第 from 天起叫 name，同一只按天从早到晚。 */
  names: { stock: number; from: number; name: string }[]
  /** 板块基准指数：key 是 SH（沪主板）、STAR、SZ、GEM、BJ，一天一个收盘与昨收。 */
  bench: { key: string; close: Float64Array; prevClose: Float64Array }[]
  /** 下面各列是哪几天（日历里的下标）。 */
  days: Uint32Array
  open: Float32Array
  high: Float32Array
  low: Float32Array
  close: Float32Array
  prevClose: Float32Array
  /** 涨跌停价（调用方按规则表算）；没有规则是 NaN。 */
  limitUp: Float32Array
  limitDown: Float32Array
  amount: Float64Array
}

/** 一批（票，板块名）对，两列一样长。 */
export type AshareMemberColumns = { symbols: string[]; names: string[] }
/** 装进 Rust 的成分（概念，与写成「一级-二级」的行业）：不透明，交给 AshareTape 用。 */
export type AshareMembers = { readonly pairs: number }

/** 全市场日线的一份存档，新建时是空的。看哪一天给它的下标 end，那天没存会抛错。算在线程池里，不占 JS 线程。 */
export type AshareTape = {
  /** 写进一批（占 JS 线程）。没写到的日子按日期、代码留着原来的格子。已经在算的表不受影响，算的是调用那一刻的存档。 */
  update(batch: AshareTapeUpdate): void
  /** end 往回不缺日的交易日里，去掉预热的 20 天还能出几天。 */
  usableDays(end: number): number
  marketPhase(end: number, days: number): Promise<AsharePhaseDay[]>
  phaseSegments(
    end: number,
    days: number,
    members: AshareMembers | null,
    filter?: AshareMainlineFilter,
  ): Promise<AsharePhaseSegment[]>
  limitLadder(end: number, direction: AshareLadderDirection): Promise<AshareLadderRow[]>
  abnormalEdge(end: number): Promise<AshareEdgeRow[]>
  mainline(
    end: number,
    members: AshareMembers,
    kind: AshareMainlineKind,
    filter?: AshareMainlineFilter,
  ): Promise<AshareMainlineRow[]>
  mainlineLeaders(
    end: number,
    days: number,
    members: AshareMembers,
    kind: AshareMainlineKind,
    filter?: AshareMainlineFilter,
  ): Promise<AshareMainlineLeader[]>
  boardRotation(
    end: number,
    days: number,
    members: AshareMembers,
    kind: AshareMainlineKind,
  ): Promise<AshareRotationRow[]>
  /** 没有叫这个名字的板块是 null。 */
  boardMembers(end: number, members: AshareMembers, board: string): Promise<AshareMemberStock[] | null>
}

export const ashareTape = (): AshareTape => new (native().NativeAshareTape)()
export const ashareMembers = (concept: AshareMemberColumns, industry: AshareMemberColumns): AshareMembers =>
  new (native().NativeAshareMembers)(concept, industry)

// 模拟行情的 A 股（Rust 侧 src/ashare/market.rs）：目录、当天全市场、板块、涨跌分布、日 K、分钟 K。dates 一律是模拟市场起点到那天的全部交易日。

export type AshareListing = {
  symbol: string
  name: string
  board: 'main' | 'chinext' | 'star' | 'bse'
  industry: string
  concept: string
  floatShares: number
}
export type AshareStatus = 'limit_up' | 'broken' | 'limit_down' | 'recovery'
export type AshareUniverseRow = {
  symbol: string
  prevClose: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number
  change: number
  limitUp: number
  limitDown: number
  status?: AshareStatus
  oneWord: boolean
  upStreak: number
  downStreak: number
  prevUpStreak: number
  prevStatus?: AshareStatus
  touchMinute: number
  breaks: number
}
export type AshareBoardRow = {
  code: string
  name: string
  change: number
  rising: number
  falling: number
  leaderSymbol: string
  leaderName: string
  leaderChange: number
  amount: number
  floatCap: number
  turnover: number
  netInflow: number
  limitUps: number
}
export type AshareDayBar = {
  date: string
  prevClose: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number
}
export type AshareMinutes = {
  open: Float64Array
  high: Float64Array
  low: Float64Array
  close: Float64Array
  volume: Float64Array
}

export const simAshareListing = (): AshareListing[] => native().simAshareListing()
export const simAshareUniverseDay = (dates: readonly string[]): AshareUniverseRow[] =>
  native().simAshareUniverseDay([...dates])
export const simAshareBoards = (dates: readonly string[], kind: AshareMainlineKind): AshareBoardRow[] =>
  native().simAshareBoards([...dates], kind)
export const simAshareBreadth = (dates: readonly string[]): { buckets: number[]; amount: number } =>
  native().simAshareBreadth([...dates])
export const simAshareHistory = (symbol: string, dates: readonly string[]): AshareDayBar[] =>
  native().simAshareHistory(symbol, [...dates])
export const simAshareMinutes = (symbol: string, dates: readonly string[]): AshareMinutes =>
  native().simAshareMinutes(symbol, [...dates])
/** 原生模块编出来了没有（模拟行情据此决定 A 股用不用 Rust 的模拟全市场）。 */
export const hasNativeEngine = (): boolean => existsSync(nativeModulePath())

// 两市预测成交（Rust 侧 src/ashare/turnover.rs）：此刻累计 ÷ 过去几个交易日同一分钟完成比例的中位数。

export type AshareCumPoint = { clock: string; cum: number }
export type AshareCumDay = { date: string; points: AshareCumPoint[] }
export type AshareTurnoverRow = {
  clock: string
  cumAmount: number
  ratio?: number | null
  projected?: number | null
  profileDays: number
  status: 'ok' | 'too_early' | 'few_days' | 'no_data'
  prevTotal?: number | null
}

export const ashareSumByClock = (a: readonly AshareCumPoint[], b: readonly AshareCumPoint[]): AshareCumPoint[] =>
  native().ashareSumByClock([...a], [...b])
export const ashareTurnoverProjection = (today: AshareCumDay, history: readonly AshareCumDay[]): AshareTurnoverRow[] =>
  native().ashareTurnoverProjection(today, [...history])
// 日线基础读数（Rust 侧 src/ashare/basics.rs）：逐根的 5、20 日涨幅（小数）、5 日量比、RSI14；空是 NaN。

export type AshareDailyBasics = {
  momentum5: Float64Array
  momentum20: Float64Array
  volumeRatio5: Float64Array
  rsi14: Float64Array
}

/** 收盘、成交量、交易所口径的前收（没有就全填 NaN）三列等长，NaN 是那天没有行情。 */
export const ashareDailyBasics = (
  closes: Float64Array,
  volumes: Float64Array,
  prevs: Float64Array,
): AshareDailyBasics => native().ashareDailyBasics(closes, volumes, prevs)
// 封板盘口（Rust 侧 src/ashare/seal.rs）：用五档判真封 / 假封、封单量与额，认首封、骤减、开板、回封。量是股，额是元。

export type AshareSealSide = 'up' | 'down'
export type AshareSealStatus = 'real' | 'fake' | 'pending' | 'none'
export type AshareSealReason = 'no_depth' | 'historical' | 'not_fetched' | 'suspended'
export type AshareSealLevel = { price: number; qty: number }
export type AshareSealInput = {
  last: number | null
  /** 涨跌停价；不设涨跌幅的品种不写。 */
  limitUp?: number
  limitDown?: number
  tick: number
  book: { bids: AshareSealLevel[]; asks: AshareSealLevel[] } | null
  pending?: AshareSealReason
  side?: AshareSealSide
}
export type AshareSealVerdict = {
  status: AshareSealStatus
  side?: AshareSealSide | null
  reason?: AshareSealReason | null
  price?: number | null
  against?: number | null
  qty?: number | null
  amount?: number | null
}
export type AshareSealPoint = {
  time: number
  status: AshareSealStatus
  side: AshareSealSide | null
  amount: number | null
}
export type AshareSealEvent = {
  time: number
  kind: 'seal' | 'drop' | 'open' | 'reseal'
  side: AshareSealSide
  amount?: number | null
  before?: number | null
}
export type AshareSealState = {
  verdict?: AshareSealVerdict | null
  at?: number | null
  events: AshareSealEvent[]
  eventCount: number
  trail: { minute: number; amount: number }[]
}
/** 当天每只票的记录；换日新建一个。 */
export type AshareSealTracker = {
  /** 判一次、记下来；快照时刻不晚于上次取到盘口的时刻时不记，返回 false。 */
  observe(symbol: string, time: number, input: AshareSealInput): boolean
  /** 这一轮上游没给这只票：记成待定，不动比较用的状态。 */
  missing(symbol: string, time: number, side?: AshareSealSide): void
  state(symbol: string): AshareSealState | null
}

/** napi 的可选字段只认 undefined：过界前把 null 去掉。 */
const bare = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as T

export const ashareSealVerdict = (input: AshareSealInput): AshareSealVerdict => native().ashareSealVerdict(bare(input))
export const ashareSealEvents = (points: readonly AshareSealPoint[], dropRatio?: number): AshareSealEvent[] =>
  native().ashareSealEvents(points.map(bare), dropRatio)
export function createSealTracker(dropRatio?: number): AshareSealTracker {
  const tracker = new (native().NativeSealTracker)(dropRatio)
  return {
    observe: (symbol, time, input) => tracker.observe(symbol, time, bare(input)),
    missing: (symbol, time, side) => tracker.missing(symbol, time, side),
    state: (symbol) => tracker.state(symbol) ?? null,
  }
}

// 情绪曲线（Rust 侧 src/ashare/emotion.rs）：大面、大肉、压力高度、最新高度。百分比是 %。

export type AshareEmotionBar = {
  symbol: string
  name: string
  board: string
  /** 那天的涨跌幅限制（%）；不设涨跌幅或认不出是 null，不计入。 */
  limitPercent: number | null
  limitUp: number
  limitDown: number
  prevClose: number | null
  high: number | null
  low: number | null
  close: number | null
  /** 昨日连板数；不知道是 null。 */
  prevStreak: number | null
}
export type AshareEmotionMember = {
  symbol: string
  name: string
  board: string
  limitPercent: number
  changePercent: number
  drawdownPercent: number
  reboundPercent: number
  prevStreak?: number | null
  bigLoss: boolean
  bigGain: boolean
  limitDownClose: boolean
  limitUpClose: boolean
}
export type AshareEmotionDay = {
  date?: string | null
  latestHeight?: number | null
  bigLoss: number
  bigGain: number
  pressureHeight?: number | null
  members: AshareEmotionMember[]
}

const bareRow = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as T

/** napi 把 None 给成没有这个键：表里缺数一律补成 null。 */
const filledDay = (day: AshareEmotionDay): AshareEmotionDay => ({
  ...day,
  date: day.date ?? null,
  latestHeight: day.latestHeight ?? null,
  pressureHeight: day.pressureHeight ?? null,
  members: day.members.map((member) => ({ ...member, prevStreak: member.prevStreak ?? null })),
})

export const ashareEmotionDay = (rows: readonly AshareEmotionBar[], lossRatio?: number, gainRatio?: number) =>
  filledDay(native().ashareEmotionDay(rows.map(bareRow), lossRatio, gainRatio))
export const simAshareEmotion = (dates: readonly string[], keep: number): AshareEmotionDay[] =>
  native()
    .simAshareEmotion([...dates], keep)
    .map(filledDay)

// 事件日历（Rust 侧 src/ashare/events.rs）：归到交易日、顺延、窗口、去重、解禁分档、相对锚定日分组。

export type AshareRawEvent = {
  kind: string
  symbol: string
  name: string
  date: string
  value?: number | null
  unit?: string | null
  shares?: number | null
  ratio?: number | null
  bonus?: number | null
  period?: string | null
  detail?: string | null
  source: string
}
export type AshareEvent = AshareRawEvent & {
  id: string
  category: string
  tradeDate: string
  shifted: boolean
  group: string
  tier?: string | null
}

const bareEvent = (event: AshareRawEvent): AshareRawEvent =>
  Object.fromEntries(
    Object.entries(event).filter(
      ([, v]) => v !== null && v !== undefined && (typeof v !== 'number' || Number.isFinite(v)),
    ),
  ) as AshareRawEvent

export const ashareEvents = (
  raw: readonly AshareRawEvent[],
  tradingDays: readonly string[],
  window: { from: string; to: string },
  anchor: string,
): AshareEvent[] => native().ashareEvents(raw.map(bareEvent), [...tradingDays], window.from, window.to, anchor)
// 每日数据汇总与今昨对比（Rust 侧 src/ashare/digest.rs）：百分比是 %，差值是百分点。

export type AshareDigestDay = {
  date: string
  rising?: number | null
  unchanged?: number | null
  falling?: number | null
  limitUp?: number | null
  limitDown?: number | null
  broken?: number | null
  sealRate?: number | null
  maxStreak?: number | null
  prevLimitUpChange?: number | null
  amount?: number | null
  newHigh100?: number | null
  newLow100?: number | null
  shChange?: number | null
  szChange?: number | null
  cybChange?: number | null
  emotionScore?: number | null
  themes: { name: string; count?: number | null }[]
  missing: string[]
  /** 输出才有：炸板率与成交额较前日（%）。 */
  brokenRate?: number | null
  amountChange?: number | null
}
export type AshareCompareItem = {
  key: string
  kind: 'count' | 'percent' | 'amount' | 'score'
  higher: 'better' | 'worse' | 'neutral'
  today?: number | null
  before?: number | null
  delta?: number | null
  ratio?: number | null
  verdict?: 'better' | 'worse' | 'flat' | 'neutral' | null
}

const bareDay = (day: AshareDigestDay): AshareDigestDay => ({
  ...(Object.fromEntries(
    Object.entries(day)
      .filter(([, v]) => typeof v !== 'number' || Number.isFinite(v))
      .filter(([, v]) => v !== null),
  ) as AshareDigestDay),
  themes: day.themes.map((theme) => (theme.count == null ? { name: theme.name } : theme)),
})

export const ashareDailyDigest = (history: readonly AshareDigestDay[], end: string, keep: number) =>
  native().ashareDailyDigest(history.map(bareDay), end, keep)
export const ashareCloseCompare = (history: readonly AshareDigestDay[], end: string) =>
  native().ashareCloseCompare(history.map(bareDay), end)

// 重点资讯的归并与分层（Rust 侧 src/ashare/news.rs）：时刻是毫秒 epoch；reasons 只有来源标红与监管、政策关键字，自选与持仓在界面上判。

export type AshareNewsItem = {
  id: string
  time: number
  title: string
  summary: string
  flagged: boolean
  symbols: string[]
  source: string
}
export type AshareNewsEvent = {
  id: string
  time: number
  firstTime: number
  title: string
  summary: string
  symbols: string[]
  sources: string[]
  count: number
  ids: string[]
  keywords: string[]
  reasons: ('flagged' | 'regulation' | 'policy')[]
}

export const ashareKeyNews = (items: readonly AshareNewsItem[]): AshareNewsEvent[] =>
  native().ashareKeyNews(items.map((item) => ({ ...item, symbols: [...item.symbols] })))
