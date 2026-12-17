// SPDX-License-Identifier: AGPL-3.0-only
// A 股「只给当天」的盘面数据集的日序列存档（#2167 第一刀，跟踪票 #2164）：涨跌分布、板块行情、板块资金流向、全市场快照，上游都只给当天，
// 不存就丢；涨停四池、涨停原因、龙虎榜上游留约 30 天，由 archive.ts / daily.ts 管，不在这里。题材热点 cn.themes 是涨停原因按「+」拆出来的，
// 涨停原因存了它就能按日取（reasons.ts），也不在这里。
// - 包在数据源适配器外面（withDaySeries）：不改 ashare/index.ts；真实的 A 股连接与测试车道的模拟 A 股用同一套。
// - 存什么：上游给的那张表原样（DatasetTable，数值不动），外加取数时间 fetchedAt；来源在表里（source.provider）。放数据目录
//   ashare/day-series/{日期}/{编号}.json.gz，一个数据集一天一个文件，没给数据目录就只在内存里。先写临时文件再改名。
// - 什么时候取：交易日（isTradingDay，沪深休市日历，没有这一年的日历就只排除周末）北京时间 15:05 之后，每分钟看一次，哪张还没存就取。
//   取回来的表描述的不是这一天（asOf 不在这一天）就不存、按失败记，不拿别的日子顶替。
// - 不完整的表（SeriesSpec.complete 说不够，目前只有情绪分）：先存下，但不算这一天存完，过 2 分钟再取，取到完整的覆盖它（#2430 审查 P1）。
// - 重复取同一天：后取的覆盖先取的。收盘后有人看当天的表时顺手存一次，离上一次存的取数时间不到 10 分钟就不重写
//   （10 分钟：全市场快照盘后十分钟才重取，datasets.ts，再勤也是同一张表）。
// - 失败：记在 failures.json（哪天、哪张、原因、试了几次），30 分钟后再试（同 daily.ts 的 RETRY_MS），到那天过完还没取到就留着这条记录并写日志，
//   读那天时把原因写进「没有存档」里。上游不会回头给往日的数，所以补取只在当天里。
// - 读：按日期取往日的，有存档就原样给，没有抛「这一天没有存档」（不拿别的日子顶，不给空表）；今天和更晚的、不写日期的照旧问上游。

import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_BOARD_CHANGES } from '@katanaview/market/wire/cn/board-changes'
import { CN_BOARDS, CN_BREADTH } from '@katanaview/market/wire/cn/boards'
import { CN_SENTIMENT } from '@katanaview/market/wire/cn/derived'
import { CN_FUND_FLOW } from '@katanaview/market/wire/cn/flows'
import { CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import type { SourceAdapter } from '../../sources.ts'
import { settledAt } from './archive.ts'
import { beijingDate } from './periods.ts'

const MINUTE = 60_000
/** 失败后再试的间隔：同 daily.ts 的 RETRY_MS（#447）。 */
const RETRY_MS = 30 * MINUTE
/** 同一天已经存了，再存一次至少隔多久：全市场快照盘后十分钟才重取（datasets.ts），再勤也是同一张表。 */
const REWRITE_MS = 10 * MINUTE
/**
 * 存下的表还不完整（见 SeriesSpec.complete）时多久再取：情绪分的全市场行情四张表取齐约 90 秒（market-input.ts 文件头，2026-11-11 真接口实测），
 * 推导取 2 分钟，第二次就能拿到完整的；比失败的 30 分钟短，因为这里上游是通的，只是后台还没取齐。
 */
const INCOMPLETE_RETRY_MS = 2 * MINUTE

/** 要存的表：存档里的键、数据集编号、问上游的参数（date 是今天）。 */
export type SeriesSpec = {
  key: string
  dataset: string
  params(date: string): Record<string, unknown>
  /**
   * 这张表够不够当成当天的存档：不够的照样先存（有总比没有好），但不算这一天存完，过 INCOMPLETE_RETRY_MS 再取，取到完整的覆盖它。
   * 不写就是取到就算完。只给「过一会儿就会变完整」的表写：一直不完整的（如板块异动缺了几分钟的榜）写了只会到收盘都在白白重取。
   */
  complete?(table: DatasetTable): boolean
}

/**
 * 情绪分完整：来源里没写不完整、每一行都有总分。服务刚起、全市场行情还在后台取时（market-input.ts），cn.sentiment 先回总分与五维为空、
 * 来源写 incomplete 的表；不拦下来的话这张就成了当天的存档，cn.regime 那天永远缺情绪分（#2430 审查 P1）。
 */
export const sentimentComplete = (table: DatasetTable): boolean =>
  !table.source.incomplete &&
  table.rows.length > 0 &&
  table.rows.every((row) => typeof row.emotionScore === 'number' && Number.isFinite(row.emotionScore))

export const SERIES: readonly SeriesSpec[] = [
  { key: 'cn.breadth', dataset: CN_BREADTH.id, params: (date) => ({ date }) },
  { key: 'cn.boards.concept', dataset: CN_BOARDS.id, params: () => ({ type: 'concept' }) },
  { key: 'cn.boards.industry', dataset: CN_BOARDS.id, params: () => ({ type: 'industry' }) },
  { key: 'cn.fundFlow.concept', dataset: CN_FUND_FLOW.id, params: () => ({ type: 'concept' }) },
  { key: 'cn.fundFlow.industry', dataset: CN_FUND_FLOW.id, params: () => ({ type: 'industry' }) },
  { key: 'cn.snapshot', dataset: CN_SNAPSHOT.id, params: () => ({}) },
  // 每日复盘（#2423）：板块异动时间线、默认五个指数的分时、当天的情绪总分与六维。上游只给当天，不存就丢。
  { key: 'cn.boardChanges', dataset: CN_BOARD_CHANGES.id, params: (date) => ({ date }) },
  { key: 'cn.intraday', dataset: CN_INTRADAY.id, params: () => ({}) },
  // 情绪总分要同一天的全市场行情与板块行情，往日上游没有（cn.sentiment 对往日只有投机一维），只能当天收盘后存下来；
  // 存档开始以前的日子没有总分（cn.regime 给空，不补）。不进 seriesKeyOf：cn.sentiment 往日的查询仍照原来用涨停四池存档算。
  // 不完整的（全市场行情还没取到）先存、过 2 分钟再取，完整的覆盖它（sentimentComplete）。
  { key: 'cn.sentiment', dataset: CN_SENTIMENT.id, params: (date) => ({ date }), complete: sentimentComplete },
]

/** 一次取数（数据集加参数）对应存档里的哪一张；不是这几张返回 null。 */
export function seriesKeyOf(dataset: string, params: Record<string, unknown>): string | null {
  if (dataset === CN_BREADTH.id) return 'cn.breadth'
  if (dataset === CN_BOARDS.id || dataset === CN_FUND_FLOW.id) {
    const type = params.type
    return type === 'concept' || type === 'industry' ? `${dataset}.${type}` : null
  }
  if (dataset === CN_SNAPSHOT.id) return 'cn.snapshot'
  if (dataset === CN_BOARD_CHANGES.id) return 'cn.boardChanges'
  // 分时存的是不写品种（默认五个指数）的那一张；写了品种的往日取不到（index.ts 的 CN_INTRADAY 分支报原因）。
  if (dataset === CN_INTRADAY.id) return params.symbol === undefined ? 'cn.intraday' : null
  return null
}

export type SeriesEntry = {
  /** 取到这张表的时刻（毫秒 epoch）：同一天取了两次，留下的是后取的那次。 */
  fetchedAt: number
  /** 上游给的表，原样。 */
  table: DatasetTable
}

/** 一条没取到的记录。 */
export type SeriesFailure = {
  date: string
  key: string
  /** 最近一次失败的时刻与原因。 */
  at: number
  reason: string
  attempts: number
}

export type SeriesStore = {
  get(date: string, key: string): Promise<SeriesEntry | null>
  put(date: string, key: string, entry: SeriesEntry): Promise<void>
  failures(): Promise<SeriesFailure[]>
  fail(failure: SeriesFailure): Promise<void>
  clearFailure(date: string, key: string): Promise<void>
  /** 存档里有哪几天（从早到晚）。 */
  days(): Promise<string[]>
}

const isEntry = (value: unknown): value is SeriesEntry => {
  const entry = value as Partial<SeriesEntry> | null
  const table = entry?.table
  return (
    !!entry &&
    typeof entry.fetchedAt === 'number' &&
    !!table &&
    typeof table.dataset === 'string' &&
    typeof table.asOf === 'number' &&
    typeof table.availableAt === 'number' &&
    !!table.source &&
    typeof table.source.provider === 'string' &&
    Array.isArray(table.rows)
  )
}

const failureId = (date: string, key: string) => `${date}/${key}`

export function createSeriesStore(options: {
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): SeriesStore {
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'day-series') : null
  const memory = new Map<string, SeriesEntry>()
  const failed = new Map<string, SeriesFailure>()
  let failuresLoaded = false
  const fileOf = (date: string, key: string) => join(folder!, date, `${key}.json.gz`)
  const failuresFile = () => join(folder!, 'failures.json')

  async function atomicWrite(file: string, data: string | Buffer) {
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(`${file}.tmp`, data)
    await rename(`${file}.tmp`, file)
  }

  async function loadFailures() {
    if (failuresLoaded || !folder) return
    failuresLoaded = true
    try {
      const list: unknown = JSON.parse(await readFile(failuresFile(), 'utf8'))
      if (Array.isArray(list))
        for (const item of list as SeriesFailure[]) failed.set(failureId(item.date, item.key), item)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        options.log?.('A 股日序列存档：failures.json 读不出来，当作没有', error)
    }
  }
  const saveFailures = async () => {
    if (folder) await atomicWrite(failuresFile(), JSON.stringify([...failed.values()]))
  }

  return {
    async get(date, key) {
      if (!folder) return memory.get(`${date}/${key}`) ?? null
      let raw: Buffer
      try {
        raw = await readFile(fileOf(date, key))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      try {
        const entry: unknown = JSON.parse(gunzipSync(raw).toString('utf8'))
        if (isEntry(entry)) return entry
      } catch {
        // 下面一起记
      }
      options.log?.(`A 股日序列存档 ${date}/${key} 读不出来，当作没有`)
      return null
    },
    async put(date, key, entry) {
      if (!folder) {
        memory.set(`${date}/${key}`, entry)
        return
      }
      await atomicWrite(fileOf(date, key), gzipSync(JSON.stringify(entry)))
    },
    async failures() {
      await loadFailures()
      return [...failed.values()]
    },
    async fail(failure) {
      await loadFailures()
      failed.set(failureId(failure.date, failure.key), failure)
      await saveFailures()
    },
    async clearFailure(date, key) {
      await loadFailures()
      if (failed.delete(failureId(date, key))) await saveFailures()
    },
    async days() {
      if (!folder) return [...new Set([...memory.keys()].map((id) => id.split('/')[0]!))].toSorted()
      try {
        return (await readdir(folder)).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name)).toSorted()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
      }
    },
  }
}

class NoSeriesError extends WireError {
  constructor(code: 'source_unsupported' | 'non_trading_day', text: string) {
    super('source_error', text, { code, text })
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type DaySeriesOptions = {
  store: SeriesStore
  log?: (message: string, error?: unknown) => void
}

/** 一个适配器包上日序列存档。数据源对象一打开就开始定时存；查询带往日的 date 的读存档。 */
export function withDaySeries(adapter: SourceAdapter, options: DaySeriesOptions): SourceAdapter {
  const { store, log } = options
  return {
    ...adapter,
    open(clock: ServiceClock): ServedSource {
      const source = adapter.open(clock)
      const inner = source.query
      if (!inner) return source
      const query = inner.bind(source)
      const retryAt = new Map<string, number>()
      const reported = new Set<string>()
      /** 正在跑的那一轮；没在跑是 null。 */
      let round: Promise<void> | null = null

      /** 这张表描述的是不是 date 这一天（asOf 落在那天的北京时间里）。 */
      const describesDay = (table: DatasetTable, date: string) => beijingDate(table.asOf) === date

      const isComplete = (spec: SeriesSpec, table: DatasetTable) => spec.complete?.(table) ?? true

      /** 取一次、存下；表不完整时返回 false（已经存了，但不算这一天存完）。 */
      async function capture(spec: SeriesSpec, date: string, signal: AbortSignal): Promise<boolean> {
        const table = await runInBackground(() => query(spec.dataset, spec.params(date), signal))
        if (!describesDay(table, date))
          throw new Error(`上游给的 ${spec.key} 描述的是 ${beijingDate(table.asOf)}，不是 ${date}`)
        await store.put(date, spec.key, { fetchedAt: clock.now(), table })
        if (!isComplete(spec, table)) {
          log?.(`A 股日序列存档：${date} 的 ${spec.key} 还不完整，先存下，过 2 分钟再取`)
          return false
        }
        await store.clearFailure(date, spec.key)
        log?.(`A 股日序列存档：存下了 ${date} 的 ${spec.key}`)
        return true
      }

      async function attempt(spec: SeriesSpec, date: string) {
        const id = failureId(date, spec.key)
        const stored = await store.get(date, spec.key)
        if (stored && isComplete(spec, stored.table)) return
        if ((retryAt.get(id) ?? -Infinity) > clock.now()) return
        try {
          if (await capture(spec, date, new AbortController().signal)) retryAt.delete(id)
          else retryAt.set(id, clock.now() + INCOMPLETE_RETRY_MS)
        } catch (error) {
          const earlier = (await store.failures()).find((item) => item.date === date && item.key === spec.key)
          await store.fail({
            date,
            key: spec.key,
            at: clock.now(),
            reason: messageOf(error),
            attempts: (earlier?.attempts ?? 0) + 1,
          })
          retryAt.set(id, clock.now() + RETRY_MS)
          log?.(`A 股日序列存档：${date} 的 ${spec.key} 这次没存上，过 30 分钟再试`, error)
        }
      }

      /** 上一个交易日过完了还没存的：写日志、留着失败记录（上游不回头给往日的数，补不回来）。 */
      async function reportMissed(today: string) {
        const date = previousTradingDay(today, 'cn')
        for (const spec of SERIES) {
          const id = failureId(date, spec.key)
          if (reported.has(id) || (await store.get(date, spec.key))) continue
          reported.add(id)
          const earlier = (await store.failures()).find((item) => item.date === date && item.key === spec.key)
          if (!earlier)
            await store.fail({
              date,
              key: spec.key,
              at: clock.now(),
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因的原文，和其余 WireError 的文字一样直接给人看，不进界面的翻译
              reason: '服务那天收盘后没开着，或没轮到取',
              attempts: 0,
            })
          log?.(`A 股日序列存档：${date} 的 ${spec.key} 没存下来，上游只给当天的，补不回来`)
        }
      }

      async function tick() {
        const today = beijingDate(clock.now())
        if (!isTradingDay(today, 'cn')) return
        await reportMissed(today)
        if (clock.now() < settledAt(today)) return
        for (const spec of SERIES) await attempt(spec, today)
      }

      // 跑的时候又到点：不另起一轮，交回正在跑的那一轮。真时钟不看返回值；测试的手动时钟拿它等这一轮跑完（#2215）。
      function run(): Promise<void> {
        round ??= tick()
          .catch((error: unknown) => log?.('A 股日序列存档：这一轮出错', error))
          .finally(() => {
            round = null
          })
        return round
      }
      void run()
      clock.every(MINUTE, run)

      async function missing(date: string, key: string): Promise<never> {
        const failure = (await store.failures()).find((item) => item.date === date && item.key === key)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        const tried = failure && failure.attempts > 0 ? `那天试了 ${failure.attempts} 次都没取到：` : '原因：'
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        const why = failure ? `；${tried}${failure.reason}` : ''
        throw new NoSeriesError(
          'source_unsupported',
          `${date} 这一天没有存档（上游只给当天的，没存下的补不回来）${why}`,
        )
      }

      return {
        ...source,
        async query(dataset, params, signal) {
          const key = seriesKeyOf(dataset, params)
          if (!key) return query(dataset, params, signal)
          const requested = typeof params.date === 'string' ? params.date : undefined
          const today = beijingDate(clock.now())
          if (requested !== undefined && requested < today) {
            if (!isTradingDay(requested, 'cn')) throw new NoSeriesError('non_trading_day', `${requested} 不是交易日`)
            const entry = await store.get(requested, key)
            if (!entry) return missing(requested, key)
            const venue = dataset === CN_SNAPSHOT.id ? params.venue : undefined
            return typeof venue === 'string'
              ? { ...entry.table, rows: entry.table.rows.filter((row) => String(row.symbol).endsWith(`.${venue}`)) }
              : entry.table
          }
          // 今天、更晚的、不写日期的：问上游。涨跌分布的上游认日期；别的三张的数据集定义里有 date，但上游只给当天，不往下传。
          const live =
            dataset === CN_BREADTH.id
              ? params
              : Object.fromEntries(Object.entries(params).filter(([name]) => name !== 'date'))
          const table = await query(dataset, live, signal)
          // 收盘后有人看了当天的表，顺手存（全市场快照按交易所筛过的不存：存档要整张）。
          const now = clock.now()
          if (
            isTradingDay(today, 'cn') &&
            now >= settledAt(today) &&
            describesDay(table, today) &&
            params.venue === undefined
          ) {
            const stored = await store.get(today, key)
            if (!stored || now - stored.fetchedAt >= REWRITE_MS) {
              await store
                .put(today, key, { fetchedAt: now, table })
                .then(() => store.clearFailure(today, key))
                .catch((error: unknown) => log?.(`A 股日序列存档 ${today}/${key} 写不进去`, error))
            }
          }
          return table
        },
      }
    },
  }
}
