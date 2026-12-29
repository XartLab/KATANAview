// SPDX-License-Identifier: AGPL-3.0-only
// 板块涨幅轮动 cn.boardRankRotation 的真数据（#3124）：腾讯每个板块每天的涨跌幅，排名与信号在 data-engine 的 ashare/rotation.rs（跟模拟源同一份算法）。
// - 口径：板块指数的涨跌幅（腾讯给的），不是成分股平均涨幅。在 cn.boards 的全部板块里排：行业是申万二级 124 个，概念是去掉不是题材的之后
//   的全部（2026-12-26 是 747 个），一个不少地取。
// - 往日的：proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param={编号},day,,,65,qfq，一个板块一次请求，回最近 65 根
//   [日期, 开, 收, 高, 低, …]。2026-12-26 从本机实测：811 个概念间隔 150 毫秒串着取，全部取全、没有被限，共 266 秒（中位 176 毫秒、最慢 531 毫秒），
//   最新一天的涨跌幅跟排行表逐个相同。只在缺往日数据时取一遍，取完按天存档（archive.ts），以后不再问。
// - 每天收盘后：那天的只从排行表（cn.boards，几次请求）取一份存下；服务没开着漏了几天，才再取一遍日线补上。
// - 个别板块取不到就跳过，那几天写明缺几个；存着的缺了的日子，隔 MEND_MS 只问缺的那几个板块，补上就覆盖，每天最多补 MEND_TIMES 次。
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
/** 一个板块问几次还取不到就跳过。请求口自己连败 3 次会停 1 分钟，所以一个板块坏了不该把它用满。 */
const TRIES = 2
/** 连着几个板块取不到就当上游断了：停下，不把后面的全记成缺。 */
const OUTAGE = 2
/** 有缺的日子隔多久、最多补几次（这次运行里），待定：缺的多半是上游一时没给，补三次还没有就是真没有。 */
const MEND_MS = 30 * 60_000
const MEND_TIMES = 3
/** 没取全过多久再接着取，待定：比熔断的 1 分钟长几倍；取到一半的留着，不从头来。 */
const RETRY_MS = 5 * 60_000
/** 定时看有没有新收盘的一天要存，待定：收盘 10 分钟内存上就行，看一次只读本机文件。 */
const CHECK_MS = 10 * 60_000
const DATASET = 'cn.boardDays'

type Bars = readonly (readonly [date: string, close: number])[]
/** priced：排行里有涨跌幅，本该有日线。 */
type Board = { code: string; name: string; priced?: boolean }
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
  const list = entry.day ?? entry.qfqday
  if (!Array.isArray(list)) throw malformed()
  return list.map((bar: unknown) => {
    const [date, , close] = Array.isArray(bar) ? (bar as unknown[]) : []
    const price = Number(close)
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(price > 0)) throw malformed()
    return [date, price] as const
  })
}

/**
 * 一天的涨跌幅表。holes 是那天本该有却没有的板块数：缺了中间一根的（那天和后一天都没有它）、这一遍没取到的（bars 里没有）、
 * 排行里有涨跌幅却一根日线都不给的。日线从那天之后才开始的是新板块，不算。
 */
function dayOf(
  boards: readonly Board[],
  bars: ReadonlyMap<string, ReadonlyMap<string, number>>,
  date: string,
): { rows: DayRow[]; holes: number } {
  const before = previousTradingDay(date, 'cn')
  const rows: DayRow[] = []
  let holes = 0
  for (const { code, name, priced } of boards) {
    const closes = bars.get(code)
    const close = closes?.get(date)
    const previous = closes?.get(before)
    if (close !== undefined && previous !== undefined) rows.push({ code, name, change: close / previous - 1 })
    else if (!closes || (closes.size === 0 ? priced : [...closes.keys()].some((day) => day < date))) holes++
  }
  return { rows, holes }
}

const closesOf = (bars: ReadonlyMap<string, Bars>) => new Map([...bars].map(([code, list]) => [code, new Map(list)]))

/** 每个板块的日线 → 每天一张涨跌幅表。只收 until（含）以前、近 BARS 根里的交易日。 */
export function dayTables(
  boards: readonly Board[],
  bars: ReadonlyMap<string, Bars>,
  until: string,
): Map<string, { rows: DayRow[]; holes: number }> {
  const closes = closesOf(bars)
  const dates = [...new Set([...closes.values()].flatMap((list) => [...list.keys()]))]
    .filter((date) => date <= until)
    .sort()
  // 第一天没有前收。
  const days = dates.slice(1).filter((date) => isTradingDay(date, 'cn'))
  return new Map(
    days.map((date) => [date, dayOf(boards, closes, date)] as const).filter(([, day]) => day.rows.length > 0),
  )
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
  /** 问过、没取到的板块：接着取时放到最后，先取没轮到的。 */
  skipped: Set<string>
  until: string
  /** 补全过的最近一天：上游就是没有的日子不反复去取。 */
  filled: string
  failed: { at: number; error: unknown } | null
  /** 有缺的日子最早什么时候再补、每天补过几次、这一次里问过没取到的（上游断了停下以后，下次排在没问到的后面）。 */
  mend: { from: number; times: Map<string, number>; asked: Set<string> }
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
    skipped: new Set(),
    until: '',
    filled: '',
    failed: null,
    mend: { from: 0, times: new Map(), asked: new Set() },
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

  const store = (type: CnBoardType, date: string, rows: DayRow[], lacks: readonly string[] = []) =>
    archive.write(date, keyOf(type), {
      dataset: DATASET,
      asOf: closeOf(date),
      availableAt: now(),
      source: {
        provider: 'tencent',
        fallback: false,
        ...(lacks.length > 0 ? { incomplete: lacks.join('; ') } : {}),
      },
      rows,
    })
  const holesText = (holes: number, date: string) => (holes > 0 ? [`${holes} boards have no bar on ${date}`] : [])

  const rowsOf = (table: DatasetTable): DayRow[] =>
    table.rows.flatMap(({ code, name, changePercent }) =>
      typeof code === 'string' && typeof name === 'string' && typeof changePercent === 'number'
        ? [{ code, name, change: changePercent / 100 }]
        : [],
    )

  /** 刚收盘的一天从排行表存：排行表描述的就是那天收盘之后、一个不缺时才存；存着的那份有缺也换成它。 */
  async function topUp(type: CnBoardType, date: string): Promise<void> {
    const stored = await read(type, date)
    if (stored && !stored.source.incomplete) return
    const live = await boards(type)
    if (live.source.incomplete || beijingDate(live.asOf) !== date || live.asOf < closeOf(date)) return
    await store(type, date, rowsOf(live))
  }

  /** 现在有哪些板块；排行自己没取全的那句照抄进存下的表里，下次补。 */
  async function listed(type: CnBoardType): Promise<{ list: (Board & { priced: boolean })[]; lacks: string[] }> {
    const { rows, source } = await boards(type)
    return {
      list: rows.map(({ code, name, changePercent }) => ({
        code: String(code),
        name: String(name),
        priced: typeof changePercent === 'number',
      })),
      lacks: source.incomplete ? [source.incomplete] : [],
    }
  }

  /** 问一个板块的日线放进 bars；TRIES 次都取不到就交回最后那次的原因。 */
  async function fetchOne(code: string, bars: Map<string, Bars>): Promise<{ error: unknown } | null> {
    const address = `${url}?${new URLSearchParams({ param: `${code},day,,,${BARS},qfq` }).toString()}`
    for (let attempt = 1; ; attempt++)
      try {
        bars.set(code, await provider.request(address, (body) => parseBoardBars(code, decodeJson(body))))
        return null
      } catch (error) {
        if (attempt >= TRIES) return { error }
      }
  }

  /** 没问过的在前，问过没取到的在后。 */
  const fresherFirst = (codes: readonly string[], asked: ReadonlySet<string>) => [
    ...codes.filter((code) => !asked.has(code)),
    ...codes.filter((code) => asked.has(code)),
  ]

  /** 逐个板块取日线放进 bars，已经有的不问。个别取不到的跳过；没轮到过的里连着 OUTAGE 个取不到，当上游断了，抛出去。 */
  async function fetchBars(list: readonly Board[], bars: Map<string, Bars>, skipped: Set<string>, done: () => void) {
    const again = new Set(skipped)
    let failing = 0
    const wanted = list.map(({ code }) => code).filter((code) => !bars.has(code))
    for (const code of fresherFirst(wanted, again)) {
      const failed = await fetchOne(code, bars)
      if (failed) {
        skipped.add(code)
        if (!again.has(code) && ++failing >= OUTAGE) throw failed.error
        log?.(`A 股板块日线：${code} 没取到，先跳过`, failed.error)
      } else {
        skipped.delete(code)
        failing = 0
      }
      done()
    }
  }

  async function backfill(type: CnBoardType, state: State, until: string): Promise<void> {
    const { list, lacks } = await listed(type)
    if (state.until !== until) Object.assign(state, { until, bars: new Map(), skipped: new Set() })
    state.total = list.length
    await fetchBars(list, state.bars, state.skipped, () => (state.done = state.bars.size))
    const days = dayTables(list, state.bars, until)
    if (days.size === 0) throw new UpstreamError('腾讯的板块都没有日线，接口可能变了', 'format_changed')
    for (const [date, { rows, holes }] of days) {
      const stored = await read(type, date)
      if (!stored || (stored.source.incomplete && rows.length > stored.rows.length))
        await store(type, date, rows, [...lacks, ...holesText(holes, date)])
    }
    Object.assign(state, { filled: until, bars: new Map(), skipped: new Set() })
    state.mend.from = now() + MEND_MS
  }

  /** 存着的有缺、还没补够次数的日子。 */
  async function holed(type: CnBoardType, until: string): Promise<string[]> {
    const { times } = states[type].mend
    const days = recent(until).filter((date) => (times.get(date) ?? 0) < MEND_TIMES)
    const stored = await Promise.all(days.map((date) => read(type, date)))
    return days.filter((_, index) => stored[index]?.source.incomplete)
  }

  /**
   * 只问有缺的日子里没有的那几个板块，补进存着的表。有一个取不到时，再问一个取得到过的：也不通就是上游断了，停下，
   * 取到的照样补上，这次不计入 MEND_TIMES，下次先问还没问到的；通的就只是那个板块坏了，接着问。
   */
  async function mend(type: CnBoardType, state: State, dates: readonly string[]): Promise<void> {
    const { times, asked } = state.mend
    state.mend.from = now() + MEND_MS
    const { list, lacks } = await listed(type)
    const without = async (date: string) => {
      const rows = ((await read(type, date))?.rows ?? []) as DayRow[]
      const kept = new Set(rows.map((row) => row.code))
      return { rows, boards: list.filter(({ code }) => !kept.has(code)) }
    }
    const wanted = new Set((await Promise.all(dates.map(without))).flatMap((day) => day.boards.map(({ code }) => code)))
    const known = list.find(({ code }) => !wanted.has(code))?.code
    const bars = new Map<string, Bars>()
    let down: unknown = null
    for (const code of fresherFirst([...wanted], asked)) {
      const failed = await fetchOne(code, bars)
      if (!failed) continue
      asked.add(code)
      const probe = known ?? bars.keys().next().value
      if (probe === undefined || (await fetchOne(probe, new Map()))) {
        down = failed.error
        break
      }
      log?.(`A 股板块日线：${code} 没取到，先跳过`, failed.error)
    }
    const closes = closesOf(bars)
    for (const date of dates) {
      // 取的这一会儿，那天可能已经从排行表换成全的了。
      const day = await without(date)
      const { rows, holes } = dayOf(day.boards, closes, date)
      await store(type, date, [...day.rows, ...rows], [...lacks, ...holesText(holes, date)])
    }
    if (down !== null) throw down
    asked.clear()
    for (const date of dates) times.set(date, (times.get(date) ?? 0) + 1)
  }

  /** 后台补往日的：缺天的取一遍，有缺的日子只补缺的。正在补、补过了、刚失败过就不起新的。 */
  async function start(type: CnBoardType, until: string): Promise<void> {
    const state = states[type]
    const fill = state.filled !== until && (await missing(type, until)).length > 0
    const dates = fill || now() < state.mend.from ? [] : await holed(type, until)
    if (state.running || (!fill && dates.length === 0)) return
    if (state.failed && now() - state.failed.at < RETRY_MS) return
    state.failed = null
    state.done = 0
    state.running = (fill ? backfill(type, state, until) : mend(type, state, dates))
      .catch((error: unknown) => {
        if (fill) state.failed = { at: now(), error }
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
    if (notes.length > 0) await start(kind, until)
    if (columns.length < asked) {
      const state = states[kind]
      if ((await missing(kind, until)).includes(day)) await start(kind, until)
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
        if ((await missing(type, until)).length === KEEP) continue
        await topUp(type, until)
        await start(type, until)
      } catch (error) {
        log?.(`A 股板块日线（${type}）这次没存上，过会儿再试`, error)
      }
    }
  }

  return {
    port: provider,
    query,
    /** 按这个时钟定时存；返回停止函数。 */
    schedule(clock: ServiceClock): () => void {
      const run = () => void runInBackground(check)
      run()
      return clock.every(CHECK_MS, run)
    },
  }
}
