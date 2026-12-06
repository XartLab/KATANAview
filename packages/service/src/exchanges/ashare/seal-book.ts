// SPDX-License-Identifier: AGPL-3.0-only
// A 股封板盘口（#2768，TSP L06 / L07 / L08）：涨停池、跌停池里的票在连续竞价时段批量取五档，用 cn-seal.ts 判真封 / 假封，
// 记当天每只票的封单走势与骤减、开板、回封的时刻，出数据集 cn.seals（wire/cn/seals.ts）。做法同板块盘中快照（board-intraday.ts）：
// - 包在数据源适配器外面（withSealBook）：源本身声明了 cn.seals（模拟源）就原样透传；没有涨停池的源不加。
// - 五档从哪来：depth5 的路由（router.ts 的 sealDepth），默认是内置的腾讯行情快照，用户另指了五档源就用它；生效源取不到、
//   或只能逐只订阅（不能批量），整张表写 pending（no_depth）并把原因写进表的 incomplete，不换源。
// - 什么时候取：交易日的连续竞价时段（规则表 sessionOf 的 continuous：09:30–11:30、13:00–14:57），每 TICK_MS 一轮。
//   集合竞价时段不取（TSP depth_service.py 的 _is_continuous_trading 同理：竞价时的买卖一不是连续竞价的语义，会把 11:30 定格的结论盖掉）；
//   比 TSP 多排除 14:57–15:00 的收盘集合竞价（它取到 15:00）。
// - 一轮：取今天的 cn.limitUp、cn.limitDown（池子自己有缓存），把两池的票按 QUOTE_BATCH 一批取五档，涨跌停价由品种目录的规则表算
//   （sealLimits：rulesFor + limitPrices，前收盘价用五档快照里的），判定、比较、记下来。
// - 只在内存里：服务重启后今天之前的走势没了，往日（历史日期）整张表写 pending（historical）。要不要落盘另开票（#2768 遗留）。
//
// 数字的依据：
// - TICK_MS = 10 秒：TSP 的五档轮询间隔下限 INTERVAL_HARD_MIN = 10.0（depth_service.py，MIT，ef7a9c9c，2026-12-07 读）。
//   腾讯 qt.gtimg.cn 的限频余量没实测：两池 150–200 只是每轮 3–4 个请求，加实时行情的 5 秒一轮，待定（测量票 #2769）。

import {
  emptySealHistory,
  recordSeal,
  sealLimits,
  sealRow,
  sealVerdict,
  type SealHistory,
  type SealSide,
} from '@katanaview/market/cn-seal'
import type { Instrument } from '@katanaview/market/instruments'
import { isTradingDay, previousTradingDay, sessionOf } from '@katanaview/market/rules'
import { CN_BROKEN, CN_LIMIT_DOWN, CN_LIMIT_UP } from '@katanaview/market/wire/cn/pools'
import { CN_SEALS } from '@katanaview/market/wire/cn/seals'
import { describeDataset, type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { textOf } from '@katanaview/market/wire/message'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { runInBackground } from '../../priority.ts'
import type { SourceAdapter } from '../../sources.ts'
import { beijingDate } from './periods.ts'
import type { SealDepth } from './router.ts'

const PROVIDER = 'local-depth'
const BEIJING = 8 * 3_600_000
/** 一轮的间隔，见文件头。 */
export const TICK_MS = 10_000

export type SealBookOptions = { depth: SealDepth; log?: (message: string, error?: unknown) => void }

class SealBookError extends WireError {
  constructor(code: 'not_ready' | 'non_trading_day', text: string) {
    super('source_error', text, { code, text })
  }
}

/**
 * 取哪几个池子：涨停、炸板（今天摸过涨停又开了的，还是涨停那一侧）、跌停。炸板池也算进来：票炸板后会从涨停池挪到炸板池，
 * 不跟着它，炸板与之后的回封就记不到（#2771 Codex P1）。源没有炸板池时当空表。
 */
const sides = [
  { side: 'up', dataset: CN_LIMIT_UP.id },
  { side: 'up', dataset: CN_BROKEN.id },
  { side: 'down', dataset: CN_LIMIT_DOWN.id },
] as const

/** 一只当天跟踪过的票：哪一侧、池子里最后一次给的那一行（名字、连板、首封……）。 */
type Tracked = { side: SealSide; row: DatasetRow }

/** 一个适配器包上封板盘口：数据源对象一打开就在连续竞价时段每 TICK_MS 取一轮。 */
export function withSealBook(adapter: SourceAdapter, options: SealBookOptions): SourceAdapter {
  const { log } = options
  const declares = (id: string) => adapter.info().datasets?.some((spec) => spec.id === id) ?? false
  const native = () => declares(CN_SEALS.id)
  return {
    ...adapter,
    info() {
      const info = adapter.info()
      if (native() || !declares(CN_LIMIT_UP.id)) return info
      return {
        ...info,
        datasets: [
          ...(info.datasets ?? []),
          describeDataset(CN_SEALS, {
            refresh: { kind: 'interval', seconds: TICK_MS / 1000 },
            origin: {
              provider: PROVIDER,
              official: false,
              note: 'Five-level order book of the limit-up and limit-down pools, polled by the local service during continuous trading',
            },
          }),
        ],
      }
    },
    open(clock: ServiceClock): ServedSource {
      const source = adapter.open(clock)
      const inner = source.query
      if (!inner || native()) return source
      const query = inner.bind(source)
      let day = ''
      let histories = new Map<string, SealHistory>()
      /**
       * 当天跟踪过的票（按第一次出现的次序）：离开了池子也接着取五档、接着出行，开板与回封才不漏（#2771 Codex P1）。换日清空。
       */
      let tracked = new Map<string, Tracked>()
      let instruments: Map<string, Instrument> | null = null
      /** 最近一轮没取成的原因（写进表的 incomplete）；取成了清掉。 */
      let lastError: string | null = null
      let lastRound: number | null = null
      let round: Promise<void> | null = null

      /** 那一天的三个池子；炸板池取不到（源没有）当空表，涨停、跌停取不到照常抛。 */
      const pools = (date: string, signal: AbortSignal, background: boolean) =>
        Promise.all(
          sides.map(async ({ side, dataset }) => {
            const get = () => query(dataset, { date }, signal)
            try {
              return { side, table: (await (background ? runInBackground(get) : get())) as DatasetTable | null }
            } catch (error) {
              if (dataset === CN_BROKEN.id) return { side, table: null }
              throw error
            }
          }),
        )

      async function tick() {
        const now = clock.now()
        const today = beijingDate(now)
        if (!isTradingDay(today, 'cn')) return
        if (day !== today) {
          day = today
          histories = new Map()
          tracked = new Map()
          instruments = null
          lastRound = null
        }
        instruments ??= new Map((await source.directory!()).instruments.map((item) => [item.ref, item]))
        const any = instruments.values().next().value
        if (!any || sessionOf(any, now)?.phase !== 'continuous') return
        const depth = options.depth(clock)
        if (!depth.ok) {
          lastError = textOf(depth.reason.text)
          return
        }
        // 池子里的行盖掉旧的（行信息取最新的）；离开了池子的照旧留在 tracked 里接着取。
        for (const { side, table } of await pools(today, new AbortController().signal, true))
          for (const row of table?.rows ?? []) tracked.set(String(row.symbol), { side, row })
        const refs = [...tracked.keys()]
        if (refs.length === 0) {
          lastError = null
          lastRound = now
          return
        }
        const quotes = await depth.batch(refs, new AbortController().signal)
        for (const [ref, { side }] of tracked) {
          const quote = quotes.get(ref)
          const instrument = instruments.get(ref)
          const history = histories.get(ref) ?? emptySealHistory()
          // 这一轮上游没给、或给的不是今天的快照：写「还没取到」，不拿旧结论冒充现在的；比较用的状态留着（sealChange 跳过 pending），
          // 下一次取到再比（#2771 Codex P2）。
          if (!quote || !instrument || beijingDate(quote.time) !== today) {
            histories.set(ref, recordSeal(history, now, { status: 'pending', side, reason: 'not_fetched' }))
            continue
          }
          // 时刻用快照自己的（腾讯的行情时间），不用本机轮询的时刻；同一份旧快照又来一次、或比上次的还早（倒序），不再记（#2771 Codex P2）。
          if (history.at !== null && quote.time <= history.at) continue
          const { limit, tick: tickSize } = sealLimits(instrument, quote.time, quote.prevClose)
          const verdict = quote.halted
            ? ({ status: 'pending', side, reason: 'suspended' } as const)
            : sealVerdict({ last: quote.last, limit, tick: tickSize, book: quote, side })
          histories.set(ref, recordSeal(history, quote.time, verdict))
        }
        lastError = null
        lastRound = now
      }

      function run(): Promise<void> {
        round ??= tick()
          .catch((error: unknown) => {
            lastError = error instanceof Error ? error.message : String(error)
            log?.('A 股封板盘口：这一轮没取成', error)
          })
          .finally(() => {
            round = null
          })
        return round
      }
      void run()
      clock.every(TICK_MS, run)

      return {
        ...source,
        async query(dataset, params, signal) {
          if (dataset !== CN_SEALS.id) return query(dataset, params, signal)
          const parsed = CN_SEALS.params.safeParse(params)
          if (!parsed.success)
            throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
          const now = clock.now()
          const today = beijingDate(now)
          const local = new Date(now + BEIJING)
          const opened = local.getUTCHours() * 60 + local.getUTCMinutes() >= 9 * 60 + 30
          const date =
            parsed.data.date ?? (isTradingDay(today, 'cn') && opened ? today : previousTradingDay(today, 'cn'))
          if (date > today) throw new SealBookError('not_ready', `${date} 还没到`)
          if (!isTradingDay(date, 'cn')) throw new SealBookError('non_trading_day', `${date} 不是交易日`)
          const tables = await pools(date, signal, false)
          const known = tables.flatMap(({ table }) => (table ? [table] : []))
          const depth = options.depth(clock)
          const historical = date !== today || date !== day
          // 整张表的原因：往日（或服务今天还没开始记）是历史日期；今天五档源取不到是没有五档能力。
          const pending = historical ? ('historical' as const) : depth.ok ? null : ('no_depth' as const)
          // 行：现在池子里的（涨停、炸板、跌停），再加今天跟踪过、现在不在任何池子里的（用它最后一次的行信息）；一只一行，涨停一侧在前。
          const listed = new Map<string, Tracked>()
          for (const { side, table } of tables)
            for (const row of table?.rows ?? []) listed.set(String(row.symbol), { side, row })
          if (!historical) for (const [ref, item] of tracked) if (!listed.has(ref)) listed.set(ref, item)
          const ordered = [...listed].sort(([, a], [, b]) => (a.side === b.side ? 0 : a.side === 'up' ? -1 : 1))
          const rows: DatasetRow[] = ordered.map(([ref, { side, row }]) =>
            sealRow(row, side, pending ? null : (histories.get(ref) ?? null), pending),
          )
          // incomplete 是给人看的细节（同别的 A 股表写英文）；界面按每行的 reason 写本地化的一句，再附这句。
          const incomplete = historical
            ? `The order book of ${date} was not kept: the local service only polls it during that day's session, so past days cannot be filled in`
            : !depth.ok
              ? `No five-level depth: ${textOf(depth.reason.text)}`
              : lastError
                ? `Last round failed: ${lastError}`
                : lastRound === null
                  ? `No depth yet today: polled every ${TICK_MS / 1000} s during continuous trading (09:30–11:30, 13:00–14:57)`
                  : undefined
          const asOf = historical ? Math.max(...known.map((table) => table.asOf)) : (lastRound ?? now)
          const table: DatasetTable = {
            dataset: CN_SEALS.id,
            asOf,
            availableAt: historical ? Math.max(...known.map((table) => table.availableAt)) : (lastRound ?? now),
            source: { provider: PROVIDER, fallback: false, ...(incomplete ? { incomplete } : {}) },
            rows,
          }
          return table
        },
      }
    },
  }
}
