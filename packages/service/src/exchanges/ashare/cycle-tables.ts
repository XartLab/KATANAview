// SPDX-License-Identifier: AGPL-3.0-only
// 真实数据的情绪周期、主线、日线梯队、板块轮动、题材成分、异动边缘（wire/cn/cycle.ts，#2969）：全市场日线存档（day-bars.ts，通达信盘后包）
// 与板块成分（theme-membership.ts，东方财富）喂给 data-engine 的 AshareTape，计算跟模拟行情同一套 Rust 函数（data-engine 的 src/ashare/cycle.rs）。
// 功能与口径照 tick-stock-panel（MIT，@2fcd397，2026-12-22 读）的 market_phase.py、market_mainline.py、abnormal_moves.py、rps_rotation.py、
// api/screener.py 的 limit_ladder 与 indicators/pipeline.py。真实数据上要定的几处：
// - 涨跌停价：规则表按那天的板块、ST（那天的简称，PIT）给涨跌幅，limitPrices 取整；新股上市头几天不设涨跌幅的不算涨停（noLimitUntil）。
// - 停牌：盘后包里停牌的票开高低是 0、收盘抄昨收（2026-12-21 的包有 6 只）。照 TSP 先去掉停牌日，停牌前后的涨停接着数；cn.sentimentHistory 的
//   推算（limitStates）停牌就断，两边在停牌的票上会差。存档缺一整天则断开，往回看到缺的那天为止。
// - 大盘五档 state：往日没有综合分，一律是空，不做「弱势不判主升」的否决，也不拿近似的顶。
// - 偏离值的基准：盘后包里的上证 A 指、科创 50、深证 A 指、创业板综、北证 50（day-bars.ts 的 BENCHMARKS）；哪只缺，那块板的票就没有偏离值，表里写明。
// - 预热：往回留 20 个交易日（data-engine tape.rs 的 WARMUP）只用来走连板与平滑，存档不够就少出几天、写明原因；一天都出不了是 not_ready。

import {
  ashareMembers,
  ashareTape,
  type AshareMembers,
  type AshareTape,
  type AshareTapeUpdate,
} from '@katanaview/data-engine'
import { isTradingDay, limitPrices, type Board } from '@katanaview/market/rules'
import { CN_CYCLE_DATASETS } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError, type ReasonCode } from '@katanaview/market/wire/protocol'
import { cycleDays, cycleInput, cycleRows } from './cycle-rows.ts'
import { BENCHMARKS } from './day-bars.ts'
import { boardOfRef, cnLimitPercent, endIndex, noLimitUntil } from './day-bars-calc.ts'
import type { Matrix, Series } from './day-matrix.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'
import type { Membership, ThemeMembership } from './theme-membership.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这个文件里的中文是「为什么没有数」的原话（WireError 与 source.incomplete，前端原样显示，同别的连接器），不是界面文案 */

/** 要板块成分才算得出来的表；阶段段没有成分也能出，只是主导主线那几列空着。 */
const NEEDS_MEMBERS: ReadonlySet<string> = new Set([
  'cn.mainline',
  'cn.mainlineLeaders',
  'cn.boardRankRotation',
  'cn.themeMembers',
])
/** 用到成分的表（多一张阶段段）与它们的来源。 */
const usesMembers = (dataset: string) => NEEDS_MEMBERS.has(dataset) || dataset === 'cn.phaseSegments'
const providerOf = (dataset: string) => (usesMembers(dataset) ? 'tdx+eastmoney' : 'tdx')
const MEMBERSHIP_NOTE =
  '; board constituents: Eastmoney datacenter-web snapshot of today, past days are viewed with today’s constituents'

export const cycleSpecs = (): DatasetSpec[] =>
  CN_CYCLE_DATASETS.map((definition) =>
    describeDataset(definition, {
      // 日线一天只多一天，但存档在回补、成分在取的时候要自己接上：每分钟问一次，数没变就给记下的那张。
      refresh: { kind: 'interval', seconds: 60 },
      origin: {
        provider: providerOf(definition.id),
        official: false,
        note: `Computed from the local archive of Tongdaxin end-of-day packages (public web data, not an official API)${
          usesMembers(definition.id) ? MEMBERSHIP_NOTE : ''
        }`,
      },
    }),
  )

const missing = (code: ReasonCode, text: string) => new WireError('source_error', text, { code, text })

const TICK = 0.01
/** 停牌、还没上市、没存的格子。 */
const NAN = Number.NaN

/** 每个板块、带不带 ST，在日历每一天的涨跌幅（%）；没有规则是 NaN。 */
function percentTable(calendar: readonly string[]) {
  const table = new Map<string, Float64Array>()
  return (board: Board, st: boolean): Float64Array => {
    const key = `${board}${st ? '|st' : ''}`
    let days = table.get(key)
    if (!days) {
      days = Float64Array.from(calendar, (date) => cnLimitPercent(board, st, date) ?? NAN)
      table.set(key, days)
    }
    return days
  }
}

/**
 * 矩阵里比 since 新的那几天 → 写进 AshareTape 的一批；日历、名单、简称、基准很小，每次整份给。since 是 0 就是存下的全部日子。
 * 不设涨跌幅的头几天（free）每次整份给：往回补到更早的日子，才知道一只票是新上市的还是早就在的，格子没重写的日子也要跟着改判。
 */
export function tapeUpdate(matrix: Matrix, since: number, noLimitDays: (series: Series) => number): AshareTapeUpdate {
  const days = matrix.written.flatMap((version, at) => (version > since ? [at] : []))
  const stocks = matrix.series.length
  const cells = days.length * stocks
  const columns = {
    open: new Float32Array(cells),
    high: new Float32Array(cells),
    low: new Float32Array(cells),
    close: new Float32Array(cells),
    prevClose: new Float32Array(cells),
    limitUp: new Float32Array(cells).fill(NAN),
    limitDown: new Float32Array(cells).fill(NAN),
    amount: new Float64Array(cells),
  }
  const names: AshareTapeUpdate['names'] = []
  const free = new Uint32Array(stocks)
  const percents = percentTable(matrix.calendar)
  // 同一个涨跌幅、同一个昨收的涨跌停价是一样的：头一次几百万格里不同的只有几万种，记下来不重复取整。
  const priced = new Map<number, { up: number; down: number }>()
  const limitsFor = (percent: number, prev: number) => {
    const key = Math.round(prev / TICK) * 1000 + percent
    let limits = priced.get(key)
    if (!limits) {
      limits = limitPrices({ priceLimitPercent: percent }, prev, TICK) ?? { up: NAN, down: NAN }
      priced.set(key, limits)
    }
    return limits
  }
  for (const [stock, series] of matrix.series.entries()) {
    for (const { at, name } of series.names) names.push({ stock, from: at, name })
    const board = boardOfRef(series.ref) as Board | null
    if (board) free[stock] = noLimitUntil(matrix, series, noLimitDays)
    let next = 0
    let percent: Float64Array | null = null
    for (const [row, at] of days.entries()) {
      const cell = row * stocks + stock
      columns.open[cell] = series.open[at]!
      columns.high[cell] = series.high[at]!
      columns.low[cell] = series.low[at]!
      columns.close[cell] = series.close[at]!
      columns.prevClose[cell] = series.prev[at]!
      columns.amount[cell] = series.amount[at]!
      if (!board) continue
      for (; next < series.names.length && series.names[next]!.at <= at; next++)
        percent = percents(board, /^\*?ST/.test(series.names[next]!.name))
      const prev = series.prev[at]!
      if (!percent || Number.isNaN(percent[at]!) || !(prev > 0)) continue
      const limits = limitsFor(percent[at]!, prev)
      columns.limitUp[cell] = limits.up
      columns.limitDown[cell] = limits.down
    }
  }
  return {
    dates: matrix.calendar,
    stored: matrix.stored,
    symbols: matrix.series.map((series) => series.ref),
    free,
    names,
    bench: Object.entries(BENCHMARKS).map(([key, ref]) => {
      const index = matrix.indices.get(ref)
      const blank = () => new Float64Array(matrix.calendar.length).fill(NAN)
      return { key, close: index?.close ?? blank(), prevClose: index?.prev ?? blank() }
    }),
    days: Uint32Array.from(days),
    ...columns,
  }
}

const BENCH_NAMES: Record<keyof typeof BENCHMARKS, string> = {
  SH: '上证 A 指（沪主板）',
  STAR: '科创 50（科创板）',
  SZ: '深证 A 指（深主板）',
  GEM: '创业板综（创业板）',
  BJ: '北证 50（北交所）',
}
/** 偏离值最长看 30 个交易日。 */
const LONGEST_WINDOW = 30

/** 基准指数在这 30 天里缺数的那几块板；都有是 null。 */
function benchGap(matrix: Matrix, end: number): string | null {
  const from = Math.max(0, end - LONGEST_WINDOW + 1)
  const lost = Object.entries(BENCHMARKS)
    .filter(([, ref]) => {
      const close = matrix.indices.get(ref)?.close
      for (let at = from; at <= end; at++) if (matrix.stored[at] && !(close && close[at]! > 0)) return true
      return false
    })
    .map(([key]) => BENCH_NAMES[key as keyof typeof BENCHMARKS])
  return lost.length === 0 ? null : `缺基准指数的日线：${lost.join('、')}，这些票的部分偏离值算不了，后台在补`
}

const monthDay = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`

export type CycleTablesOptions = {
  /** 日线存档的矩阵，一直是同一个；一天都没存时抛 not_ready。 */
  matrix: () => Promise<Matrix>
  noLimitDays: (matrix: Matrix) => (series: Series) => number
  membership: Pick<ThemeMembership, 'load' | 'failure'>
  now?: () => number
}

export function createCycleTables(options: CycleTablesOptions) {
  const now = options.now ?? Date.now
  /** Rust 那一份日线，跟着矩阵走：版本落后了只补新写的那几天。 */
  let tape: { engine: AshareTape; version: number } | null = null
  const memberSets = new WeakMap<Membership, AshareMembers>()
  /** 同一版存档、同一份成分、同一组参数的表是定的：看板几格一起刷新、一分钟一轮都不重算。存档改了或成分换了整个丢掉。 */
  let cache: { version: number; membership: Membership | null; tables: Map<string, Promise<DatasetRow[]>> } | null =
    null

  function engineOf(matrix: Matrix): AshareTape {
    tape ??= { engine: ashareTape(), version: 0 }
    if (tape.version !== matrix.version) {
      tape.engine.update(tapeUpdate(matrix, tape.version, options.noLimitDays(matrix)))
      tape.version = matrix.version
    }
    return tape.engine
  }
  function membersOf(membership: Membership): AshareMembers {
    let made = memberSets.get(membership)
    if (!made) {
      const columns = (pairs: Membership['concept']) => ({
        symbols: pairs.map(([symbol]) => symbol),
        names: pairs.map(([, name]) => name),
      })
      made = ashareMembers(columns(membership.concept), columns(membership.industry))
      memberSets.set(membership, made)
    }
    return made
  }

  /** 要看的那天在日历里的下标；没有就写为什么。 */
  function dayOf(matrix: Matrix, date: string | undefined): number {
    const end = endIndex(matrix, date)
    if (end !== null) return end
    if (!isTradingDay(date!, 'cn')) throw missing('non_trading_day', `${date} 不是交易日`)
    if (date! >= beijingDate(now())) throw missing('not_ready', `${date} 的日线收盘后 17:30 起才有`)
    if (matrix.calendar.includes(date!)) throw missing('not_ready', `${date} 的日线还没取到，后台在补`)
    throw missing('source_unsupported', `${date} 太早了，日线只存最近 ${matrix.calendar.length} 个交易日`)
  }

  function membershipGap(): string {
    const failure = options.membership.failure()
    return failure === null ? '板块成分还在取（23 页，约两分钟）' : `板块成分没取全，后台会再取（${failure}）`
  }

  return {
    async query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
      try {
        return await query(dataset, params)
      } catch (error) {
        // 计算在原生模块里：这个平台没编、或算的时候出错，照实给原文，不换成空表。
        if (error instanceof WireError) throw error
        throw missing('not_configured', error instanceof Error ? error.message : String(error))
      }
    },
  }

  async function query(dataset: string, params: Record<string, unknown>): Promise<DatasetTable> {
    const { definition, input } = cycleInput(dataset, params)
    const membership = await options.membership.load()
    // 矩阵最后拿：从这里到把活交给线程池（rowsOf）没有 await，日子、Rust 那份、缓存的版本是同一刻的。
    const matrix = await options.matrix()
    const end = dayOf(matrix, input.date)
    const engine = engineOf(matrix)
    if (NEEDS_MEMBERS.has(dataset) && !membership) throw missing('not_ready', membershipGap())

    const days = cycleDays(dataset, input)
    const usable = engine.usableDays(end)
    if (usable === 0)
      throw missing('not_ready', `到 ${matrix.calendar[end]} 连着的日线不够 21 天（要先走 20 天的连板），后台在回补`)

    const date = matrix.calendar[end]!
    const notes: string[] = []
    if (usable < days) notes.push(`日线存档只够出 ${usable} 个交易日，后台还在回补`)
    if (dataset === 'cn.abnormalEdge') notes.push(benchGap(matrix, end) ?? '')
    if (dataset === 'cn.phaseSegments' && !membership) notes.push(`${membershipGap()}，主导主线先空着`)
    if (membership && usesMembers(dataset)) {
      const taken = beijingDate(membership.fetchedAt)
      if (days > 1 || date < taken) notes.push(`成分是 ${monthDay(taken)}的快照，往日归属可能漂移`)
    }
    const incomplete = notes.filter(Boolean).join('；')
    const rows = await remembered(matrix.version, membership, JSON.stringify([dataset, { ...input, date }]), () =>
      rowsOf(engine, end, usable),
    )
    return {
      dataset,
      asOf: closeOf(date),
      availableAt: now(),
      source: {
        provider: providerOf(dataset),
        fallback: false,
        ...(incomplete ? { incomplete } : {}),
      },
      rows,
    }

    function rowsOf(engine: AshareTape, end: number, usable: number): Promise<DatasetRow[]> {
      const members = membership ? membersOf(membership) : null
      return cycleRows(definition, input, {
        marketPhase: (days) => engine.marketPhase(end, days),
        phaseSegments: (days, filter) => engine.phaseSegments(end, days, members, filter),
        limitLadder: (direction) => engine.limitLadder(end, direction),
        abnormalEdge: () => engine.abnormalEdge(end),
        mainline: (kind, filter) => engine.mainline(end, members!, kind, filter),
        mainlineLeaders: (days, kind, filter) => engine.mainlineLeaders(end, days, members!, kind, filter),
        boardRotation: (days, kind) => engine.boardRotation(end, Math.min(days, usable), members!, kind),
        boardMembers: async (board) => {
          const rows = await engine.boardMembers(end, members!, board)
          if (!rows) throw missing('source_unsupported', `东方财富的概念与行业里没有「${board}」`)
          return rows
        },
      })
    }
  }

  function remembered(
    version: number,
    membership: Membership | null,
    key: string,
    make: () => Promise<DatasetRow[]>,
  ): Promise<DatasetRow[]> {
    if (cache?.version !== version || cache.membership !== membership)
      cache = { version, membership, tables: new Map() }
    const tables = cache.tables
    let rows = tables.get(key)
    if (!rows) {
      rows = make()
      tables.set(key, rows)
      rows.catch(() => tables.delete(key))
      if (tables.size > CACHE_SIZE) tables.delete(tables.keys().next().value!)
    }
    return rows
  }
}

/** 记几张：六个工具各两三种参数，加上翻几天，同模拟行情（dev/sim-ashare-cycle.ts）的 64。 */
const CACHE_SIZE = 64
