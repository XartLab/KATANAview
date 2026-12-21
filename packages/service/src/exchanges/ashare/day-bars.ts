// SPDX-License-Identifier: AGPL-3.0-only
// 全市场日线存档（#2167，跟踪票 #2164）：区间涨跌、RPS、百日新高都要「每只股票最近一年的日线」，上游里没有一次给全市场的接口，
// 逐只问腾讯要五千多个请求（2026-11-20 实测每只约 1.2 秒，串行一个多小时），所以用通达信官网的每日盘后包（tdx-package.ts）：一个交易日一个文件，
// 沪深京全部证券的不复权开高低收、量、额和昨收。2026-11-20 从本机实测：往回到 2022-05 的包都在（200，约 1.8–2.7MB，每个 9–24 秒），
// 回补 260 个交易日约 40–60 分钟（在后台、不挤前台请求），之后每天只多一个。
// - 存什么：每个交易日一个文件 ashare/day-bars/{日期}.json.gz，只留股票（目录规则 toInstrument 认得出板块的），一行
//   [代码.交易所, 简称, 开, 高, 低, 收, 昨收, 量（股）, 额（元）]；不存原包（2.7MB × 260 天 ≈ 700MB），解析后每天约 100KB，260 天约 26MB（实测值写在 PR）。
//   没给数据目录就只在内存里。写先写临时文件再改名。
// - 板块基准指数（#2969，异动边缘的偏离值用）：同一个包里就有上证 A 指、科创 50、深证 A 指、创业板综、北证 50（2026-12-22 拆 20261221 的包看到五只都在，
//   收盘与腾讯日 K 一致），跟股票一起存进 indices，不另外问指数 K 线：北证 50 的往日日 K 腾讯只回最新一根、东方财富 push2his 从本机连不上。
//   早先存的文件没有 indices：缺的日子都取完以后，从最新一天往回重取一遍补上，补完之前旧文件照用。
// - 昨收是交易所口径的（除权除息后的参考价），所以涨幅逐日用 收 ÷ 昨收 连乘，除权那天不会被当成大跌；这样算的是不含现金分红的价格涨幅，跟涨跌幅同口径。
// - 取不到：404 是那天没有包。三天前的日子 404 就当休市（节假日；2025 年以前的日历只排除周末，节假日会 404）记进 missing.json 不再问，
//   近三天的 404 过 30 分钟再问（包 17 点才发）；别的失败过 30 分钟再试。没存到的日子就是没有，算的时候那天缺了就整只票不排名，不拿别的日子顶、不插值。
// - 用的时候：读进内存摆成一份矩阵（day-matrix.ts，头一次有人要才读），之后存下一天只读那一个文件、写那一列；文件解析完就放掉。
// - 什么时候取：服务开着每分钟看一次，从最近一个已发布的交易日往回，把最近 KEEP_DAYS 个交易日里还没存的一个一个取（最新的先取），取完一个再取下一个。

import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { isTradingDay } from '@katanaview/market/rules'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import { UpstreamError, type Provider } from '../http.ts'
import { blankMatrix, moveCalendar, writeDay, type Matrix } from './day-matrix.ts'
import { beijingDate, isoDate } from './periods.ts'
import { refOf, toInstrument } from './symbols.ts'
import { parsePackage, TDX_PACKAGE_URL, type PackageRow } from './tdx-package.ts'

const DAY = 86_400_000
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
/** 存多少个交易日：RPS 250 要 250 天的涨幅，再多一天算前一天的 RPS（新入池 / 出池），再留几天余量。 */
export const KEEP_DAYS = 260
/** 包 17 点前后发布（directory.ts）；17:30 之后才找当天的。 */
export const PUBLISH_AFTER = 17 * 60 + 30
/** 失败后再试的间隔：同 daily.ts 的 RETRY_MS。 */
const RETRY_MS = 30 * MINUTE
/** 这么多天以前的日子 404 就当休市。 */
const HOLIDAY_AFTER_DAYS = 3

/** 一天里的一只票：[ref, 简称, 开, 高, 低, 收, 昨收, 量, 额]。 */
export type DayRow = readonly [string, string, number, number, number, number, number, number, number]
/** 一天里的一只基准指数：[ref, 收, 昨收]。 */
export type IndexRow = readonly [string, number, number]
export type DayFile = { date: string; rows: DayRow[]; indices?: IndexRow[] }

/**
 * 各板块的偏离值基准（键同 data-engine 的 abnormal.rs bench_key）：照 tick-stock-panel 的 indicators/pipeline.py _BENCHMARK_PREFERENCE 的首选
 * （@2fcd397，2026-12-22 读）：沪主板上证 A 指、科创板科创 50、深主板深证 A 指、创业板创业板综、北交所北证 50。它在首选缺时换成上证指数等近似，我们不换，缺了写缺。
 */
export const BENCHMARKS = {
  SH: '000002.XSHG',
  STAR: '000688.XSHG',
  SZ: '399107.XSHE',
  GEM: '399102.XSHE',
  BJ: '899050.BJSE',
} as const
const BENCHMARK_REFS: ReadonlySet<string> = new Set(Object.values(BENCHMARKS))

/** 盘后包的一行 → 存档的一行；不是股票（ETF、指数、基金）不存。 */
export function dayRowOf(row: PackageRow): DayRow | null {
  const instrument = toInstrument(row, row.name)
  if (!instrument?.board) return null
  return [refOf(row), row.name, row.open, row.high, row.low, row.close, row.prevClose, row.volume, row.amount]
}

/** 一个盘后包 → 存档的一天。 */
export const dayFileOf = (date: string, rows: readonly PackageRow[]): DayFile => ({
  date,
  rows: rows.map(dayRowOf).filter((row): row is DayRow => row !== null),
  indices: rows.flatMap((row): IndexRow[] =>
    BENCHMARK_REFS.has(refOf(row)) ? [[refOf(row), row.close, row.prevClose]] : [],
  ),
})

export type DayBarsStore = {
  /** 已存的交易日，从早到晚。 */
  days(): Promise<string[]>
  read(date: string): Promise<DayFile | null>
  write(file: DayFile): Promise<void>
  /** 记着「这天没有包」的日子（休市）。 */
  missing(): Promise<Record<string, string>>
  markMissing(date: string, reason: string): Promise<void>
  /** 删掉比 keepFrom 早的存档。 */
  prune(keepFrom: string): Promise<void>
}

export function createDayBarsStore(options: {
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): DayBarsStore {
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'day-bars') : null
  const memory = new Map<string, DayFile>()
  const absent: Record<string, string> = {}
  const fileOf = (date: string) => join(folder!, `${date}.json.gz`)
  const missingFile = () => join(folder!, 'missing.json')
  let loaded = false

  async function loadMissing() {
    if (loaded || !folder) return
    loaded = true
    try {
      Object.assign(absent, JSON.parse(await readFile(missingFile(), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        options.log?.('A 股日线存档：missing.json 读不出来，当作没有', error)
    }
  }

  return {
    async days() {
      if (!folder) return [...memory.keys()].sort()
      try {
        return (await readdir(folder))
          .filter((name) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name))
          .map((name) => name.slice(0, 10))
          .sort()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    },
    async read(date) {
      if (!folder) return memory.get(date) ?? null
      try {
        const file: unknown = JSON.parse(gunzipSync(await readFile(fileOf(date))).toString('utf8'))
        const parsed = file as Partial<DayFile> | null
        if (parsed && parsed.date === date && Array.isArray(parsed.rows)) return parsed as DayFile
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      }
      options.log?.(`A 股日线存档 ${date}.json.gz 读不出来，当作没有，重新取`)
      return null
    },
    async write(file) {
      if (!folder) {
        memory.set(file.date, file)
        return
      }
      await mkdir(folder, { recursive: true })
      const target = fileOf(file.date)
      await writeFile(`${target}.tmp`, gzipSync(JSON.stringify(file)))
      await rename(`${target}.tmp`, target)
    },
    async missing() {
      await loadMissing()
      return absent
    },
    async markMissing(date, reason) {
      await loadMissing()
      absent[date] = reason
      if (!folder) return
      await mkdir(folder, { recursive: true })
      await writeFile(`${missingFile()}.tmp`, JSON.stringify(absent))
      await rename(`${missingFile()}.tmp`, missingFile())
    },
    async prune(keepFrom) {
      if (!folder) {
        for (const date of memory.keys()) if (date < keepFrom) memory.delete(date)
        return
      }
      for (const date of await this.days()) if (date < keepFrom) await rm(fileOf(date), { force: true })
    },
  }
}

/** 取某天的盘后包；那天没有包（404）返回 null。不存原包，也不用 directory.ts 的「只留最新一个」。 */
export function createDayPackageFetcher(provider: Provider, url = TDX_PACKAGE_URL) {
  return (date: string): Promise<PackageRow[] | null> => {
    const ymd = date.replaceAll('-', '')
    return provider.optional(`${url}${ymd}.zip`, (body) => parsePackage(body, ymd))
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
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type DayBars = {
  /** 开始每分钟补一次；返回停止函数。 */
  start(clock: ServiceClock): () => void
  /** 补一轮（测试直接调）。 */
  sync(): Promise<void>
  /** 最近 KEEP_DAYS 个交易日的矩阵，已经写进存下的每一天。一直是同一个对象、原地改，怎么读见 day-matrix.ts。 */
  load(): Promise<Matrix>
}

export function createDayBars(options: DayBarsOptions): DayBars {
  const { store, fetchDay, log } = options
  const now = options.now ?? Date.now
  /** 日期 → 下次再试的时刻。 */
  const retryAt = new Map<string, number>()
  /** 看过里面有基准指数的日子：每个文件只读一次。 */
  const withIndices = new Set<string>()
  let running = false
  let matrix: Matrix | null = null
  /** 文件已经读过的日子；重新存过的拿掉，下次只再读它。 */
  const read = new Set<string>()
  /** 文件读不出来的日子：不是每次有人问都再试，等又存下了哪一天（多半就是把它重取了）再读一次。 */
  const unreadable = new Set<string>()
  /** 上一个 load：排着队一个一个来，头一次读到一半时后来的人等它读完。 */
  let turn: Promise<unknown> = Promise.resolve()

  async function catchUp(): Promise<Matrix> {
    const calendar = wantedDays(latestPackageDay(now())).reverse()
    matrix ??= blankMatrix(calendar)
    moveCalendar(matrix, calendar)
    const wanted = new Set(calendar)
    for (const date of read) if (!wanted.has(date)) read.delete(date)
    for (const date of await store.days()) {
      if (!wanted.has(date) || read.has(date) || unreadable.has(date)) continue
      // 先记下再读：读的时候这一天又存了一遍，sync 会把它拿掉，下次重读，不会把旧的当成新的。
      read.add(date)
      const file = await store.read(date)
      if (file) writeDay(matrix, file)
      else {
        read.delete(date)
        unreadable.add(date)
      }
    }
    return matrix
  }

  async function sync() {
    const today = beijingDate(now())
    const latest = latestPackageDay(now())
    const wanted = wantedDays(latest)
    const have = new Set(await store.days())
    const absent = await store.missing()
    /** 存了、但是早先的格式（没有基准指数）。 */
    const lacksIndices = async (date: string) => {
      if (!have.has(date) || withIndices.has(date)) return false
      if ((await store.read(date))?.indices === undefined) return true
      withIndices.add(date)
      return false
    }
    // 先取没存的，再补早先没存基准指数的；两遍都是最新的先取。
    for (const [date, refill] of [
      ...wanted.map((day) => [day, false] as const),
      ...wanted.map((day) => [day, true] as const),
    ]) {
      if (absent[date] !== undefined || (refill ? !(await lacksIndices(date)) : have.has(date))) continue
      if ((retryAt.get(date) ?? -Infinity) > now()) continue
      try {
        const rows = await runInBackground(() => fetchDay(date))
        if (rows === null) {
          const old = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`) >= HOLIDAY_AFTER_DAYS * DAY
          if (refill) {
            // 上游已经不留这天的包了：旧文件照用，不当成休市、也不再问。
            withIndices.add(date)
            continue
          }
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 记在 missing.json 里的原因，给人看，不进界面的翻译
          if (old) await store.markMissing(date, '通达信没有这一天的盘后包（404），当休市')
          else retryAt.set(date, now() + RETRY_MS)
          continue
        }
        await store.write(dayFileOf(date, rows))
        have.add(date)
        withIndices.add(date)
        read.delete(date)
        unreadable.clear()
        log?.(`A 股日线存档：存下了 ${date}`)
      } catch (error) {
        retryAt.set(date, now() + RETRY_MS)
        log?.(`A 股日线存档：${date} 这次没取到，过 30 分钟再试`, error)
        // 一天失败多半是上游整个在抖：这一轮不再往下问，免得每个日子都排满超时。
        if (error instanceof UpstreamError) break
      }
    }
    await store.prune(wanted.at(-1) ?? latest)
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
    start(clock) {
      run()
      return clock.every(MINUTE, run)
    },
    load() {
      const next = turn.then(catchUp, catchUp)
      turn = next
      return next
    },
  }
}
