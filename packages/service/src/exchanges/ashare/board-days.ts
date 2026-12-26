// SPDX-License-Identifier: AGPL-3.0-only
// 板块涨幅轮动 cn.boardRankRotation 的真数据（#3124）：腾讯每个板块每天的涨跌幅，排名与信号在 data-engine 的 ashare/rotation.rs（跟模拟源同一份算法）。
// - 口径：板块指数的涨跌幅（腾讯给的），不是成分股平均涨幅。在 cn.boards 的全部板块里排：行业是申万二级 124 个，概念是去掉不是题材的之后
//   的全部（2026-12-26 是 747 个），一个不少地取。
// - 往日的：proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param={编号},day,,,65,qfq，一个板块一次请求，回最近 65 根
//   [日期, 开, 收, 高, 低, …]。2026-12-26 从本机实测：811 个概念间隔 150 毫秒串着取，全部取全、没有被限，共 266 秒（中位 176 毫秒、最慢 531 毫秒），
//   最新一天的涨跌幅跟排行表逐个相同。只在缺往日数据时取一遍，取完按天存档（archive.ts），以后不再问。
// - 每天收盘后：那天的只从排行表（cn.boards，几次请求）取一份存下；服务没开着漏了几天，才再取一遍日线补上。
// - 盘中：排行表此刻的涨跌幅接在最后一天，不存。
// 一天的涨幅 = 收盘 ÷ 前一个交易日的收盘 − 1：前一个交易日那根没有的，那天就算没数，不拿更早的收盘顶。

import { ashareBoardRotation } from '@katanaview/data-engine'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_BOARD_RANK_ROTATION, type cnBoardRankRotationParams } from '@katanaview/market/wire/cn/cycle'
import type { CnBoardType } from '@katanaview/market/wire/cn/boards'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { z } from 'zod'
import { runInBackground } from '../../priority.ts'
import { createProvider, decodeJson, UpstreamError, type ProviderOptions } from '../http.ts'
import { settledAt, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'
import { closeOf, PoolUnavailableError, PreparingError, tradeDate } from './pools.ts'

export const TENCENT_BOARD_KLINE_URL = 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get'
const HEADERS = { Referer: 'https://stockapp.finance.qq.com/' }
/** 实测过的间隔与根数（见文件头）。 */
const GAP_MS = 150
const BARS = 65
/** 表最多问 30 天（wire/cn/cycle.ts 的 days 上限），所以近 30 天要齐。 */
const KEEP = 30
const DEFAULT_DAYS = 12
/** 少于 7 天算不出信号（days 的下限），这时说还在取，不给半张表。 */
const LEAST = 7
/** 一个板块取不到再试几次才算这一遍没取全。请求口自己连败 3 次会熔断 1 分钟，再多试也是立刻失败。 */
const TRIES = 3
/** 没取全过多久再接着取，待定：比熔断的 1 分钟长几倍；取到一半的留着，不从头来。 */
const RETRY_MS = 5 * 60_000
/** 定时看有没有新收盘的一天要存，待定：收盘 10 分钟内存上就行，看一次只读本机文件。 */
const CHECK_MS = 10 * 60_000
const DATASET = 'cn.boardDays'

type Bars = readonly (readonly [date: string, close: number])[]
type DayRow = { code: string; name: string; change: number }
type Params = z.infer<typeof cnBoardRankRotationParams>

/** 一个板块的日线响应 → 从早到晚的日期与收盘；这个板块没有日线是空的。 */
export function parseBoardBars(code: string, payload: unknown): Bars {
  const malformed = () => new UpstreamError('腾讯板块日线的格式不对，接口可能变了', 'format_changed')
  const body = payload as { code?: unknown; msg?: unknown; data?: Record<string, unknown> } | null
  if (!body || typeof body !== 'object') throw malformed()
  if (body.code !== 0)
    throw new UpstreamError(`腾讯板块日线回了错误码 ${JSON.stringify(body.code)}：${JSON.stringify(body.msg ?? '')}`)
  const entry = body.data?.[code] as { day?: unknown; qfqday?: unknown } | undefined
  if (!entry || typeof entry !== 'object') throw malformed()
  const list = entry.day ?? entry.qfqday ?? []
  if (!Array.isArray(list)) throw malformed()
  return list.map((bar: unknown) => {
    const [date, , close] = Array.isArray(bar) ? (bar as unknown[]) : []
    const price = Number(close)
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(price > 0)) throw malformed()
    return [date, price] as const
  })
}

/**
 * 每个板块的日线 → 每天一张涨跌幅表。只收 until（含）以前、近 BARS 根里的交易日。一个板块缺了中间一根，那天和它后一天都没有它；
 * holes 是那天本该有（前后都有日线）却没有的板块数。
 */
export function dayTables(
  boards: readonly { code: string; name: string }[],
  bars: ReadonlyMap<string, Bars>,
  until: string,
): Map<string, { rows: DayRow[]; holes: number }> {
  const closes = boards.map((board) => ({ ...board, closes: new Map(bars.get(board.code) ?? []) }))
  const dates = [...new Set(closes.flatMap((board) => [...board.closes.keys()]))].filter((date) => date <= until).sort()
  const days = new Map<string, { rows: DayRow[]; holes: number }>()
  // 第一天没有前收。
  for (const date of dates.slice(1)) {
    if (!isTradingDay(date, 'cn')) continue
    const before = previousTradingDay(date, 'cn')
    const rows: DayRow[] = []
    let holes = 0
    for (const board of closes) {
      const close = board.closes.get(date)
      const previous = board.closes.get(before)
      if (close !== undefined && previous !== undefined)
        rows.push({ code: board.code, name: board.name, change: close / previous - 1 })
      else if ([...board.closes.keys()].some((day) => day < date) && board.closes.size > 0) holes++
    }
    if (rows.length > 0) days.set(date, { rows, holes })
  }
  return days
}

export const boardDaysSpec = (): DatasetSpec =>
  describeDataset(CN_BOARD_RANK_ROTATION, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: {
      provider: 'tencent',
      official: false,
      note: 'Daily change of Tencent board indices (not the average of constituents), ranked among all Shenwan level-2 industries or all concept boards except non-theme groups (public web data, not an official API); the first use fetches 65 days of history, a few minutes',
    },
  })

type State = {
  /** 正在补往日的。 */
  running: Promise<void> | null
  done: number
  total: number
  /** 取到一半的日线，接着取时不重取；until 换了就作废。 */
  bars: Map<string, Bars>
  until: string
  /** 补全过的最近一天：上游就是没有的日子不反复去取。 */
  filled: string
  failed: { at: number; error: unknown } | null
}

export function createBoardDays({
  url = TENCENT_BOARD_KLINE_URL,
  archive,
  boards,
  now = Date.now,
  log,
  ...common
}: {
  url?: string
  archive: Archive
  /** 此刻的板块排行（tencent-boards.ts）。 */
  boards: (type: CnBoardType) => Promise<DatasetTable>
  now?: () => number
  log?: (message: string, error?: unknown) => void
} & Pick<ProviderOptions, 'fetch' | 'zone' | 'sleep'>) {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 请求口的名字拼进 Error / 失败原因，不进界面的翻译
  const provider = createProvider({ ...common, now, name: '腾讯板块日线', gapMs: GAP_MS, headers: HEADERS })
  const fresh = (): State => ({
    running: null,
    done: 0,
    total: 0,
    bars: new Map(),
    until: '',
    filled: '',
    failed: null,
  })
  const states: Record<CnBoardType, State> = { concept: fresh(), industry: fresh() }
  const keyOf = (type: CnBoardType) => `${DATASET}.${type}`
  const read = async (type: CnBoardType, date: string) => archive.read(date, keyOf(type))

  /** 最近一个定了的交易日（那天 15:05 之后）。 */
  const settledDay = (): string => {
    const today = beijingDate(now())
    return isTradingDay(today, 'cn') && now() >= settledAt(today) ? today : previousTradingDay(today, 'cn')
  }
  const recent = (until: string): string[] => {
    const days = [until]
    while (days.length < KEEP) days.push(previousTradingDay(days.at(-1)!, 'cn'))
    return days
  }

  const store = (type: CnBoardType, date: string, rows: DayRow[], holes: number) =>
    archive.write(date, keyOf(type), {
      dataset: DATASET,
      asOf: closeOf(date),
      availableAt: now(),
      source: {
        provider: 'tencent',
        fallback: false,
        ...(holes > 0 ? { incomplete: `${holes} boards have no bar on ${date}` } : {}),
      },
      rows,
    })

  const rowsOf = (table: DatasetTable): DayRow[] =>
    table.rows.flatMap(({ code, name, changePercent }) =>
      typeof code === 'string' && typeof name === 'string' && typeof changePercent === 'number'
        ? [{ code, name, change: changePercent / 100 }]
        : [],
    )

  /** 刚收盘的一天从排行表存：排行表描述的就是那天收盘之后、一个不缺时才存。 */
  async function topUp(type: CnBoardType, date: string): Promise<void> {
    if (await read(type, date)) return
    const live = await boards(type)
    if (live.source.incomplete || beijingDate(live.asOf) !== date || live.asOf < closeOf(date)) return
    await store(type, date, rowsOf(live), 0)
  }

  async function backfill(type: CnBoardType, state: State, until: string): Promise<void> {
    const list = (await boards(type)).rows.map((row) => ({ code: String(row.code), name: String(row.name) }))
    if (state.until !== until) Object.assign(state, { until, bars: new Map<string, Bars>() })
    state.total = list.length
    for (const { code } of list) {
      for (let attempt = 1; !state.bars.has(code); attempt++) {
        try {
          const param = `${code},day,,,${BARS},qfq`
          state.bars.set(
            code,
            await provider.request(`${url}?${new URLSearchParams({ param }).toString()}`, (body) =>
              parseBoardBars(code, decodeJson(body)),
            ),
          )
        } catch (error) {
          if (attempt >= TRIES) throw error
        }
      }
      state.done = state.bars.size
    }
    const days = dayTables(list, state.bars, until)
    if (days.size === 0) throw new UpstreamError('腾讯的板块都没有日线，接口可能变了', 'format_changed')
    for (const [date, { rows, holes }] of days) if (!(await read(type, date))) await store(type, date, rows, holes)
    state.filled = until
    state.bars = new Map()
  }

  /** 后台补一遍往日的；正在补、补过了、刚失败过就不起新的。 */
  function start(type: CnBoardType, until: string): void {
    const state = states[type]
    if (state.running || state.filled === until) return
    if (state.failed && now() - state.failed.at < RETRY_MS) return
    state.failed = null
    state.done = 0
    state.running = backfill(type, state, until)
      .catch((error: unknown) => {
        state.failed = { at: now(), error }
        log?.(`A 股板块日线没取全（${type}，${state.done}/${state.total}）`, error)
      })
      .finally(() => {
        state.running = null
      })
  }

  async function missing(type: CnBoardType, until: string): Promise<string[]> {
    const days = recent(until)
    const stored = await Promise.all(days.map((date) => read(type, date)))
    return days.filter((_, index) => !stored[index])
  }

  async function query({ days: asked = DEFAULT_DAYS, kind = 'concept', date }: Params): Promise<DatasetTable> {
    let target = tradeDate(date, now())
    const until = settledDay()
    // 从早到晚，最后一天是 target。
    const columns: DayRow[][] = []
    let live: DatasetTable | null = null
    if (target > until) {
      live = await boards(kind)
      if (beijingDate(live.asOf) === target) columns.push(rowsOf(live))
      else if (date !== undefined) throw new PoolUnavailableError('not_ready', `腾讯板块排行还没有 ${date} 的数`)
      else {
        live = null
        target = until
      }
    }
    if (!live && target === until) await topUp(kind, until)
    const notes: string[] = live?.source.incomplete ? [live.source.incomplete] : []
    let day = live ? until : target
    while (columns.length < asked) {
      const stored = await read(kind, day)
      // 中间缺一天就停在那儿：列与日期要一一对上，不能跳过去接更早的。
      if (!stored) break
      if (stored.source.incomplete) notes.push(stored.source.incomplete)
      columns.unshift(stored.rows as DayRow[])
      day = previousTradingDay(day, 'cn')
    }
    if (columns.length < asked) {
      const state = states[kind]
      if ((await missing(kind, until)).includes(day)) start(kind, until)
      if (columns.length < LEAST) {
        if (state.running)
          throw new PreparingError(
            `正在取板块往日的日线（腾讯，每个板块一次请求，取完存在本机），已取 ${state.done}/${state.total || '…'} 个，取完这里就有数`,
            { done: state.done, total: state.total || null },
          )
        if (state.failed) throw state.failed.error
        throw new PoolUnavailableError(
          'source_unsupported',
          `本机存的板块日线到 ${target} 为止只有 ${columns.length} 天，不够算轮动（至少 ${LEAST} 天）；腾讯只给最近 ${BARS} 根，更早的补不回来`,
        )
      }
      notes.unshift(`${columns.length} of ${asked} days`)
    }
    // 名字以最近一天的为准：编号不变、名字改过的板块才接得上。
    const names = new Map(columns.flatMap((rows) => rows.map((row) => [row.code, row.name] as const)))
    const dates: string[] = [target]
    while (dates.length < columns.length) dates.unshift(previousTradingDay(dates[0]!, 'cn'))
    const rows = ashareBoardRotation(
      columns.map((column, index) => ({
        date: dates[index]!,
        members: column.map((row) => names.get(row.code)!),
        changes: column.map((row) => row.change),
      })),
    )
    const asOf = live ? live.asOf : closeOf(target)
    return {
      dataset: CN_BOARD_RANK_ROTATION.id,
      asOf,
      availableAt: live ? live.availableAt : asOf,
      source: {
        provider: 'tencent',
        fallback: false,
        ...(notes.length > 0 ? { incomplete: notes.join('; ') } : {}),
      },
      rows: rows.map((row) => ({ ...row })),
    }
  }

  /** 用过这张表的（存档里有近 30 天的任何一天），收盘后把那天存下，漏了几天就补。没用过的不取：第一次要问每个板块一遍，有人看才值得。 */
  async function check(): Promise<void> {
    for (const type of ['concept', 'industry'] as const) {
      try {
        const until = settledDay()
        const gaps = await missing(type, until)
        if (gaps.length === 0 || gaps.length === KEEP) continue
        await topUp(type, until)
        if ((await missing(type, until)).length > 0) start(type, until)
      } catch (error) {
        log?.(`A 股板块日线（${type}）这次没存上，过会儿再试`, error)
      }
    }
  }

  return {
    query,
    /** 按这个时钟定时存；返回停止函数。 */
    schedule(clock: ServiceClock): () => void {
      const run = () => void runInBackground(check)
      run()
      return clock.every(CHECK_MS, run)
    },
  }
}
