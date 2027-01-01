// SPDX-License-Identifier: AGPL-3.0-only
// A 股板块盘中轮动的分钟快照存档（TSP L16、复盘吧 Z103）：板块资金流向（cn.fundFlow，新浪那一套板块：平均涨跌幅、流入、流出、净流入）
// 上游只给此刻的一张表，不存就没有盘中走势。这里在交易时段每分钟取一份、存下来，由它算出五个数据集（wire/cn/board-intraday.ts，算法在
// market 的 cn-board-intraday.ts）。做法同日序列存档（day-series.ts）与盘中分钟序列（#2374 的 intraday-series.ts）：
// - 包在数据源适配器外面（withBoardIntraday）：不改 ashare/index.ts；源本身声明了这几个数据集（模拟源）就原样透传。
// - 什么时候取：交易日（isTradingDay）北京时间 09:30–15:00 含两头、外加 15:01 那一轮（收盘那一分钟的表），每分钟一轮，概念、行业各问一次。
//   依据：cn.fundFlow 的能力声明是 60 秒刷新。采样跳过已取回的表，免得上一分钟末看表留下的缓存挤掉这一分钟。
//   新浪限频按 IP（sina-flow.ts 文件头）：每分钟两次走已有的串行请求口，跟看板共用在途请求；限频的余量没实测，待定（测量票 #2676）。
// - 新旧：新浪几台机器的缓存不一样新，刚开盘十来分钟还会给上一个交易日的表（2026-12-25 实测）。存的时候照存，读的时候换成
//   手上最新的一份（cn-board-intraday.ts 的 dropStale）；09:00 到 09:30 之间先存一份当底，认得出「还是昨天的」。
// - 哪一分钟：表的 asOf 落到的那一分钟（不是定时器响的那一分钟）；不在今天的交易时段里的不存；同一分钟只存一份（先存的留着，读的时候按后存的去重）。
// - 存档：数据目录 ashare/board-intraday/{日期}/{concept|industry}.ndjson，一分钟一行追加（{time, capturedAt, rows: [[代码, 名字, 涨跌幅, 净流入, 成交额]]}），
//   崩了只丢最后半行，读的时候跳过读不出的行。没给数据目录就只在内存里。成交额 = 流入 + 流出（新浪页面没写两者之和是不是成交额，待核对，#2676）。
// - 留多久：最近 RETAIN_DAYS 个有存档的交易日，更早的整天删掉（每天第一轮时清一次）。
// - 读：不写日期是最近一个该有快照的交易日（交易日 09:30 之后是今天，否则上一个交易日）；那天一份都没有就照实写原因，不拿更早的一天顶。

import { appendFile, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  boardIntradayTable,
  dropStale,
  floorMinute,
  inSession,
  type BoardReading,
  type BoardSnapshot,
} from '@katanaview/market/cn-board-intraday'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_BOARD_TYPES, type CnBoardType } from '@katanaview/market/wire/cn/boards'
import {
  CN_BOARD_INTRADAY_DATASETS,
  type CnBoardIntradayParams,
  type CnBoardRelayParams,
} from '@katanaview/market/wire/cn/board-intraday'
import { CN_FUND_FLOW } from '@katanaview/market/wire/cn/flows'
import { describeDataset, type DatasetRow } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import type { SourceAdapter } from '../../sources.ts'
import { ALWAYS_WRITABLE, type WriteLock } from '../../warehouse/write-lock.ts'
import { beijingDate } from './periods.ts'
import { withFreshTable } from './table-cache.ts'

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'local-archive'
/**
 * 留几个交易日。待定（测量票 #2676）：起始值按体积估——概念约 180 个、行业约 50 个板块，一分钟一行约 10 KB，一天 242 行约 2.5 MB，
 * 10 天约 25 MB；10 天够回看两周的盘中轮动。要不要更久、存多密，等测量票定。
 */
export const RETAIN_DAYS = 10

type Line = { time: number; capturedAt: number; rows: [string, string, number | null, number | null, number | null][] }

export type BoardIntradayStore = {
  /** 那一天那一类的全部快照（按存的次序）；没有是空数组。 */
  load(date: string, type: CnBoardType): Promise<BoardSnapshot[]>
  append(date: string, type: CnBoardType, snapshot: BoardSnapshot): Promise<void>
  /** 有存档的日子（从早到晚）。 */
  days(): Promise<string[]>
  /** 只留最近 keep 天，返回删掉的日子。 */
  prune(keep: number): Promise<string[]>
}

const toLine = (snapshot: BoardSnapshot): Line => ({
  time: snapshot.time,
  capturedAt: snapshot.capturedAt,
  rows: snapshot.rows.map((row) => [row.code, row.name, row.changePercent, row.netInflow, row.turnover]),
})

const isLine = (value: unknown): value is Line => {
  const line = value as Partial<Line> | null
  return !!line && typeof line.time === 'number' && typeof line.capturedAt === 'number' && Array.isArray(line.rows)
}

const fromLine = (line: Line): BoardSnapshot => ({
  time: line.time,
  capturedAt: line.capturedAt,
  rows: line.rows.map(([code, name, changePercent, netInflow, turnover]) => ({
    code,
    name,
    changePercent,
    netInflow,
    turnover,
  })),
})

export function createBoardIntradayStore(options: {
  dataDir?: string
  /** 数据目录的写权限（history.writeLock），每次写的时候现问；不给就是能写。 */
  writer?: WriteLock
  log?: (message: string, error?: unknown) => void
}): BoardIntradayStore {
  const writer = options.writer ?? ALWAYS_WRITABLE
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'board-intraday') : null
  /** 读过、写过的日子留在内存里（今天的每分钟都要读），键是「日期/类」。 */
  const cache = new Map<string, BoardSnapshot[]>()
  const keyOf = (date: string, type: CnBoardType) => `${date}/${type}`
  const fileOf = (date: string, type: CnBoardType) => join(folder!, date, `${type}.ndjson`)

  async function read(date: string, type: CnBoardType): Promise<BoardSnapshot[]> {
    if (!folder) return []
    let text: string
    try {
      text = await readFile(fileOf(date, type), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const out: BoardSnapshot[] = []
    let bad = 0
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue
      try {
        const line: unknown = JSON.parse(raw)
        if (isLine(line)) out.push(fromLine(line))
        else bad += 1
      } catch {
        bad += 1
      }
    }
    if (bad > 0) options.log?.(`A 股板块盘中快照 ${date}/${type} 有 ${bad} 行读不出来，跳过`)
    return out
  }

  return {
    async load(date, type) {
      const key = keyOf(date, type)
      const hit = cache.get(key)
      if (hit) return hit
      const loaded = await read(date, type)
      cache.set(key, loaded)
      return loaded
    },
    async append(date, type, snapshot) {
      const list = await this.load(date, type)
      list.push(snapshot)
      if (!folder) return
      await writer.write(async () => {
        await mkdir(join(folder, date), { recursive: true })
        await appendFile(fileOf(date, type), `${JSON.stringify(toLine(snapshot))}\n`)
      })
    },
    async days() {
      const memory = [...cache.entries()].filter(([, list]) => list.length > 0).map(([key]) => key.split('/')[0]!)
      let disk: string[] = []
      if (folder) {
        try {
          disk = (await readdir(folder)).filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      return [...new Set([...memory, ...disk])].toSorted()
    },
    async prune(keep) {
      if (folder && !writer.held()) return []
      const all = await this.days()
      const removed = all.slice(0, Math.max(0, all.length - keep))
      const done: string[] = []
      for (const date of removed) {
        if (folder) {
          const deleted = await writer.write(async () => {
            await rm(join(folder, date), { recursive: true, force: true })
            return true
          })
          if (!deleted) continue
        }
        for (const type of CN_BOARD_TYPES) cache.delete(keyOf(date, type))
        done.push(date)
      }
      return done
    },
  }
}

class BoardIntradayError extends WireError {
  constructor(code: 'not_ready' | 'non_trading_day' | 'source_unsupported', text: string) {
    super('source_error', text, { code, text })
  }
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** cn.fundFlow 的一行 → 快照里的读数。成交额 = 流入 + 流出，两样有一样取不到就是空。 */
export function readingOf(row: DatasetRow): BoardReading | null {
  const code = typeof row.code === 'string' ? row.code : ''
  if (!code) return null
  const inflow = num(row.inflow)
  const outflow = num(row.outflow)
  return {
    code,
    name: typeof row.name === 'string' ? row.name : code,
    changePercent: num(row.changePercent),
    netInflow: num(row.netInflow),
    turnover: inflow !== null && outflow !== null ? inflow + outflow : null,
  }
}

const readingsOf = (rows: readonly DatasetRow[]): BoardReading[] =>
  rows.flatMap((row) => {
    const reading = readingOf(row)
    return reading ? [reading] : []
  })

const isOurs = (dataset: string) => CN_BOARD_INTRADAY_DATASETS.some((definition) => definition.id === dataset)
/**
 * 认新旧要把出现过的几版两两比过，存满一天约 50 毫秒（2026-12-25 本机实测 242 份 × 181 个板块）；几个格子每分钟都来读，
 * 没存进新的就用上次认好的。
 */
const settled = new WeakMap<readonly BoardSnapshot[], { count: number; fresh: BoardSnapshot[] }>()
function freshOf(stored: readonly BoardSnapshot[]): BoardSnapshot[] {
  const hit = settled.get(stored)
  if (hit?.count === stored.length) return hit.fresh
  const fresh = dropStale(stored)
  settled.set(stored, { count: stored.length, fresh })
  return fresh
}

/** 开盘前多少分钟里存底。 */
const BASE_MIN = 30
const openOf = (date: string) => Date.parse(`${date}T09:30:00Z`) - BEIJING
const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)

export type BoardIntradayOptions = { store: BoardIntradayStore; log?: (message: string, error?: unknown) => void }

/** 一个适配器包上板块盘中快照：数据源对象一打开就开始在盘中每分钟存；这几个数据集由存下的快照算。 */
export function withBoardIntraday(adapter: SourceAdapter, options: BoardIntradayOptions): SourceAdapter {
  const { store, log } = options
  const declares = (id: string) => adapter.info().datasets?.some((spec) => spec.id === id) ?? false
  const native = () => declares(CN_BOARD_INTRADAY_DATASETS[0].id)
  return {
    ...adapter,
    info() {
      const info = adapter.info()
      if (native() || !declares(CN_FUND_FLOW.id)) return info
      return {
        ...info,
        datasets: [
          ...(info.datasets ?? []),
          ...CN_BOARD_INTRADAY_DATASETS.map((definition) =>
            describeDataset(definition, {
              refresh: { kind: 'interval', seconds: 60 },
              origin: {
                provider: PROVIDER,
                official: false,
                note: 'Minute snapshots of the sector fund-flow table saved by the local service during trading hours',
              },
            }),
          ),
        ],
      }
    },
    open(clock: ServiceClock): ServedSource {
      const source = adapter.open(clock)
      const inner = source.query
      if (!inner || native()) return source
      const query = inner.bind(source)
      /** 每一类最近一次没存上的原因（今天还没快照时写给人看）；存上了就清掉。 */
      const lastError = new Map<CnBoardType, string>()
      let prunedFor = ''
      let round: Promise<void> | null = null

      /** 开盘前存一份当底：这时给的一定是上一个交易日的表。时间写取的那一分钟，读的时候凭它不在交易时段里认出来。 */
      async function captureBase(type: CnBoardType, today: string, now: number) {
        if ((await store.load(today, type)).length > 0) return
        const table = await runInBackground(() => query(CN_FUND_FLOW.id, { type }, new AbortController().signal))
        const rows = readingsOf(table.rows)
        if (rows.length > 0) await store.append(today, type, { time: floorMinute(now), capturedAt: now, rows })
      }

      async function capture(type: CnBoardType, today: string, now: number) {
        const table = await runInBackground(() =>
          withFreshTable(() => query(CN_FUND_FLOW.id, { type }, new AbortController().signal)),
        )
        // 起采那一分钟的数，晚到几秒仍算那一分钟：两类先后取、要排队等请求间隔，回来时可能过了整分，照回来的时间记这一分钟就空了。
        // 晚过一个采样周期的已经是新数，按它自己的时间记。
        const late = clock.now() - now > MINUTE
        const minute = floorMinute(late ? table.asOf : Math.min(table.asOf, now))
        if (beijingDate(minute) !== today || !inSession(minute)) return
        const stored = await store.load(today, type)
        if (stored.some((snapshot) => snapshot.time === minute)) return
        const rows = readingsOf(table.rows)
        if (rows.length === 0) throw new Error('板块资金流向是空表')
        await store.append(today, type, { time: minute, capturedAt: clock.now(), rows })
        lastError.delete(type)
      }

      async function tick() {
        const now = clock.now()
        const today = beijingDate(now)
        if (!isTradingDay(today, 'cn')) return
        const early = now >= openOf(today) - BASE_MIN * MINUTE && now < openOf(today)
        if (!early && !inSession(now) && !inSession(now - MINUTE)) return
        if (prunedFor !== today) {
          prunedFor = today
          const removed = await store.prune(RETAIN_DAYS)
          if (removed.length > 0) log?.(`A 股板块盘中快照：删掉了 ${removed.join('、')}（只留最近 ${RETAIN_DAYS} 天）`)
        }
        for (const type of CN_BOARD_TYPES) {
          try {
            await (early ? captureBase(type, today, now) : capture(type, today, now))
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            lastError.set(type, message)
            log?.(`A 股板块盘中快照：${today} ${hhmm(now)} 的 ${type} 没存上`, error)
          }
        }
      }

      // 同日序列存档：跑的时候又到点不另起一轮；测试的手动时钟拿返回值等这一轮跑完。
      function run(): Promise<void> {
        round ??= tick()
          .catch((error: unknown) => log?.('A 股板块盘中快照：这一轮出错', error))
          .finally(() => {
            round = null
          })
        return round
      }
      if (!clock.replay) {
        void run()
        clock.every(MINUTE, run)
      }

      return {
        ...source,
        async query(dataset, params, signal) {
          if (!isOurs(dataset)) return query(dataset, params, signal)
          const definition = CN_BOARD_INTRADAY_DATASETS.find((item) => item.id === dataset)!
          const parsed = definition.params.safeParse(params)
          if (!parsed.success)
            throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
          const args = parsed.data as CnBoardIntradayParams & Pick<CnBoardRelayParams, 'minutes'>
          const now = clock.now()
          const today = beijingDate(now)
          const local = new Date(now + BEIJING)
          const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 30
          const date = args.date ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
          if (date > today || (date === today && !opened))
            throw new BoardIntradayError('not_ready', `${date} 09:30 开盘后才有第一份板块盘中快照`)
          if (!isTradingDay(date, 'cn')) throw new BoardIntradayError('non_trading_day', `${date} 不是交易日`)
          const stored = await store.load(date, args.type)
          const snapshots = freshOf(stored)
          if (snapshots.length === 0) {
            if (date === today && stored.some((snapshot) => inSession(snapshot.time)))
              throw new BoardIntradayError('not_ready', '上游给的还是上一个交易日的板块资金流向，过几分钟再看')
            if (date === today) {
              const why = lastError.get(args.type)
              throw new BoardIntradayError(
                'not_ready',
                `今天还没存到板块盘中快照：本机服务在交易时段每分钟存一份，开着服务才有${why ? `；上一次没存上：${why}` : ''}`,
              )
            }
            throw new BoardIntradayError(
              'source_unsupported',
              `${date} 没有板块盘中快照：那天盘中本机服务没开着，或已超出只留的最近 ${RETAIN_DAYS} 个交易日（上游只给此刻的表，补不回来）`,
            )
          }
          const close = Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 3_600_000
          const { table, dropped } = boardIntradayTable(dataset, args, {
            snapshots,
            provider: PROVIDER,
            until: date === today ? Math.min(now, close) : close,
          })
          if (dropped > 0) log?.(`A 股板块盘中快照 ${date}/${args.type}：去掉了 ${dropped} 个超出 ±30% 的脏点`)
          return table
        },
      }
    },
  }
}
