// SPDX-License-Identifier: AGPL-3.0-only
// 全市场日线存档（#2167，跟踪票 #2164）：区间涨跌、RPS、百日新高都要「每只股票最近一年的日线」，上游里没有一次给全市场的接口，
// 逐只问腾讯要五千多个请求（2026-11-20 实测每只约 1.2 秒，串行一个多小时），所以用通达信官网的每日盘后包（tdx-package.ts）：一个交易日一个文件，
// 沪深京全部证券的不复权开高低收、量、额和昨收。2026-11-20 从本机实测：往回到 2022-05 的包都在（200，约 1.8–2.7MB，每个 9–24 秒），
// 回补 260 个交易日约 40–60 分钟（在后台、不挤前台请求），之后每天只多一个。
// - 存什么：本地湖的 daily_raw 表（@katanaview/data-engine，决策记录 0061，#2499），一个交易日一个 Parquet 文件，湖在数据目录的 data/lake/ 下。
//   只留股票（目录规则 toInstrument 认得出板块的）；每行带来源（source，现在是 tdx，换来源时由写的一方给）、as_of（那天 15:00）、available_at（我们拿到的时刻）。
//   不存原包。没给数据目录就只在内存里。旧的 ashare/day-bars/{日期}.json.gz 在头一次用到存档时导进湖，导完一个删一个（不留两套）。
// - 昨收是交易所口径的（除权除息后的参考价），所以涨幅逐日用 收 ÷ 昨收 连乘，除权那天不会被当成大跌；这样算的是不含现金分红的价格涨幅，跟涨跌幅同口径。
// - 写进湖之前过一遍检查（day-check.ts），没过就当没取到。
// - 取不到：404 是那天没有包。休市日历（TRADING_CALENDARS.cn）覆盖 2015–2027 年（2027 是预排），这些年里本来就只取交易日，404 一律算失败：
//   过 30 分钟再试、照算缺（上游改地址、停发、代理回 404 都不能当休市吞掉）。只有日历覆盖不到的年份只排除得了周末，三天前的日子 404 当休市记进
//   missing.json 不再问。2026-12-30 实取 2025-12-01 起的包，交易日没有一天 404（当天的还没发布除外）。
//   一轮里连着 3 天 404、上游不通或写不进湖，这一轮就停。没存到的日子就是没有，算的时候那天缺了就整只票不排名，不拿别的日子顶、不插值。
// - 什么时候取：服务开着每分钟看一次，从最近一个已发布的交易日往回，把最近 KEEP_DAYS 个交易日里还没存的一个一个取（最新的先取），取完一个再取下一个。
//   存下的不再按 KEEP_DAYS 清：湖里的历史只增不减，KEEP_DAYS 只是默认回补多少天、算的时候读多少天。

import { readFile, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { openLake, textValues, type Lake, type LakeFrame } from '@katanaview/data-engine'
import type { Message } from '@katanaview/market/wire/message'
import { isTradingDay } from '@katanaview/market/rules'
import { TRADING_CALENDARS } from '@katanaview/market/rules-cn'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import { UpstreamError, type Provider } from '../http.ts'
import { checkDay, NEIGHBOR_DAYS, type Neighbor } from './day-check.ts'
import { dayBarsState, type DayBarsStatus } from './day-status.ts'
import { beijingDate, isoDate } from './periods.ts'
import { closeOf } from './pools.ts'
import { refOf, toInstrument } from './symbols.ts'
import { createHeavyQueue, type HeavyQueue } from './heavy-queue.ts'
import { parsePackageSteps, TDX_PACKAGE_URL, type PackageRow } from './tdx-package.ts'
import { parseJsonUnknown } from '../../safe-json.ts'
import { ALWAYS_WRITABLE, type WriteLock } from '../../warehouse/write-lock.ts'
import { replaceFile } from './replace-file.ts'

const DAY = 86_400_000
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
/** 默认回补、算的时候读多少个交易日：RPS 250 要 250 天的涨幅，再多一天算前一天的 RPS（新入池 / 出池），再留几天余量。更早的历史由用户触发往前补（#2499 第 4 步）。 */
export const KEEP_DAYS = 260
/** 包 17 点前后发布（directory.ts）；17:30 之后才找当天的。 */
export const PUBLISH_AFTER = 17 * 60 + 30
/** 失败后再试的间隔：同 daily.ts 的 RETRY_MS。 */
const RETRY_MS = 30 * MINUTE
/** 日历覆盖不到的年份里，这么多天以前的日子 404 就当休市。 */
const HOLIDAY_AFTER_DAYS = 3
/** 一轮里连着这么多天 404 就当上游不通。 */
const ABSENT_STREAK = 3

/** 这一年有没有休市表：有的话 isTradingDay 说了算，404 不能当休市。 */
const inCalendar = (date: string) => TRADING_CALENDARS.cn![Number(date.slice(0, 4))] !== undefined

/** 错误原文给界面看之前去掉本机路径（盘符、UNC、/ 开头的绝对路径）；日志里留全的。 */
export function withoutPaths(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|(?<![\w:/.])\/(?=[\w.]))[^'"\n]*/g, '…')
}

/** 一天里的一只票：[ref, 简称, 开, 高, 低, 收, 昨收, 量, 额]。 */
export type DayRow = readonly [string, string, number, number, number, number, number, number, number]
/** 一天的全市场日线。source 是这一天的数从哪来（连接器的 id）；不写按 tdx（通达信盘后包）。 */
export type DayFile = { date: string; rows: DayRow[]; source?: string }

/** 盘后包的一行 → 存档的一行；不是股票（ETF、指数、基金）不存。 */
export function dayRowOf(row: PackageRow): DayRow | null {
  const instrument = toInstrument(row, row.name)
  if (!instrument?.board) return null
  return [refOf(row), row.name, row.open, row.high, row.low, row.close, row.prevClose, row.volume, row.amount]
}

/** 一只票一天的日线：不复权，量是股。 */
export type SymbolDay = {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number
}

export type DayBarsStore = {
  /** 已存的交易日，从早到晚。 */
  days(): Promise<string[]>
  /** 存档版本号：每次成功写入都会递增，缓存键用来识别同日覆盖。 */
  version(): Promise<number>
  read(date: string): Promise<DayFile | null>
  /** from 那天（含）以后存下的全部，从早到晚；一次读出来，不一天一天问。 */
  readFrom(from: string): Promise<DayFile[]>
  /** 一只票存下的全部日线，从早到晚；湖里按代码过滤，不把整个市场读进内存。 */
  readSymbol(ref: string): Promise<SymbolDay[]>
  previousCloses(ref: string, from: string, to: string): Promise<Map<string, number>>
  /** 写一天（已有就整天替换）。一行都没有的不写：没有数就是没有这一天，不存空的。 */
  write(file: DayFile): Promise<void>
  /** 记着「这天没有包」的日子（休市）。日历里写着交易日的不算：那些以日历为准。 */
  missing(): Promise<Record<string, string>>
  markMissing(date: string, reason: string): Promise<void>
}

/** 湖在数据目录下的位置（用户 2026-11-30 定：data/lake/，跟 data/connectors/ 并排）。 */
export const lakeDirOf = (dataDir: string) => join(dataDir, 'data', 'lake')

const DEFAULT_SOURCE = 'tdx'
const LAKE_COLUMNS = [
  'date',
  'symbol',
  'name',
  'open',
  'high',
  'low',
  'close',
  'prev_close',
  'volume',
  'amount',
  'source',
]

/** 湖里读出来的帧（先日期后代码）切成一天一份。 */
/** 读多天时一段读几天。 */
const READ_DAYS = 20

function dayFilesOf(frame: LakeFrame): DayFile[] {
  const dates = textValues(frame.columns.date)
  const symbols = textValues(frame.columns.symbol)
  const names = textValues(frame.columns.name)
  const sources = textValues(frame.columns.source)
  const number = (name: string) => frame.columns[name] as Float64Array
  const [open, high, low, close, prev, volume, amount] = [
    number('open'),
    number('high'),
    number('low'),
    number('close'),
    number('prev_close'),
    number('volume'),
    number('amount'),
  ]
  const files: DayFile[] = []
  for (let at = 0; at < frame.rows; at++) {
    const date = dates[at]!
    let file = files.at(-1)
    if (file?.date !== date) {
      file = { date, rows: [], source: sources[at] ?? DEFAULT_SOURCE }
      files.push(file)
    }
    file.rows.push([
      symbols[at]!,
      names[at] ?? '',
      open[at],
      high[at],
      low[at],
      close[at],
      prev[at],
      volume[at],
      amount[at],
    ])
  }
  return files
}

async function appendDay(lake: Lake, file: DayFile, availableAt: number): Promise<void> {
  const pick = (index: 2 | 3 | 4 | 5 | 6 | 7 | 8) => Float64Array.from(file.rows, (row) => row[index])
  const source = file.source ?? DEFAULT_SOURCE
  await lake.append('daily_raw', file.date, {
    symbol: file.rows.map((row) => row[0]),
    name: file.rows.map((row) => row[1]),
    open: pick(2),
    high: pick(3),
    low: pick(4),
    close: pick(5),
    prev_close: pick(6),
    volume: pick(7),
    amount: pick(8),
    source: file.rows.map(() => source),
    // 这一天的数说的是收盘（15:00）时的事；拿到它的时刻另记，复盘时不把后来才有的数当成当时就有。
    as_of: Float64Array.from(file.rows, () => closeOf(file.date)),
    available_at: Float64Array.from(file.rows, () => availableAt),
  })
}

export function createDayBarsStore(options: {
  dataDir?: string
  /** 数据目录的写权限（history.writeLock），每次写的时候现问；不给就是能写。 */
  writer?: WriteLock
  now?: () => number
  log?: (message: string, error?: unknown) => void
}): DayBarsStore {
  const writer = options.writer ?? ALWAYS_WRITABLE
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'day-bars') : null
  const now = options.now ?? Date.now
  const memory = new Map<string, DayFile>()
  /** 没拿到写锁（或没有数据目录）时记的缺失表：只留在本进程内存里，不盖盘上的 missing.json。 */
  const localAbsent: Record<string, string> = {}
  const missingFile = () => join(folder!, 'missing.json')
  let memoryVersion = 0
  let savingMissing: Promise<void> = Promise.resolve()
  let migrated = false
  let ready: Promise<Lake> | null = null

  async function readMissingFile(): Promise<Record<string, string>> {
    if (!folder) return {}
    try {
      const parsed = parseJsonUnknown(await readFile(missingFile(), 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? { ...(parsed as Record<string, string>) }
        : {}
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        options.log?.('A 股日线存档：missing.json 读不出来，当作没有', error)
      return {}
    }
  }

  /**
   * 旧存档（一天一个 {日期}.json.gz）导进湖：湖里已经有的那天不覆盖，导进去（或本来就有）之后删旧文件。
   * 拿到它的时刻用旧文件的修改时间。读不出来的文件留着不删、记一条日志，那一天当没有，回补会重新取。
   * 中途断了下次接着导：导完的已经删了，没导完的还在。
   */
  async function migrateNow(lake: Lake) {
    if (migrated) return
    let names: string[]
    try {
      names = (await readdir(folder!)).filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name)).sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        migrated = true
        return
      }
      throw error
    }
    if (names.length === 0) {
      migrated = true
      return
    }
    const have = new Set(await lake.days('daily_raw'))
    let moved = 0
    for (const name of names) {
      const date = name.slice(0, 10)
      const path = join(folder!, name)
      try {
        if (!have.has(date)) {
          const parsed = parseJsonUnknown(gunzipSync(await readFile(path)).toString('utf8')) as Partial<DayFile> | null
          if (parsed?.date !== date || !Array.isArray(parsed.rows)) throw new Error('not a day-bars file')
          // 旧存档允许空的一天；湖里没有数就是没有这一天。
          // 修改时间在有的文件系统上带小数毫秒；湖里的时刻是整数毫秒。
          if (parsed.rows.length > 0)
            await appendDay(lake, { date, rows: parsed.rows }, Math.floor((await stat(path)).mtimeMs))
        }
        await rm(path, { force: true })
        moved++
      } catch (error) {
        options.log?.(`A 股日线存档：旧文件 ${name} 导不进湖，留着没删，这一天当没有`, error)
      }
    }
    migrated = true
    options.log?.(`A 股日线存档：${moved} 个旧的 json.gz 导进了湖（共 ${names.length} 个）`)
  }

  /** 开湖并导完旧存档（持锁时才导）；只做一次，之后的读写都等它。 */
  function lakeOf(): Promise<Lake> {
    ready ??= (async () => {
      const lake = openLake(lakeDirOf(options.dataDir!))
      await writer.write(() => migrateNow(lake))
      return lake
    })()
    // 开湖失败（比如别的进程占着）不记住：下次再试。
    ready.catch(() => {
      ready = null
    })
    return ready
  }

  return {
    async days() {
      if (!folder) return [...memory.keys()].sort()
      const disk = await (await lakeOf()).days('daily_raw')
      return memory.size === 0 ? disk : [...new Set([...disk, ...memory.keys()])].sort()
    },
    async version() {
      if (!folder) return memoryVersion
      // 没拿到写锁的那几天只在内存里，也要让按版本缓存的矩阵重算
      return (await lakeOf()).version() + memoryVersion
    },
    async read(date) {
      const own = memory.get(date)
      if (own || !folder) return own ?? null
      const lake = await lakeOf()
      return dayFilesOf(await lake.scan('daily_raw', { from: date, to: date, columns: LAKE_COLUMNS }))[0] ?? null
    },
    async readFrom(from) {
      if (!folder)
        return [...memory.values()].filter((file) => file.date >= from).sort((a, b) => a.date.localeCompare(b.date))
      const lake = await lakeOf()
      // 整段一次读出来再拼成逐行要连着占半秒（5600 只 × 260 天）：按段读，段与段之间让出事件循环（#3465）。
      const days = (await lake.days('daily_raw')).filter((day) => day >= from)
      const files: DayFile[] = []
      for (let at = 0; at < days.length; at += READ_DAYS) {
        const to = days[Math.min(at + READ_DAYS, days.length) - 1]!
        files.push(...dayFilesOf(await lake.scan('daily_raw', { from: days[at]!, to, columns: LAKE_COLUMNS })))
        await new Promise((resolve) => setImmediate(resolve))
      }
      if (memory.size === 0) return files
      const byDate = new Map(files.map((file) => [file.date, file]))
      for (const [date, file] of memory) if (date >= from) byDate.set(date, file)
      return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
    },
    async previousCloses(ref, from, to) {
      const prices = new Map<string, number>()
      if (folder) {
        const lake = await lakeOf()
        const { columns, rows } = await lake.scan('daily_raw', {
          from,
          to,
          symbols: [ref],
          columns: ['date', 'prev_close'],
        })
        const dates = textValues(columns.date)
        const values = columns.prev_close as Float64Array
        for (let at = 0; at < rows; at++) prices.set(dates[at]!, values[at]!)
      }
      for (const [date, file] of memory) {
        if (date < from || date > to) continue
        const row = file.rows.find((item) => item[0] === ref)
        if (row) prices.set(date, row[6])
      }
      return prices
    },
    async readSymbol(ref) {
      const fromMemory = (file: DayFile): SymbolDay[] =>
        file.rows
          .filter((row) => row[0] === ref)
          .map(([, , open, high, low, close, , volume, amount]) => ({
            date: file.date,
            open,
            high,
            low,
            close,
            volume,
            amount,
          }))
      if (!folder) return [...memory.values()].sort((a, b) => a.date.localeCompare(b.date)).flatMap(fromMemory)
      const lake = await lakeOf()
      const columns = ['date', 'open', 'high', 'low', 'close', 'volume', 'amount']
      const frame = await lake.scan('daily_raw', { symbols: [ref], columns })
      const dates = textValues(frame.columns.date)
      const of = (name: string) => frame.columns[name] as Float64Array
      const byDate = new Map<string, SymbolDay>()
      for (let at = 0; at < frame.rows; at++) {
        const date = dates[at]!
        byDate.set(date, {
          date,
          open: of('open')[at]!,
          high: of('high')[at]!,
          low: of('low')[at]!,
          close: of('close')[at]!,
          volume: of('volume')[at]!,
          amount: of('amount')[at]!,
        })
      }
      for (const file of memory.values()) for (const day of fromMemory(file)) byDate.set(day.date, day)
      return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
    },
    async write(file) {
      if (file.rows.length === 0) throw new Error(`${file.date} 一行都没有，不存空的一天`)
      if (!folder) {
        memory.set(file.date, file)
        memoryVersion++
        return
      }
      const stored = await writer.write(async () => {
        const lake = await lakeOf()
        if (!migrated) await migrateNow(lake)
        await appendDay(lake, file, now())
        return true
      })
      if (stored) memory.delete(file.date)
      else {
        memory.set(file.date, file)
        memoryVersion++
      }
    },
    async missing() {
      const merged = folder ? { ...(await readMissingFile()), ...localAbsent } : { ...localAbsent }
      // 旧版本会把交易日的 404 记成休市：读的时候不算数。
      return Object.fromEntries(
        Object.entries(merged).filter(([date]) => !(inCalendar(date) && isTradingDay(date, 'cn'))),
      )
    },
    markMissing(date, reason) {
      const run = savingMissing.then(async () => {
        if (!folder) {
          localAbsent[date] = reason
          return
        }
        const stored = await writer.write(async () => {
          const disk = await readMissingFile()
          disk[date] = reason
          await replaceFile(missingFile(), JSON.stringify(disk))
          return true
        })
        if (stored) delete localAbsent[date]
        else localAbsent[date] = reason
      })
      savingMissing = run.catch(() => {})
      return run
    },
  }
}

/** 取某天的盘后包；那天没有包（404）返回 null。不存原包，也不用 directory.ts 的「只留最新一个」。 */
export function createDayPackageFetcher(
  provider: Provider,
  url = TDX_PACKAGE_URL,
  heavy: HeavyQueue = createHeavyQueue(),
) {
  return (date: string): Promise<PackageRow[] | null> => {
    const ymd = date.replaceAll('-', '')
    return provider.optional(`${url}${ymd}.zip`, (body) => heavy.steps(() => parsePackageSteps(body, ymd)))
  }
}

/** 最近一个该有包的交易日：17:30 之前从上一个交易日算起。 */
export function latestPackageDay(now: number): string {
  const local = new Date(now + BEIJING)
  let at = Date.parse(`${beijingDate(now)}T00:00:00Z`)
  if (local.getUTCHours() * 60 + local.getUTCMinutes() < PUBLISH_AFTER) at -= DAY
  for (let guard = 0; guard < 40; guard++, at -= DAY) if (isTradingDay(isoDate(at), 'cn')) return isoDate(at)
  return isoDate(at)
}

/** 从 latest 往回数的 count 个交易日，从晚到早（最新的先取）。 */
export function wantedDays(latest: string, count = KEEP_DAYS): string[] {
  const days: string[] = []
  let at = Date.parse(`${latest}T00:00:00Z`)
  for (let guard = 0; days.length < count && guard < count * 3; guard++, at -= DAY)
    if (isTradingDay(isoDate(at), 'cn')) days.push(isoDate(at))
  return days
}

export type DayBarsOptions = {
  store: DayBarsStore
  fetchDay: (date: string) => Promise<PackageRow[] | null>
  /** fetchDay 的数从哪来（连接器的 id），记进每一行；不写是 tdx。换来源时由接线的一方给，这里不写死（#2499 的补充）。 */
  source?: string
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type DayBars = {
  /** 开始每分钟补一次；返回停止函数。 */
  start(clock: ServiceClock): () => void
  /** 补一轮（测试直接调）。 */
  sync(): Promise<void>
  /** 最近 KEEP_DAYS 个交易日里存下的，从早到晚（更早的存着，默认不读）；给了更早的 from 就从那天读起（不缓存）。 */
  load(from?: string): Promise<DayFile[]>
  /** 只读的现状，给界面。 */
  status(): Promise<DayBarsStatus>
}

export function createDayBars(options: DayBarsOptions): DayBars {
  const { store, fetchDay, log } = options
  const now = options.now ?? Date.now
  /** 取失败的日子 → 下次再试的时刻和原因；按失败先后排，只在内存里。 */
  const failures = new Map<string, { at: number; reason: Message }>()
  let current: string | null = null
  let lastOkAt: number | null = null
  let stalled = false
  let running = false
  let cache: { key: string; files: Promise<DayFile[]> } | null = null

  function failed(date: string, reason: Message) {
    failures.delete(date)
    failures.set(date, { at: now() + RETRY_MS, reason })
  }

  /** 湖里离 wanted[at] 最近的一天（先看更早的），隔太远的不算。 */
  async function neighborOf(wanted: readonly string[], at: number, have: Set<string>): Promise<Neighbor | null> {
    for (let gap = 1; gap <= NEIGHBOR_DAYS; gap++)
      for (const date of [wanted[at + gap], wanted[at - gap]]) {
        if (date === undefined || !have.has(date)) continue
        const file = await store.read(date)
        if (file) return { date, rows: file.rows.length }
      }
    return null
  }

  async function sync() {
    const today = beijingDate(now())
    const latest = latestPackageDay(now())
    const have = new Set(await store.days())
    const absent = await store.missing()
    // 记着休市的日子不算相邻。
    const wanted = wantedDays(latest).filter((date) => absent[date] === undefined)
    let absentStreak = 0
    for (const [at, date] of wanted.entries()) {
      if (have.has(date)) continue
      if ((failures.get(date)?.at ?? -Infinity) > now()) continue
      current = date
      let fetched = false
      try {
        const rows = await runInBackground(() => fetchDay(date))
        fetched = true
        if (rows === null) {
          const old = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`) >= HOLIDAY_AFTER_DAYS * DAY
          if (old && !inCalendar(date))
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 记在 missing.json 里的原因，给人看，不进界面的翻译
            await store.markMissing(date, '通达信没有这一天的盘后包（404），当休市')
          else
            failed(
              date,
              date === latest
                ? /*i18n*/ {
                    id: 'service.ashare.history.unpublished',
                    message: '{date} 的盘后包还没发布',
                    values: { date },
                  }
                : /*i18n*/ {
                    id: 'service.ashare.history.absent',
                    message: '{date} 的盘后包上游没有（404）',
                    values: { date },
                  },
            )
          if (++absentStreak < ABSENT_STREAK) continue
          stalled = true
          log?.(`A 股日线存档：连着 ${ABSENT_STREAK} 天 404（到 ${date}），这一轮停`)
          break
        }
        absentStreak = 0
        const stocks = rows.map(dayRowOf).filter((row): row is DayRow => row !== null)
        const checked = checkDay(date, stocks, await neighborOf(wanted, at, have))
        if (checked.problem) {
          stalled = false
          failed(date, checked.problem)
          const { id, values } = checked.problem
          log?.(`A 股日线存档：${date} 没过检查，没写，过 30 分钟再取（${id} ${JSON.stringify(values)}）`)
          continue
        }
        if (checked.dropped.length > 0)
          log?.(`A 股日线存档：${date} 略掉开高低收对不上的 ${checked.dropped.join('、')}`)
        await store.write({ date, rows: checked.rows, source: options.source })
        have.add(date)
        stalled = false
        lastOkAt = now()
        cache = null
        log?.(`A 股日线存档：存下了 ${date}`)
      } catch (error) {
        const values = { date, error: withoutPaths(error) }
        failed(
          date,
          fetched
            ? /*i18n*/ { id: 'service.ashare.history.write', message: '{date} 没存进本机数据湖：{error}', values }
            : /*i18n*/ { id: 'service.ashare.history.fetch', message: '{date} 的盘后包没取到：{error}', values },
        )
        log?.(`A 股日线存档：${date} 这次没取到，过 30 分钟再试`, error)
        // 上游失败多半是整个在抖：这一轮不再往下问，免得每个日子都排满超时。
        // 拿到了却写不进湖（盘满之类）：再往下下载也写不进。
        if (fetched || error instanceof UpstreamError) {
          stalled = true
          break
        }
      } finally {
        current = null
      }
    }
  }

  async function status(): Promise<DayBarsStatus> {
    const latest = latestPackageDay(now())
    // 湖打不开（别的进程占着、文件坏了）：不抛，按「取不到」说原因，湖里有什么当不知道。
    let days: string[] = []
    let unreadable: Message | null = null
    try {
      days = await store.days()
    } catch (error) {
      log?.('A 股日线存档：本机数据湖打不开', error)
      const values = { error: withoutPaths(error) }
      unreadable = /*i18n*/ { id: 'service.ashare.history.lake', message: '本机数据湖打不开：{error}', values }
    }
    const absent = await store.missing()
    const have = new Set(days)
    const wanted = wantedDays(latest).filter((date) => absent[date] === undefined)
    const missing = wanted.filter((date) => !have.has(date))
    const expected = wanted[0] ?? latest
    const open = new Set(missing)
    const pending = [...failures].filter(([date]) => open.has(date))
    return {
      state: unreadable
        ? 'down'
        : dayBarsState({ missing, expected, failed: new Set(pending.map(([date]) => date)), stalled }),
      latest: days.at(-1) ?? null,
      expected,
      stored: wanted.length - missing.length,
      wanted: wanted.length,
      missing: missing.length,
      current,
      lastOkAt,
      lastError: unreadable ?? pending.at(-1)?.[1].reason ?? null,
      retryAt: pending.length ? Math.min(...pending.map(([, failure]) => failure.at)) : null,
    }
  }

  function run() {
    if (running) return
    running = true
    sync()
      .catch((error: unknown) => log?.('A 股日线存档：这一轮出错', error))
      .finally(() => {
        running = false
      })
  }

  return {
    sync,
    status,
    start(clock) {
      run()
      return clock.every(MINUTE, run)
    },
    async load(since) {
      const latest = latestPackageDay(now())
      const from = wantedDays(latest).at(-1) ?? ''
      if (since !== undefined && since < from) return store.readFrom(since)
      const [days, version] = await Promise.all([store.days(), store.version()])
      const key = `${from}/${days.at(-1) ?? ''}/${days.length}/${version}`
      if (cache?.key !== key) {
        const files = store.readFrom(from)
        cache = { key, files }
        files.catch(() => {
          if (cache?.files === files) cache = null
        })
      }
      return cache.files
    },
  }
}
