// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟序列 cn.intradaySeries（#2367，标准定义在 market wire/cn/intraday-series.ts，跟踪票 #2164）：交易时段里本机服务每分钟存一行盘面读数，
// 按交易日取一天的序列。上游只给此刻的数，往日的分钟补不回来，没存的分钟就没有那一行（不补、不插值）。
// - 包在数据源适配器外面（withIntradaySeries，同 day-series.ts 的 withDaySeries）：真实的 A 股连接与测试车道的模拟 A 股用同一套，不改 ashare/index.ts。
// - 数据来源只用现有数据集（不加外部请求的种类）：cn.snapshot（涨跌平家数、昨日炸板池的今日表现）、cn.sentiment（涨停、跌停、炸板、情绪分）、cn.prevLimitUp
//   （昨日涨停今日表现），加往前一个交易日的 cn.broken（定了的往日读存档，archive.ts）。这几张表在服务里按 60 秒共用缓存（datasets.ts、pools.ts），
//   有面板也在看时，这一轮取到的就是面板那一次的结果，不多一次请求；没有面板在看时，这一轮自己就是那次请求：全市场快照五千多只票、每 50 只一批（tencent.ts 的 QUOTE_BATCH），
//   每分钟一百多次腾讯请求，加四个涨停池的 4 次东方财富请求，交易时段里一直如此（票数是约数，没在真上游量过）。
// - 什么时候存：交易日北京时间 09:30–11:30、13:00–15:00（含两头，同分时 cn.intraday 的约定）每分钟一次；午休与盘前盘后不取
//   （午休取到的还是 11:30 的数，只会反复覆盖那一行）。数据源对象第一次被用到（有面板或工具读 A 股）时才打开（sources.ts 的 resolve），打开了才开始存：
//   这次启动后没人用过 A 股源，就不会开始存。这一轮不让位给前台请求（不走 runInBackground）：错过的那一分钟补不回来，同竞价快照（daily.ts）。
// - 怎么对齐上游的 60 秒缓存（#2374 复查）：定时器每秒响一次，换了一分钟才开始这一分钟的一轮，一轮开始时四张表一起问；快照与两张当日表的行情时间（asOf）有一张不在这一行的分钟（快照行情时间那一分钟，不早于这一轮的分钟），
//   说明几张表对不上（多半是拿到了上一轮缓存里的旧表），这一轮不存、这一分钟也不算取过，下一秒再问（命中缓存，不多发请求；缓存一过期就拿到新表）。所以每一行的当日数都是同一分钟的，
//   定时器早响晚响几毫秒不影响，数据源在一分钟的哪一秒打开也不影响；一轮因为上游慢而超过一分钟，下一轮自己会对齐回来。
//   快照已经是这一分钟的、当日池子还是旧的：快照留着，重试只等池子（#2374 复审：每次重试都重取快照的话，两边缓存一起过期，可以一直差一分钟）。
//   对齐不了的一种情况：快照回来时它行情时间那一分钟已经过去、池子又不在那一分钟，那一分钟没有行（缺的分钟写在来源里，不补、不插值）。
//   「依据」每秒一次：分钟边界的误差最多 1 秒（推导），再问命中缓存、不多发上游请求（datasets.ts 的 cachedSnapshot、table-cache.ts）；Node 的 setInterval 早响 1 毫秒是 11-30 复查里实测的（空回调 300 次里 8 次）。
//   一轮里有一块取失败、又等不到新表时，这一分钟放弃，不每秒重试（失败的请求不进缓存，每秒重试会每秒打上游）。
// - 这一行是哪一分钟：取全市场快照里最新的行情时间（asOf）落到的那一分钟，不是定时器响的那一刻，所以快照取了十几秒也不会记错分钟；
//   行情时间不在当天、或不在交易时段内的（上游还给着旧数）不存；快照里一只票都没有报价的（腾讯成功返回了空结果，asOf 是抓取时刻、不是行情时间）也不存。同一分钟只存一行。
// - 谁采样（#2374 复审）：只有用主时钟（live）打开的数据源采样写档。回放钟打开的只读，只给 availableAt 不晚于回放时刻的行。
// - 可用时间（availableAt，#2374 审查）：由存档在换上新文件的那一步盖，不收采样方给的时间：排队等写、改名被占用拖多久，可用时间就晚多久；并且一定晚于这个进程
//   已经答过的回放时刻。所以同一个回放时刻，写进去以前和以后查到的一样。同一个数据目录的另一个只读的进程不在这条线程里：它恰好在盖时刻到换上文件之间查，
//   会少看到这一行。这一段是同步写一个约 110 KB 的文件加一次改名：
//   实测（2026-12-29，Windows Server 2025、NTFS、两块盘各 5000 次）中位 0.4 到 0.5 毫秒、99% 在 1 毫秒内、最长 16 毫秒。
// - 只有拿到数据目录写权限的进程采样、写盘（同 day-series.ts 的 writer）；没拿到的不取数、不留内存行，查询只读磁盘（#2374 复审）。
// - 存档：数据目录下 ashare/intraday-series/{日期}.json，一天一个文件（约 242 行、每行约 460 字节，按典型取值的 JSON 长度算，约 110 KB，没用真数据量过），整个文件先写临时文件再改名；
//   没给数据目录只在内存里。读存档只有文件不存在（ENOENT）当那天还没有；别的读错、解析错都上报，并且不覆盖原文件（先读成功才往里加一行，读不出来就一行都不写）。保留天数同日序列存档（day-series.ts）与每日存档（archive.ts）：不清理，存多久留多久（它们都没有删除，这里照做；一年约 28 MB）。
// - 读：不写 date 是今天（交易日且过了 09:30），否则是上一个交易日（休市时取最近一个交易日，每行的 date 写明是哪天）；那天一行都没存就写原因，
//   不拿更早的日子顶。一天少于 242 行且那天已收盘时，来源里写缺几分钟。

import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_INTRADAY_SERIES } from '@katanaview/market/wire/cn/intraday-series'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SourceAdapter } from '../../sources.ts'
import { ALWAYS_WRITABLE, type WriteLock } from '../../warehouse/write-lock.ts'
import { settledAt } from './archive.ts'
import { beijingDate } from './periods.ts'
import { replaceFile } from './replace-file.ts'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
const SECOND = 1000
/** 交易时段（分钟数，含两头）：09:30–11:30 与 13:00–15:00，各 121 个整分钟。 */
const SESSIONS = [
  { from: 9 * 60 + 30, to: 11 * 60 + 30 },
  { from: 13 * 60, to: 15 * 60 },
] as const
/** 一个完整交易日的行数：121 + 121。 */
export const SESSION_MINUTES = SESSIONS.reduce((sum, span) => sum + span.to - span.from + 1, 0)

/** 这一刻北京时间是一天里的第几分钟。 */
const minuteOfDay = (time: number): number => {
  const local = new Date(time + BEIJING)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}
const inSession = (minute: number): boolean => SESSIONS.some((span) => minute >= span.from && minute <= span.to)

const clockText = (time: number): string => {
  const minute = minuteOfDay(time)
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

export const intradaySeriesSpec = (): DatasetSpec =>
  describeDataset(CN_INTRADAY_SERIES, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Recorded by this service every minute during trading hours from the market snapshot, limit-up pools and sentiment; minutes it was not running have no row',
    },
  })

/** 存下的一行：表里的那一行，加从哪一刻起读得到它（availableAt，存档自己盖；复盘时不把后来才有的数当成当时就有，0030）。 */
export type IntradayEntry = { row: DatasetRow; availableAt: number }

export type IntradayStore = {
  /** 这个进程现在能不能存（配了数据目录要有写权限；没配的存内存，总是能）。每一轮采样前现问，不记住。 */
  writable(): boolean
  /** 某天存下的行，按分钟从早到晚；没存过是空数组。回放来查时带上回放时刻 replayAt：之后存下的行，可用时间都晚于它。 */
  get(date: string, replayAt?: number): Promise<IntradayEntry[]>
  /** 存一行：不能存、或同一分钟已有行（先存的留着）时不写，返回 false。 */
  put(date: string, row: DatasetRow): Promise<boolean>
}

/**
 * 一行的时间合不合理。写盘、读档、采样三处用同一条，写得进去的一定读得回来。
 * - 可用时间不早于这一行的分钟：那一分钟还没到，不可能有数，回放会读到未来（0030）；
 * - 可用时间跟这一行同一天；
 * - 可用时间（因而这一行的分钟）最多比现在晚一分钟：留给校时回拨与行情时间比本机钟快的那几秒。
 */
const timeFits = (time: number, availableAt: number, date: string, now: number): boolean =>
  availableAt >= time && beijingDate(availableAt) === date && availableAt <= now + MINUTE

/** 存档里的一行对不对：每一列都在、类型对（数可以是 null，missing 可以是 null），是这一天交易时段里的整分钟，date、clock 跟 time 对得上。 */
const isEntry = (value: unknown, date: string): value is IntradayEntry => {
  const entry = value as Partial<IntradayEntry> | null
  if (!entry || !Number.isFinite(entry.availableAt) || !entry.row || typeof entry.row !== 'object') return false
  const row = entry.row
  const typed = CN_INTRADAY_SERIES.fields.every(({ name, type }) => {
    const cell = row[name]
    if (type === 'time') return typeof cell === 'number'
    if (type === 'number') return cell === null || Number.isFinite(cell)
    return typeof cell === 'string' || (name === 'missing' && cell === null)
  })
  if (!typed) return false
  const time = row.time as number
  return (
    time % MINUTE === 0 &&
    inSession(minuteOfDay(time)) &&
    row.date === date &&
    beijingDate(time) === date &&
    row.clock === clockText(time)
  )
}

/** 存档读不出来（不是「没有」）：带原因抛出，调用方不得当成空档。 */
export class IntradayArchiveError extends Error {
  constructor(date: string, cause: unknown) {
    super(unreadableText(date, cause), { cause })
    this.name = 'IntradayArchiveError'
  }
}
const unreadable = (date: string, cause: unknown) => new IntradayArchiveError(date, cause)

export function createIntradayStore(options: {
  dataDir?: string
  /** 数据目录的写权限（history.writeLock）；采样前现问，读、改、写整段在持锁写里做。不写当作一直有。 */
  writer?: WriteLock
  /** 采样用的那个钟（不写是 Date.now；测试车道传车道钟）：盖可用时间、判一行的时间是不是晚于现在。回放钟更早，不能拿来用。 */
  now?: () => number
}): IntradayStore {
  const now = options.now ?? Date.now
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'intraday-series') : null
  const fileOf = (date: string) => join(folder!, `${date}.json`)
  const writer = options.writer ?? ALWAYS_WRITABLE
  const writable = () => folder === null || writer.held()
  /**
   * 只有没配数据目录时用。配了数据目录的一律照磁盘读、不缓存：文件整个原子替换，读到的是完整的旧档或新档，
   * 查过的值不会被内存里另一份换掉（0030）。
   */
  const memory = new Map<string, Map<number, IntradayEntry>>()
  let writing: Promise<void> = Promise.resolve()
  /** 回放查过的最晚时刻（比现在还晚的按现在算）。盖的可用时间晚于它，答过的就不会变：写进去和查询落在同一毫秒时才用得上。 */
  let asked = Number.NEGATIVE_INFINITY

  /**
   * 读那一天的存档。只有文件不存在（ENOENT）才是「那天还没有」；别的读错（权限、占用、IO）与解析错（坏文件、不是数组、有坏行、同一分钟两行）都抛出来，
   * 不当成空：当成空会让下一次存档用只有新一行的文件盖掉原来的一整天（#2374 审查）。
   */
  async function load(date: string): Promise<Map<number, IntradayEntry>> {
    const entries = new Map<number, IntradayEntry>()
    if (!folder) return new Map(memory.get(date))
    let text: string
    try {
      text = await readFile(fileOf(date), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return entries
      throw unreadable(date, error)
    }
    try {
      const list = (JSON.parse(text) as { rows?: unknown } | null)?.rows
      if (!Array.isArray(list)) throw new Error('rows 不是数组')
      for (const entry of list) {
        if (!isEntry(entry, date)) throw new Error('有一行的内容不对')
        if (!timeFits(Number(entry.row.time), entry.availableAt, date, now())) throw new Error('有一行的时间不对')
        const time = Number(entry.row.time)
        if (entries.has(time)) throw new Error(`同一分钟有两行：${clockText(time)}`)
        entries.set(time, entry)
      }
    } catch (error) {
      throw unreadable(date, error)
    }
    return entries
  }
  const sorted = (entries: Map<number, IntradayEntry>) =>
    [...entries.values()].toSorted((a, b) => Number(a.row.time) - Number(b.row.time))

  return {
    writable,
    async get(date, replayAt) {
      if (replayAt !== undefined) asked = Math.max(asked, Math.min(replayAt, now()))
      return sorted(await load(date))
    },
    put(date, row) {
      // 写盘排队：同一时刻只有一个在写，后写的带上先写的。
      const run = async () => {
        const time = Number(row.time)
        const add = async () => {
          const entries = await load(date)
          if (entries.has(time)) return false
          // 盖时刻与换上去是同一步，中间没有 await。行情时间可能比本机钟快几秒：不早于那一分钟。
          const stamped = () => {
            const availableAt = Math.max(now(), time, asked + 1)
            if (!timeFits(time, availableAt, date, now()))
              throw new Error(`这一行的时间不合理，不写：${date} ${clockText(time)}`)
            return entries.set(time, { row, availableAt })
          }
          if (folder) await replaceFile(fileOf(date), () => JSON.stringify({ rows: sorted(stamped()) }))
          else memory.set(date, stamped())
          return true
        }
        // 写盘的读、改、写整段持锁：关仓库等它做完才放锁，改名重试拖多久，接手的进程都在它之后读写。
        if (!folder) return add()
        return (await writer.write(add)) ?? false
      }
      const next = writing.then(run, run)
      writing = next.then(
        () => {},
        () => {},
      )
      return next
    },
  }
}

const numberOf = (cell: unknown): number | null => (typeof cell === 'number' && Number.isFinite(cell) ? cell : null)
const round = (value: number, digits = 2): number => Math.round(value * 10 ** digits) / 10 ** digits
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/* oxlint-disable katana-i18n/no-cjk-literal -- 缺什么的原因，写进表的 missing 列给人看，不进界面的翻译 */
/**
 * 一个池子今天的表现：有涨跌幅的只数、等权平均涨幅、成交额合计。total 是池里该有几只。
 * 空池是只数 0、均值与合计 null；有缺报的把缺了几只写进 missing（均值与合计只算了有数的）；一只涨跌幅都没有时只数是 null，不写 0。
 */
function performance(label: string, total: number, rows: readonly DatasetRow[], missing: string[]) {
  const changes = rows.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  const amounts = rows.map((row) => numberOf(row.amount)).filter((value) => value !== null)
  if (changes.length < total || amounts.length < total)
    missing.push(
      `${label} ${total} 只里 ${total - changes.length} 只没有涨跌幅、${total - amounts.length} 只没有成交额，均值与合计只算了有数的`,
    )
  return {
    count: total === 0 ? 0 : changes.length || null,
    change: changes.length > 0 ? round(mean(changes)) : null,
    amount: amounts.length > 0 ? amounts.reduce((sum, value) => sum + value, 0) : null,
  }
}

/** 昨日涨停的票：全部，和其中昨天 2 板及以上的。昨日连板数是空的分不了组，写进 missing。 */
function prevLimitUpPools(rows: readonly DatasetRow[], missing: string[]) {
  const pool = performance('昨日涨停', rows.length, rows, missing)
  const streaks = rows.filter((row) => (numberOf(row.prevStreak) ?? 0) >= 2)
  const unknown = rows.filter((row) => numberOf(row.prevStreak) === null).length
  if (unknown > 0) missing.push(`昨日涨停里 ${unknown} 只没有昨日连板数，昨日连板那几列不含它们`)
  const streak =
    unknown > 0 && streaks.length === 0
      ? { count: null, change: null, amount: null }
      : performance('昨日连板', streaks.length, streaks, missing)
  return { pool, streak }
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 一块数据取不到：原因，和那一块的列。 */
export type Gap = string

export type RowInput = {
  date: string
  /** 这一行描述的那一分钟。 */
  time: number
  /** 全市场快照的行。 */
  snapshot: readonly DatasetRow[]
  /** cn.sentiment 今天的那一行；取不到是原因。 */
  sentiment: DatasetRow | Gap
  /** cn.prevLimitUp 今天的行；取不到是原因。 */
  prevLimitUp: readonly DatasetRow[] | Gap
  /** 往前一个交易日的炸板池里的品种；取不到是原因。 */
  prevBroken: ReadonlySet<string> | Gap
  /** 取到了、但来源写着「不全」的表：各一句原因（例如市场维度还没取到、情绪分是空）。原样进 missing，不让残缺的表看着完整。 */
  incomplete?: readonly Gap[]
}

/** 一分钟的行（纯函数）：算法与口径见 wire/cn/intraday-series.ts。 */
export function intradayRow(input: RowInput): DatasetRow {
  const missing: string[] = []
  // 停牌（没有成交量、涨跌幅是 0 或没有）不计：口径同情绪分的 cnMarketMetrics（market/cn-pools-derived.ts）。
  const live = input.snapshot.filter(
    (row) => (numberOf(row.volume) ?? 0) > 0 || (numberOf(row.changePercent) ?? 0) !== 0,
  )
  const changes = live.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  const breadth =
    changes.length > 0
      ? {
          rising: changes.filter((value) => value > 0).length,
          unchanged: changes.filter((value) => value === 0).length,
          falling: changes.filter((value) => value < 0).length,
        }
      : { rising: null, unchanged: null, falling: null }
  const unquoted = input.snapshot.filter((row) => numberOf(row.changePercent) === null).length
  /* oxlint-disable katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译 */
  if (changes.length === 0) missing.push('全市场快照里没有涨跌幅')
  else if (unquoted > 0) missing.push(`全市场快照有 ${unquoted} 只没有涨跌幅，涨平跌家数不含它们`)
  /* oxlint-enable katana-i18n/no-cjk-literal */

  const sentiment = typeof input.sentiment === 'string' ? null : input.sentiment
  if (typeof input.sentiment === 'string') missing.push(input.sentiment)
  const blank = (['limitUp', 'limitDown', 'broken', 'emotionScore'] as const).filter(
    (name) => sentiment && numberOf(sentiment[name]) === null,
  )
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
  if (blank.length > 0) missing.push(`市场情绪表里 ${blank.join('、')} 是空的`)
  const limitUp = numberOf(sentiment?.limitUp)
  const broken = numberOf(sentiment?.broken)
  const settle = limitUp !== null && broken !== null && limitUp + broken > 0 ? limitUp + broken : null

  const prevLimitUp = typeof input.prevLimitUp === 'string' ? null : input.prevLimitUp
  if (typeof input.prevLimitUp === 'string') missing.push(input.prevLimitUp)
  const prev = prevLimitUp ? prevLimitUpPools(prevLimitUp, missing) : null

  const prevBroken = typeof input.prevBroken === 'string' ? null : input.prevBroken
  if (typeof input.prevBroken === 'string') missing.push(input.prevBroken)
  // 炸板池里今天快照上没有这一只的，也算缺报。
  const brokenPool = prevBroken
    ? performance(
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        '昨日炸板池',
        prevBroken.size,
        input.snapshot.filter((row) => prevBroken.has(String(row.symbol))),
        missing,
      )
    : null

  missing.push(...(input.incomplete ?? []))

  return {
    time: input.time,
    clock: clockText(input.time),
    date: input.date,
    ...breadth,
    limitUp,
    limitDown: numberOf(sentiment?.limitDown),
    broken,
    brokenRate: settle !== null && broken !== null ? round((broken / settle) * 100) : null,
    emotionScore: numberOf(sentiment?.emotionScore),
    prevLimitUpCount: prev?.pool.count ?? null,
    prevLimitUpChange: prev?.pool.change ?? null,
    prevLimitUpAmount: prev?.pool.amount ?? null,
    prevStreakCount: prev?.streak.count ?? null,
    prevStreakChange: prev?.streak.change ?? null,
    prevStreakAmount: prev?.streak.amount ?? null,
    prevBrokenCount: brokenPool?.count ?? null,
    prevBrokenChange: brokenPool?.change ?? null,
    prevBrokenAmount: brokenPool?.amount ?? null,
    missing: missing.length > 0 ? missing.join('; ') : null,
  }
}

class NoSeriesError extends WireError {
  constructor(code: 'not_ready' | 'source_unsupported' | 'non_trading_day', text: string) {
    super('source_error', text, { code, text })
  }
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 缺什么的原因，写进表的 missing 列给人看，不进界面的翻译 */
const LABEL = {
  sentiment: '市场情绪（涨停、跌停、炸板、情绪分）',
  emptySentiment: '市场情绪是空表',
  prevLimitUp: '昨日涨停今日表现',
  prevBroken: '昨日炸板池',
  snapshot: '全市场快照',
} as const

const unreadableText = (date: string, cause: unknown) =>
  `盘中序列存档 ${date}.json 读不出来（原文件没动）：${cause instanceof Error ? cause.message : String(cause)}`
const oldQuoteReason = (asOf: number, today: string) =>
  `全市场快照的行情时刻 ${new Date(asOf + BEIJING).toISOString().slice(0, 19)}（北京时间）不在 ${today} 的交易时段内，上游还给着旧数，不存`
const gaveUpText = (today: string, minute: number, retry: boolean, reason: string) =>
  `A 股盘中序列：${today} ${clockText(minute)} 还没存${retry ? '，下一秒再问' : '，这一分钟放弃'}：${reason}`
const incompleteNote = (label: string, text: string) => `${label}不全：${text}`
const staleNote = (label: string, asOf: number, minute: number) =>
  `${label}的行情时间 ${clockText(asOf)} 不在 ${clockText(minute)} 这一分钟（拿到的是上一轮缓存里的旧表）`
const aheadReason = (asOf: number) => `全市场快照的行情时间 ${clockText(asOf)} 比本机钟快超过一分钟，不存`
const noQuoteNote = (asOf: number) =>
  `全市场快照里没有一只票有报价（行情时间 ${clockText(asOf)} 是抓取时刻、不是行情时间），不存`
/* oxlint-enable katana-i18n/no-cjk-literal */

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type IntradaySeriesOptions = {
  store: IntradayStore
  /**
   * 这个范围的主时钟（正式服务与开发服务是 systemClock，测试车道是车道自己的钟）。只有用这个钟打开的数据源采样写档；
   * 用别的钟打开的（回放，sources.ts 的 createScope）只读，看到的只有那一刻已经可用的行（0030）。
   */
  live: ServiceClock
  log?: (message: string, error?: unknown) => void
}

/** 一个适配器包上盘中分钟序列。用主时钟打开的数据源对象一打开就开始每分钟存；cn.intradaySeries 从存档读，别的数据集原样透传。 */
export function withIntradaySeries(adapter: SourceAdapter, options: IntradaySeriesOptions): SourceAdapter {
  const { store, live, log } = options
  return {
    ...adapter,
    info() {
      const info = adapter.info()
      const datasets = info.datasets ?? []
      return datasets.some((spec) => spec.id === CN_INTRADAY_SERIES.id)
        ? info
        : { ...info, datasets: [...datasets, intradaySeriesSpec()] }
    },
    open(clock: ServiceClock) {
      const source = adapter.open(clock)
      const inner = source.query
      if (!inner) return source
      const query = inner.bind(source)
      /** 快照已是这一分钟的、别的表还没跟上时留下的快照：重试只等别的表，不再另取一张（另取会跟池子的缓存一起过期，永远差一分钟）。 */
      let held: DatasetTable | null = null
      /** 往日的炸板池品种不会变（定了的存档），取到了、而且表是全的，就记住。 */
      const brokenOf = new Map<string, ReadonlySet<string>>()
      let round: Promise<void> | null = null
      /** 最近存下的一行是哪一分钟；这一分钟（或更晚）有了就不再取。 */
      let lastStored = Number.NEGATIVE_INFINITY
      /** 这一分钟放弃了（取失败、或一块取失败又等不到新表）：下一分钟再来，不每秒重试。 */
      let giveUp = Number.NEGATIVE_INFINITY
      /** 这一分钟的「没存」原因写过日志了：每秒重试时不每秒写。 */
      let noted = Number.NEGATIVE_INFINITY

      async function table(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
        return query(dataset, params, new AbortController().signal)
      }

      /** 取一块；失败变成原因（这一块的列留空、missing 写原因），不让整行丢掉。 */
      async function part<T>(label: string, run: () => Promise<T>): Promise<T | Gap> {
        try {
          return await run()
        } catch (error) {
          return new Error(`${label}没取到：${messageOf(error)}`).message
        }
      }

      type Outcome = { stored: true } | { stored: false; retry: boolean; reason: string }

      async function capture(today: string, minute: number): Promise<Outcome> {
        const previous = previousTradingDay(today, 'cn')
        const notes: Gap[] = []
        const note = (label: string, got: DatasetTable) => {
          const text = got.source.incomplete
          if (typeof text === 'string' && text !== '') notes.push(incompleteNote(label, text))
        }
        const kept = held && held.asOf >= minute ? held : null
        // 四张表一起问，不等快照（#2374 复查）：池子的缓存从发请求算起也是 60 秒，等快照回来再问，会拿到上一轮的池子。
        const [snapshot, sentiment, prevLimitUp, prevBroken] = await Promise.all([
          kept ?? table('cn.snapshot', {}),
          part(LABEL.sentiment, () => table('cn.sentiment', {})),
          part(LABEL.prevLimitUp, () => table('cn.prevLimitUp', {})),
          part(LABEL.prevBroken, async () => {
            const known = brokenOf.get(previous)
            if (known) return known
            const got = await table('cn.broken', { date: previous })
            const symbols = new Set(got.rows.map((row) => String(row.symbol)))
            // 来源写着不全的表不记住：下一分钟重读，别把残缺的当成往日定了的。
            if (got.source.incomplete === undefined) brokenOf.set(previous, symbols)
            else note(LABEL.prevBroken, got)
            return symbols
          }),
        ])
        const failed = [sentiment, prevLimitUp, prevBroken].some((got) => typeof got === 'string')

        if (beijingDate(snapshot.asOf) !== today || !inSession(minuteOfDay(snapshot.asOf)))
          return {
            stored: false,
            retry: !failed,
            reason: oldQuoteReason(snapshot.asOf, today),
          }
        // 腾讯成功返回了空结果：快照的 asOf 是抓取时刻（datasets.ts），不是行情时间。没有任何一只票有报价的，不存这一分钟。
        if (!snapshot.rows.some((row) => numberOf(row.changePercent) !== null || numberOf(row.last) !== null))
          return { stored: false, retry: !failed, reason: noQuoteNote(snapshot.asOf) }
        // 行情钟比本机钟快出太多：存下去读档会拒掉。这一分钟不存；这张快照也不能留着等别的表（会一连几分钟不重取）。
        const storedAt = clock.now()
        if (!timeFits(Math.floor(snapshot.asOf / MINUTE) * MINUTE, Math.max(storedAt, snapshot.asOf), today, storedAt))
          return { stored: false, retry: false, reason: aheadReason(snapshot.asOf) }
        // 四块数要是同一分钟的：这一行记在快照行情时间那一分钟，它不早于这一轮的分钟；别的表的行情时间要落在同一分钟（昨日炸板池是往日定了的，不比）。
        const time = Math.floor(snapshot.asOf / MINUTE) * MINUTE
        const tables: [string, DatasetTable | Gap][] = [
          [LABEL.snapshot, snapshot],
          [LABEL.sentiment, sentiment],
          [LABEL.prevLimitUp, prevLimitUp],
        ]
        for (const [label, got] of tables) {
          if (typeof got === 'string') continue
          const wanted = Math.max(minute, time)
          if (Math.floor(got.asOf / MINUTE) * MINUTE !== wanted) {
            // 快照够新、只是别的表没跟上：留着它。
            if (time >= minute) held = snapshot
            return { stored: false, retry: !failed, reason: staleNote(label, got.asOf, wanted) }
          }
        }

        note(LABEL.snapshot, snapshot)
        if (typeof sentiment !== 'string') note(LABEL.sentiment, sentiment)
        if (typeof prevLimitUp !== 'string') note(LABEL.prevLimitUp, prevLimitUp)
        const row = intradayRow({
          date: today,
          time,
          snapshot: snapshot.rows,
          sentiment: typeof sentiment === 'string' ? sentiment : (sentiment.rows[0] ?? LABEL.emptySentiment),
          prevLimitUp: typeof prevLimitUp === 'string' ? prevLimitUp : prevLimitUp.rows,
          prevBroken,
          incomplete: notes,
        })
        const written = await store.put(today, row)
        lastStored = Math.max(lastStored, time)
        if (written) log?.(`A 股盘中序列：存下了 ${today} ${clockText(time)}`)
        return { stored: true }
      }

      async function tick() {
        const now = clock.now()
        const today = beijingDate(now)
        if (!isTradingDay(today, 'cn') || !inSession(minuteOfDay(now))) return
        const minute = Math.floor(now / MINUTE) * MINUTE
        // 这一分钟（或更晚的）已经有行了，或者放弃了：等下一分钟。
        if (lastStored >= minute || giveUp === minute) return
        try {
          // 数据目录归另一个进程写：不采样。写权限按这一分钟当时的判断，之前没存的不补。
          if (!store.writable()) return
          const outcome = await capture(today, minute)
          if (outcome.stored) return
          if (!outcome.retry) giveUp = minute
          if (noted !== minute) {
            noted = minute
            log?.(gaveUpText(today, minute, outcome.retry, outcome.reason))
          }
        } catch (error) {
          // 取不到快照、或存不进去（存档读不出来也走这里，原文件没动）：这一分钟补不回来，记一行日志，下一分钟照常取，不每秒重试。
          giveUp = minute
          log?.(`A 股盘中序列：${today} ${clockText(minute)} 这一分钟没存上`, error)
        }
      }

      // 跑的时候又到点：不另起一轮，交回正在跑的那一轮（全市场快照真上游要二十来秒到近一分钟）。真时钟不看返回值；测试的手动时钟拿它等这一轮跑完。
      function run(): Promise<void> {
        round ??= tick()
          .catch((error: unknown) => log?.('A 股盘中序列：这一轮出错', error))
          .finally(() => {
            round = null
          })
        return round
      }
      if (clock === live) {
        void run()
        clock.every(SECOND, run)
      }

      /** 不写 date：今天（交易日且过了 09:30），否则上一个交易日；写了的还没到、不是交易日、盘前的今天抛原因。 */
      function dateOf(requested: string | undefined, now: number): string {
        const today = beijingDate(now)
        const opened = minuteOfDay(now) >= SESSIONS[0].from
        const date = requested ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
        if (date > today || (date === today && !opened))
          throw new NoSeriesError('not_ready', `${date} 的盘中序列还没有（09:30 开盘后才有第一分钟）`)
        if (!isTradingDay(date, 'cn')) throw new NoSeriesError('non_trading_day', `${date} 不是交易日`)
        return date
      }

      return {
        ...source,
        async query(dataset, params, signal) {
          if (dataset !== CN_INTRADAY_SERIES.id) return query(dataset, params, signal)
          const parsed = CN_INTRADAY_SERIES.params.safeParse(params)
          if (!parsed.success)
            throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
          const now = clock.now()
          const date = dateOf((parsed.data as { date?: string }).date, now)
          const stored = await store.get(date, clock === live ? undefined : now).catch((error: unknown) => {
            // 存档读不出来不是「那天没有」：写明是读不出来，原文件没动，不当成空。
            throw new WireError('source_error', messageOf(error), { code: 'error', text: messageOf(error) })
          })
          // 那一刻还没存下的行不给：回放钟比主钟早，不能看到后来才有的数。
          const entries = stored.filter((entry) => entry.availableAt <= now)
          if (entries.length === 0) {
            if (date === beijingDate(now) && now < settledAt(date))
              throw new NoSeriesError(
                'not_ready',
                `${date} 还没存到第一分钟（开盘后每分钟存一行；A 股数据源被用到之后才开始存，服务开着但没人用过它就不存）`,
              )
            throw new NoSeriesError(
              'source_unsupported',
              `${date} 这一天没有盘中分钟序列（上游只给此刻的数，服务那天没开着、或每分钟的取数都失败的补不回来）`,
            )
          }
          const last = entries.at(-1)!
          const settled = now >= settledAt(date)
          const short = SESSION_MINUTES - entries.length
          return {
            dataset: CN_INTRADAY_SERIES.id,
            asOf: Number(last.row.time),
            availableAt: last.availableAt,
            source: {
              provider: 'local-archive',
              fallback: false,
              // 收盘后少于 242 行：写缺几分钟，缺的那几分钟没有行（不悄悄少行）。
              ...(settled && short > 0
                ? {
                    incomplete: new Error(
                      `${date} 只存了 ${entries.length} 分钟，缺 ${short} 分钟（${SESSION_MINUTES} 分钟里；服务没开着或那一分钟取数失败），缺的分钟没有行，不补、不插值`,
                    ).message,
                  }
                : {}),
            },
            rows: entries.map((entry) => entry.row),
          }
        },
      }
    },
  }
}
