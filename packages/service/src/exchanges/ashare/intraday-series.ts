// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟序列 cn.intradaySeries（#2367，标准定义在 market wire/cn/intraday-series.ts，跟踪票 #2164）：交易时段里本机服务每分钟存一行盘面读数，
// 按交易日取一天的序列。上游只给此刻的数，往日的分钟补不回来，没存的分钟就没有那一行（不补、不插值）。
// - 包在数据源适配器外面（withIntradaySeries，同 day-series.ts 的 withDaySeries）：真实的 A 股连接与测试车道的模拟 A 股用同一套，不改 ashare/index.ts。
// - 数据来源只用现有数据集（不加外部请求）：cn.snapshot（涨跌平家数、昨日炸板池的今日表现）、cn.sentiment（涨停、跌停、炸板、情绪分）、cn.prevLimitUp
//   （昨日涨停今日表现），加往前一个交易日的 cn.broken（定了的往日读存档，archive.ts）。这几张表在服务里本来就按 60 秒共用缓存（datasets.ts、pools.ts），
//   所以每分钟取一遍不多出上游请求。
// - 什么时候存：交易日北京时间 09:30–11:30、13:00–15:00（含两头，同分时 cn.intraday 的约定）每分钟一次；午休与盘前盘后不取
//   （午休取到的还是 11:30 的数，只会反复覆盖那一行）。这一轮不让位给前台请求（不走 runInBackground）：错过的那一分钟补不回来，同竞价快照（daily.ts）。
// - 这一行是哪一分钟：取全市场快照里最新的行情时间（asOf）落到的那一分钟，不是定时器响的那一刻，所以快照取了十几秒也不会记错分钟；
//   行情时间不在当天、或不在交易时段内的（上游还给着旧数）不存。同一分钟取到两次，留后取的。
// - 存档：数据目录下 ashare/intraday-series/{日期}.json，一天一个文件（约 242 行、每行约 460 字节，按典型取值的 JSON 长度算，约 110 KB，没用真数据量过），整个文件先写临时文件再改名；
//   没给数据目录只在内存里。保留天数同日序列存档（day-series.ts）与每日存档（archive.ts）：不清理，存多久留多久（它们都没有删除，这里照做；一年约 28 MB）。
// - 读：不写 date 是今天（交易日且过了 09:30），否则是上一个交易日（休市时取最近一个交易日，每行的 date 写明是哪天）；那天一行都没存就写原因，
//   不拿更早的日子顶。一天少于 242 行且那天已收盘时，来源里写缺几分钟。

import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_INTRADAY_SERIES } from '@katanaview/market/wire/cn/intraday-series'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SourceAdapter } from '../../sources.ts'
import { settledAt } from './archive.ts'
import { beijingDate } from './periods.ts'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000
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

/** 存下的一行：表里的那一行，加存下它的时刻（availableAt，复盘时不把后来才有的数当成当时就有，0030）。 */
export type IntradayEntry = { row: DatasetRow; availableAt: number }

export type IntradayStore = {
  /** 某天存下的行，按分钟从早到晚；没存过是空数组。 */
  get(date: string): Promise<IntradayEntry[]>
  /** 存一行：同一分钟已有的被覆盖。 */
  put(date: string, entry: IntradayEntry): Promise<void>
}

const isEntry = (value: unknown): value is IntradayEntry => {
  const entry = value as Partial<IntradayEntry> | null
  return (
    !!entry &&
    typeof entry.availableAt === 'number' &&
    !!entry.row &&
    typeof entry.row === 'object' &&
    typeof entry.row.time === 'number'
  )
}

export function createIntradayStore(options: {
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): IntradayStore {
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'intraday-series') : null
  const fileOf = (date: string) => join(folder!, `${date}.json`)
  /** 在写的那一天留在内存里（每分钟读一遍文件没有必要）；别的日子每次读文件。没有数据目录时全部留在内存里。 */
  const memory = new Map<string, Map<number, IntradayEntry>>()
  let writing: Promise<void> = Promise.resolve()

  async function load(date: string): Promise<Map<number, IntradayEntry>> {
    const cached = memory.get(date)
    if (cached) return cached
    const entries = new Map<number, IntradayEntry>()
    if (folder) {
      try {
        const parsed: unknown = JSON.parse(await readFile(fileOf(date), 'utf8'))
        const list = (parsed as { rows?: unknown } | null)?.rows
        if (!Array.isArray(list)) throw new Error('rows 不是数组')
        for (const entry of list) if (isEntry(entry)) entries.set(Number(entry.row.time), entry)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          options.log?.(`A 股盘中序列存档 ${date}.json 读不出来，当作没有`, error)
      }
    }
    return entries
  }
  const sorted = (entries: Map<number, IntradayEntry>) =>
    [...entries.values()].toSorted((a, b) => Number(a.row.time) - Number(b.row.time))

  return {
    async get(date) {
      return sorted(await load(date))
    },
    put(date, entry) {
      // 写盘排队：同一时刻只有一个在写，后写的带上先写的。
      const run = async () => {
        const entries = await load(date)
        entries.set(Number(entry.row.time), entry)
        if (!folder) {
          memory.set(date, entries)
          return
        }
        // 只留在写的这一天：换了新的一天，旧的日子释放掉。
        for (const key of memory.keys()) if (key !== date) memory.delete(key)
        memory.set(date, entries)
        await mkdir(folder, { recursive: true })
        const file = fileOf(date)
        await writeFile(`${file}.tmp`, JSON.stringify({ rows: sorted(entries) }))
        await rename(`${file}.tmp`, file)
      }
      const next = writing.then(run, run)
      writing = next.catch(() => {})
      return next
    },
  }
}

const numberOf = (cell: unknown): number | null => (typeof cell === 'number' && Number.isFinite(cell) ? cell : null)
const round = (value: number, digits = 2): number => Math.round(value * 10 ** digits) / 10 ** digits
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** 一个池子今天的表现：有行情的只数、等权平均涨幅、成交额合计；没有票是 null 的平均与合计，只数 0。 */
function performance(rows: readonly DatasetRow[]) {
  const changes = rows.map((row) => numberOf(row.changePercent)).filter((value) => value !== null)
  const amounts = rows.map((row) => numberOf(row.amount)).filter((value) => value !== null)
  return {
    count: changes.length,
    change: changes.length > 0 ? round(mean(changes)) : null,
    amount: amounts.length > 0 ? amounts.reduce((sum, value) => sum + value, 0) : null,
  }
}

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
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
  if (changes.length === 0) missing.push('全市场快照里没有涨跌幅')

  const sentiment = typeof input.sentiment === 'string' ? null : input.sentiment
  if (typeof input.sentiment === 'string') missing.push(input.sentiment)
  const limitUp = numberOf(sentiment?.limitUp)
  const broken = numberOf(sentiment?.broken)
  const settle = limitUp !== null && broken !== null && limitUp + broken > 0 ? limitUp + broken : null

  const prevLimitUp = typeof input.prevLimitUp === 'string' ? null : input.prevLimitUp
  if (typeof input.prevLimitUp === 'string') missing.push(input.prevLimitUp)
  const pool = prevLimitUp ? performance(prevLimitUp) : null
  const streak = prevLimitUp ? performance(prevLimitUp.filter((row) => (numberOf(row.prevStreak) ?? 0) >= 2)) : null

  const prevBroken = typeof input.prevBroken === 'string' ? null : input.prevBroken
  if (typeof input.prevBroken === 'string') missing.push(input.prevBroken)
  const brokenPool = prevBroken ? performance(input.snapshot.filter((row) => prevBroken.has(String(row.symbol)))) : null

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
    prevLimitUpCount: pool?.count ?? null,
    prevLimitUpChange: pool?.change ?? null,
    prevLimitUpAmount: pool?.amount ?? null,
    prevStreakCount: streak?.count ?? null,
    prevStreakChange: streak?.change ?? null,
    prevStreakAmount: streak?.amount ?? null,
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
} as const
/* oxlint-enable katana-i18n/no-cjk-literal */

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type IntradaySeriesOptions = {
  store: IntradayStore
  log?: (message: string, error?: unknown) => void
}

/** 一个适配器包上盘中分钟序列。数据源对象一打开就开始每分钟存；cn.intradaySeries 从存档读，别的数据集原样透传。 */
export function withIntradaySeries(adapter: SourceAdapter, options: IntradaySeriesOptions): SourceAdapter {
  const { store, log } = options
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
      /** 往日的炸板池品种不会变（定了的存档），取到了就记住。 */
      const brokenOf = new Map<string, ReadonlySet<string>>()
      let round: Promise<void> | null = null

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

      async function capture(today: string) {
        const snapshot = await table('cn.snapshot', {})
        if (beijingDate(snapshot.asOf) !== today || !inSession(minuteOfDay(snapshot.asOf)))
          throw new Error(
            `全市场快照的行情时刻 ${new Date(snapshot.asOf + BEIJING).toISOString().slice(0, 19)}（北京时间）不在 ${today} 的交易时段内，上游还给着旧数，不存`,
          )
        const time = Math.floor(snapshot.asOf / MINUTE) * MINUTE
        const previous = previousTradingDay(today, 'cn')
        const [sentiment, prevLimitUp, prevBroken] = await Promise.all([
          part(LABEL.sentiment, async () => (await table('cn.sentiment', {})).rows[0] ?? LABEL.emptySentiment),
          part(LABEL.prevLimitUp, async () => (await table('cn.prevLimitUp', {})).rows),
          part(LABEL.prevBroken, async () => {
            const known = brokenOf.get(previous)
            if (known) return known
            const symbols = new Set(
              (await table('cn.broken', { date: previous })).rows.map((row) => String(row.symbol)),
            )
            brokenOf.set(previous, symbols)
            return symbols
          }),
        ])
        const row = intradayRow({ date: today, time, snapshot: snapshot.rows, sentiment, prevLimitUp, prevBroken })
        await store.put(today, { row, availableAt: clock.now() })
        log?.(`A 股盘中序列：存下了 ${today} ${clockText(time)}`)
      }

      async function tick() {
        const now = clock.now()
        const today = beijingDate(now)
        if (!isTradingDay(today, 'cn') || !inSession(minuteOfDay(now))) return
        try {
          await capture(today)
        } catch (error) {
          // 这一分钟补不回来：记一行日志，下一分钟照常取。
          log?.(`A 股盘中序列：${today} ${clockText(now)} 这一分钟没存上`, error)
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
      void run()
      clock.every(MINUTE, run)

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
          const entries = await store.get(date)
          if (entries.length === 0) {
            if (date === beijingDate(now) && now < settledAt(date))
              throw new NoSeriesError('not_ready', `${date} 还没存到第一分钟（开盘后每分钟存一行，服务开着才有）`)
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
