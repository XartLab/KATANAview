// SPDX-License-Identifier: AGPL-3.0-only
// A 股「只给当天」的盘面数据集的日序列存档（#2167 第一刀，跟踪票 #2164）：涨跌分布、板块行情、板块资金流向、全市场快照，上游都只给当天，
// 不存就丢；涨停四池、涨停原因、龙虎榜上游留约 30 天，由 archive.ts / daily.ts 管，不在这里。题材热点 cn.themes 是涨停原因按「+」拆出来的，
// 涨停原因存了它就能按日取（reasons.ts），也不在这里。
// - 包在数据源适配器外面（withDaySeries）：不改 ashare/index.ts；真实的 A 股连接与测试车道的模拟 A 股用同一套。
// - 存什么：上游给的那张表原样（DatasetTable，数值不动），外加取数时间 fetchedAt；来源在表里（source.provider）。放数据目录
//   ashare/day-series/{日期}/{编号}.json.gz，一个数据集一天一个文件，没给数据目录、或者这个进程只读
//   （archive.ts 文件头），就只在内存里。先写临时文件再改名（replace-file.ts）。
// - 什么时候取：交易日（isTradingDay，沪深休市日历，没有这一年的日历就只排除周末）北京时间 15:05 之后，每分钟看一次，哪张还没存就取。
//   取回来的表描述的不是这一天（asOf 不在这一天）就不存、按失败记，不拿别的日子顶替。
// - 重复取同一天：后取的覆盖先取的。收盘后有人看当天的表时顺手存一次，离上一次存的取数时间不到 10 分钟就不重写
//   （10 分钟：全市场快照盘后十分钟才重取，datasets.ts，再勤也是同一张表）。
// - 失败：记在 failures.json（哪天、哪张、原因、试了几次），30 分钟后再试（同 daily.ts 的 RETRY_MS），到那天过完还没取到就留着这条记录并写日志，
//   读那天时把原因写进「没有存档」里。上游不会回头给往日的数，所以补取只在当天里。
// - 读：按日期取往日的，有存档就原样给，没有抛「这一天没有存档」（不拿别的日子顶，不给空表）；今天和更晚的、不写日期的照旧问上游。
// - 分时（cn.intraday，#2661）：上游自己留最近 5 个交易日，所以往日的先读存档，没有再问上游（问到了顺手存下）；两边都没有才写原因。
//   存的是看板那一包（不写品种）和九只主要指数各一份（datasets.ts 的 INDICES），别的品种不存。

import { CN_HOT_STOCKS } from '@katanaview/market/wire/cn/attention'
import { CN_BOARD_CHANGES } from '@katanaview/market/wire/cn/board-changes'
import { pendingGap, retryableGap } from './board-changes.ts'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_BOARDS, CN_BREADTH } from '@katanaview/market/wire/cn/boards'
import { recountBreadth } from './breadth.ts'
import { CN_FUND_FLOW } from '@katanaview/market/wire/cn/flows'
import { CN_INTRADAY } from '@katanaview/market/wire/cn/intraday'
import { CN_INDICES, CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { CN_SENTIMENT } from '@katanaview/market/wire/cn/derived'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import type { SourceAdapter } from '../../sources.ts'
import { settledAt } from './archive.ts'
import { INDICES } from './datasets.ts'
import { beijingDate } from './periods.ts'
import { refOf } from './symbols.ts'
import { ALWAYS_WRITABLE, type WriteLock } from '../../warehouse/write-lock.ts'
import { replaceFile } from './replace-file.ts'
import { parseJsonUnknown } from '../../safe-json.ts'

const MINUTE = 60_000
/** 失败后再试的间隔：同 daily.ts 的 RETRY_MS（#447）。 */
const RETRY_MS = 30 * MINUTE
/** 同一天已经存了，再存一次至少隔多久：全市场快照盘后十分钟才重取（datasets.ts），再勤也是同一张表。 */
const REWRITE_MS = 10 * MINUTE

/** 要存的表：存档里的键、数据集编号、问上游的参数（date 是今天）。 */
export type SeriesSpec = {
  key: string
  dataset: string
  params(date: string): Record<string, unknown>
  /** 这张表算不算取全了：不全时写原因，按失败记、过 30 分钟再取，不存（不给就是取到就算）。 */
  incomplete?(table: DatasetTable): string | null
  /** 缺了一部分、当天还可能补上：这张先存着（总比没有强），当天过会儿再取来换掉。 */
  retry?(table: DatasetTable): string | null
}

/** 上游没给全的表（source.incomplete 写着缺几个）不存成那天的终值，过会儿再取。 */
const partOf = (table: DatasetTable) => table.source.incomplete ?? null

export const SERIES: readonly SeriesSpec[] = [
  {
    key: 'cn.breadth',
    dataset: CN_BREADTH.id,
    params: (date) => ({ date }),
    // 成交额那一半没取到的（breadth.ts）先不存：存过的那天不再取，成交额就补不上了。
    incomplete: (table) => table.source.incomplete ?? null,
  },
  { key: 'cn.boards.concept', dataset: CN_BOARDS.id, params: () => ({ type: 'concept' }), incomplete: partOf },
  { key: 'cn.boards.industry', dataset: CN_BOARDS.id, params: () => ({ type: 'industry' }), incomplete: partOf },
  { key: 'cn.fundFlow.concept', dataset: CN_FUND_FLOW.id, params: () => ({ type: 'concept' }) },
  { key: 'cn.fundFlow.industry', dataset: CN_FUND_FLOW.id, params: () => ({ type: 'industry' }) },
  {
    key: 'cn.snapshot',
    dataset: CN_SNAPSHOT.id,
    params: () => ({}),
    incomplete: partOf,
  },
  // 每日数据汇总（#2681）的三大指数与温度：上游只给当天，收盘后存一份。只给汇总按日读（daily-digest.ts），不经 seriesKeyOf 改 cn.indices、cn.sentiment 自己的读法。
  { key: 'cn.indices', dataset: CN_INDICES.id, params: () => ({}) },
  {
    key: 'cn.sentiment',
    dataset: CN_SENTIMENT.id,
    params: (date) => ({ date }),
    // 服务刚起来时情绪分要的全市场行情还在后台取，表里只有投机一维、总分是空的：这时存下就再也补不上了（存过的那天不再取），按失败记、过会儿再取（#2685 评审）。
    incomplete: (table) =>
      typeof table.rows[0]?.emotionScore === 'number'
        ? null
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因写进日志与 failures.json，不进界面的翻译（同文件里别的原因）
          '情绪总分还没算出来（全市场行情还在取）',
  },
  // 每日复盘（#2423）：板块异动时间线。上游只给当天，不存就丢。
  {
    key: 'cn.boardChanges',
    dataset: CN_BOARD_CHANGES.id,
    params: (date) => ({ date }),
    incomplete: pendingGap,
    retry: retryableGap,
  },
  // 复盘页的人气榜（#2423 整页换日）：上游只给当前小时榜。
  { key: 'cn.hot.popularity', dataset: CN_HOT_STOCKS.id, params: () => ({ list: 'popularity' }) },
  { key: 'cn.hot.soaring', dataset: CN_HOT_STOCKS.id, params: () => ({ list: 'soaring' }) },
  // 分时（#2661）：看板那一包加九只主要指数，各一个文件。
  { key: CN_INTRADAY.id, dataset: CN_INTRADAY.id, params: (date) => ({ date }) },
  ...INDICES.map((symbol) => ({
    key: `${CN_INTRADAY.id}.${refOf(symbol)}`,
    dataset: CN_INTRADAY.id,
    params: (date: string) => ({ symbol: refOf(symbol), date }),
  })),
]

const INDEX_REFS: ReadonlySet<string> = new Set(INDICES.map(refOf))
/** 上游自己留几天的数据集（#2661）：往日的先读存档，没有再问上游，不直接说没有。 */
const UPSTREAM_KEEPS: ReadonlySet<string> = new Set([CN_INTRADAY.id])

/** 一次取数（数据集加参数）对应存档里的哪一张；不是这几张返回 null。 */
export function seriesKeyOf(dataset: string, params: Record<string, unknown>): string | null {
  if (dataset === CN_BREADTH.id) return 'cn.breadth'
  if (dataset === CN_BOARDS.id || dataset === CN_FUND_FLOW.id) {
    const type = params.type
    return type === 'concept' || type === 'industry' ? `${dataset}.${type}` : null
  }
  if (dataset === CN_SNAPSHOT.id) return 'cn.snapshot'
  if (dataset === CN_BOARD_CHANGES.id) return 'cn.boardChanges'
  if (dataset === CN_HOT_STOCKS.id) {
    const list = params.list
    return list === 'popularity' || list === 'soaring' ? `cn.hot.${list}` : null
  }
  if (dataset === CN_INTRADAY.id) {
    const symbol = params.symbol
    if (symbol === undefined) return CN_INTRADAY.id
    return typeof symbol === 'string' && INDEX_REFS.has(symbol) ? `${CN_INTRADAY.id}.${symbol}` : null
  }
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

function isFailure(value: unknown): value is SeriesFailure {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.date === 'string' &&
    typeof item.key === 'string' &&
    typeof item.reason === 'string' &&
    Number.isFinite(item.at) &&
    Number.isFinite(item.attempts)
  )
}

/** 还没落盘的一处改动：先清不清掉旧的，再加上哪一条。 */
type FailureEdit = { reset: boolean; added: SeriesFailure | null }

const addFailure = (old: SeriesFailure | null | undefined, added: SeriesFailure): SeriesFailure => {
  if (!old) return added
  if (added.attempts === 0) return old
  // 次数相加，时刻和原因留较晚那次真失败的；占位（0 次）不算。
  return { ...(old.attempts > 0 && added.at < old.at ? old : added), attempts: old.attempts + added.attempts }
}

export type SeriesStore = {
  get(date: string, key: string): Promise<SeriesEntry | null>
  put(date: string, key: string, entry: SeriesEntry): Promise<void>
  failures(): Promise<SeriesFailure[]>
  /** 记一次没取到。attempts 是这次新增的次数，加在已有的上面；0 是补一条占位，已经有记录就不动它。 */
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
  /** 数据目录的写权限（history.writeLock），每次写的时候现问；不给就是能写。 */
  writer?: WriteLock
  log?: (message: string, error?: unknown) => void
}): SeriesStore {
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'day-series') : null
  const memory = new Map<string, SeriesEntry>()
  /** 拿着锁却没写成的失败记录：下次写时一起补。 */
  const owed = new Map<string, FailureEdit>()
  /** 没锁（或没有数据目录）时记的：只在本进程里看，不补进盘，那段时间别的服务可能记了更新的。 */
  const local = new Map<string, FailureEdit>()
  const fileOf = (date: string, key: string) => join(folder!, date, `${key}.json.gz`)
  const failuresFile = () => join(folder!, 'failures.json')
  const writer = options.writer ?? ALWAYS_WRITABLE

  // 每次照盘上读，不缓存：写权限会换手，拿着旧的一份去写会盖掉别的进程记下的。读错照抛，只有没有这个文件才算空。
  async function readFailures(): Promise<Map<string, SeriesFailure>> {
    const found = new Map<string, SeriesFailure>()
    if (!folder) return found
    let text: string
    try {
      text = await readFile(failuresFile(), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found
      throw error
    }
    const list: unknown = parseJsonUnknown(text)
    if (!Array.isArray(list)) throw new Error('failures.json 不是一个列表')
    for (const item of list as unknown[]) {
      if (!isFailure(item)) throw new Error('failures.json 里有认不出的条目')
      const id = failureId(item.date, item.key)
      if (found.has(id)) throw new Error(`failures.json 里 ${id} 有两条`)
      found.set(id, item)
    }
    return found
  }
  /** 把一处改动加到列表上；返回有没有变。 */
  const edit = (list: Map<string, SeriesFailure>, id: string, { reset, added }: FailureEdit) => {
    const old = list.get(id)
    const base = reset ? undefined : old
    const next = added ? addFailure(base, added) : base
    if (next) list.set(id, next)
    else list.delete(id)
    return next !== old
  }
  /** 把一次没取到（null 是取到了）并进还没落盘的那份。 */
  const note = (edits: Map<string, FailureEdit>, id: string, failure: SeriesFailure | null) => {
    const waiting = edits.get(id)
    edits.set(
      id,
      failure
        ? { reset: waiting?.reset ?? false, added: addFailure(waiting?.added, failure) }
        : { reset: true, added: null },
    )
  }
  let saving: Promise<void> = Promise.resolve()
  /** 改一条：读、改、写整段持锁，进程内排队。 */
  function saveFailure(id: string, failure: SeriesFailure | null): Promise<void> {
    saving = saving.then(async () => {
      if (!folder) return note(local, id, failure)
      let locked = false
      try {
        await writer.write(async () => {
          locked = true
          local.delete(id)
          note(owed, id, failure)
          const list = await readFailures()
          let changed = false
          for (const [each, change] of owed) changed = edit(list, each, change) || changed
          if (changed) await replaceFile(failuresFile(), JSON.stringify([...list.values()]))
          owed.clear()
          return true
        })
      } catch (error) {
        options.log?.('A 股日序列存档：failures.json 这次没写成，原文件没动，下次一起补', error)
      }
      if (locked) return
      // 锁没了：欠着的也不再补，留在本进程里看。
      for (const [each, change] of owed) local.set(each, change)
      owed.clear()
      note(local, id, failure)
    })
    return saving
  }

  return {
    async get(date, key) {
      const own = memory.get(`${date}/${key}`)
      if (own || !folder) return own ?? null
      let raw: Buffer
      try {
        raw = await readFile(fileOf(date, key))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      try {
        const entry: unknown = parseJsonUnknown(gunzipSync(raw).toString('utf8'))
        if (isEntry(entry)) return entry
      } catch {
        // 下面一起记
      }
      options.log?.(`A 股日序列存档 ${date}/${key} 读不出来，当作没有`)
      return null
    },
    async put(date, key, entry) {
      const stored =
        folder !== null &&
        (await writer.write(async () => {
          await replaceFile(fileOf(date, key), gzipSync(JSON.stringify(entry)))
          return true
        }))
      // 写了盘就去掉没锁时留在内存里的那份，不让它挡着盘上的。
      if (stored) memory.delete(`${date}/${key}`)
      else memory.set(`${date}/${key}`, entry)
    },
    async failures() {
      await saving
      const list = await readFailures().catch((error: unknown) => {
        options.log?.('A 股日序列存档：failures.json 读不出来，这次只给没落盘的', error)
        return new Map<string, SeriesFailure>()
      })
      for (const [id, change] of [...local, ...owed]) edit(list, id, change)
      return [...list.values()]
    },
    fail: (failure) => saveFailure(failureId(failure.date, failure.key), failure),
    clearFailure: (date, key) => saveFailure(failureId(date, key), null),
    async days() {
      const own = [...memory.keys()].map((id) => id.split('/')[0]!)
      if (!folder) return [...new Set(own)].toSorted()
      try {
        const kept = (await readdir(folder)).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
        return [...new Set([...kept, ...own])].toSorted()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [...new Set(own)].toSorted()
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

      async function capture(spec: SeriesSpec, date: string, signal: AbortSignal) {
        const table = await runInBackground(() => query(spec.dataset, spec.params(date), signal))
        if (!describesDay(table, date))
          throw new Error(`上游给的 ${spec.key} 描述的是 ${beijingDate(table.asOf)}，不是 ${date}`)
        const why = spec.incomplete?.(table)
        if (why) throw new Error(`${date} 的 ${spec.key} 不全：${why}`)
        await store.put(date, spec.key, { fetchedAt: clock.now(), table })
        const again = spec.retry?.(table)
        if (again) throw new Error(`${date} 的 ${spec.key} 不全，先存着这张：${again}`)
        await store.clearFailure(date, spec.key)
        log?.(`A 股日序列存档：存下了 ${date} 的 ${spec.key}`)
      }

      async function attempt(spec: SeriesSpec, date: string) {
        const id = failureId(date, spec.key)
        const stored = await store.get(date, spec.key)
        if (stored && !spec.retry?.(stored.table)) return
        if ((retryAt.get(id) ?? -Infinity) > clock.now()) return
        try {
          await capture(spec, date, new AbortController().signal)
          retryAt.delete(id)
        } catch (error) {
          await store.fail({
            date,
            key: spec.key,
            at: clock.now(),
            reason: messageOf(error),
            attempts: 1,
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
      if (!clock.replay) {
        void run()
        clock.every(MINUTE, run)
      }

      async function missing(date: string, key: string, upstream?: string): Promise<never> {
        const failure = (await store.failures()).find((item) => item.date === date && item.key === key)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        const tried = failure && failure.attempts > 0 ? `那天试了 ${failure.attempts} 次都没取到：` : '原因：'
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        const why = failure ? `；${tried}${failure.reason}` : ''
        // 上游自己留几天的（分时）：写上游为什么也没有（如「只给最近 5 个交易日」），不说「上游只给当天的」。
        if (upstream !== undefined)
          throw new NoSeriesError('source_unsupported', `${date} 没有存档，上游也取不到：${upstream}${why}`)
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
            if (!entry && UPSTREAM_KEEPS.has(dataset)) {
              let table: DatasetTable
              try {
                table = await query(dataset, params, signal)
              } catch (error) {
                return missing(requested, key, messageOf(error))
              }
              // 往日的整天，上游给到了：顺手存下，过了上游留的那几天也还能看。
              if (!clock.replay && describesDay(table, requested))
                await store
                  .put(requested, key, { fetchedAt: clock.now(), table })
                  .then(() => store.clearFailure(requested, key))
                  .catch((error: unknown) => log?.(`A 股日序列存档 ${requested}/${key} 写不进去`, error))
              return table
            }
            if (!entry) return missing(requested, key)
            const venue = dataset === CN_SNAPSHOT.id ? params.venue : undefined
            if (dataset === CN_BREADTH.id) return recountBreadth(entry.table)
            return typeof venue === 'string'
              ? { ...entry.table, rows: entry.table.rows.filter((row) => String(row.symbol).endsWith(`.${venue}`)) }
              : entry.table
          }
          // 今天、更晚的、不写日期的：问上游。涨跌分布的上游认日期；别的三张的数据集定义里有 date，但上游只给当天，不往下传。
          const live =
            dataset === CN_BREADTH.id || UPSTREAM_KEEPS.has(dataset)
              ? params
              : Object.fromEntries(Object.entries(params).filter(([name]) => name !== 'date'))
          const table = await query(dataset, live, signal)
          // 收盘后有人看了当天的表，顺手存（全市场快照按交易所筛过的不存：存档要整张）。
          const now = clock.now()
          if (
            isTradingDay(today, 'cn') &&
            !clock.replay &&
            now >= settledAt(today) &&
            describesDay(table, today) &&
            !SERIES.find((spec) => spec.key === key)?.incomplete?.(table) &&
            params.venue === undefined
          ) {
            const stored = await store.get(today, key)
            const retry = SERIES.find((spec) => spec.key === key)?.retry
            // 缺一部分的不盖掉已经存下的全表；全的随时换掉缺一部分的。
            const worse = stored && retry?.(table) && !retry(stored.table)
            const better = stored && retry?.(stored.table) && !retry(table)
            if (!stored || better || (!worse && now - stored.fetchedAt >= REWRITE_MS)) {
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
