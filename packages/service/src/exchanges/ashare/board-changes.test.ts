// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动（#2423）：个股异动按板块成分按分钟聚合——哪一分钟、哪个板块、几只、偏多还是偏空、龙头是谁；取不到成分的板块写进来源里。不连外网。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { CN_CHANGE_TYPES } from '@katanaview/market/wire/cn/changes'
import { isBackground, runInBackground } from '../../priority.ts'
import {
  aggregateBoardChanges,
  BOARD_TOP,
  createBoardChanges,
  MIN_STOCKS,
  pendingGap,
  upTypesOf,
} from './board-changes.ts'
import { createBoardMembers } from './board-members.ts'
import type { BoardSnapshot } from '@katanaview/market/cn-board-intraday'
import { createBoardIntradayStore, withBoardIntraday } from './board-intraday.ts'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import { createProvider } from '../http.ts'
import { createSinaFlow } from './sina-flow.ts'
import { boardRanksOf, RANK_MINUTES, topBoards } from './board-ranks.ts'
import { createSeriesStore, type SeriesStore } from './day-series.ts'
import { beijingDate } from './periods.ts'
import { closeOf, tradeDate } from './pools.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 北京时间 hh:mm:ss（2026-10-26）→ 毫秒。 */
const at = (clock: string) => utc(`2026-10-26T${clock}`) - 8 * 3_600_000

const change = (clock: string, symbol: string, type: string, changePercent: number): DatasetRow => ({
  time: at(clock),
  symbol,
  name: `名${symbol}`,
  type,
  changePercent,
})
const board = (code: string, symbols: string[]) => ({ code, name: `板块${code}`, symbols: new Set(symbols) })

describe('按分钟聚合', () => {
  const rows = [
    change('09:35:05', 'a', 'rocket_launch', 4),
    change('09:35:20', 'b', 'quick_rebound', 6),
    change('09:35:50', 'c', 'large_buy', 2),
    change('09:35:55', 'd', 'high_dive', -3),
    // 同一只票同一分钟两条只算一只。
    change('09:35:58', 'a', 'large_buy', 5),
    change('09:36:10', 'a', 'rocket_launch', 7),
  ]

  it('同一分钟至少 3 只成分股异动才算一次板块异动；一只票在两个板块里就算两边', () => {
    const out = aggregateBoardChanges(rows, [board('x', ['a', 'b', 'c']), board('y', ['a', 'd'])])
    expect(MIN_STOCKS).toBe(3)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ boardCode: 'x', board: '板块x', clock: '09:35', stocks: 3, direction: 'up' })
    expect(out[0]!.time).toBe(at('09:35:00'))
  })

  it('平均涨跌幅取这一分钟异动那几条的平均；龙头是涨跌幅绝对值最大的一只；主类型是出现最多的', () => {
    const [event] = aggregateBoardChanges(rows, [board('x', ['a', 'b', 'c'])])
    // 4、6、2、5 四条的平均 = 4.25。
    expect(event).toMatchObject({ changePercent: 4.25, leaderSymbol: 'b', leaderName: '名b' })
    // rocket_launch、quick_rebound、large_buy 各 1、large_buy 2 条：large_buy。
    expect(event!.type).toBe('large_buy')
  })

  it('偏空类多就是 down，多空条数相等是 mixed（方向按 CN_CHANGE_TYPES 的 side 字段）', () => {
    const downs = [
      change('10:00:00', 'a', 'high_dive', -3),
      change('10:00:10', 'b', 'accelerate_down', -4),
      change('10:00:20', 'c', 'large_sell', -2),
    ]
    expect(aggregateBoardChanges(downs, [board('x', ['a', 'b', 'c'])])[0]!.direction).toBe('down')
    const mixed = [
      change('10:00:00', 'a', 'high_dive', -3),
      change('10:00:10', 'b', 'rocket_launch', 4),
      change('10:00:20', 'c', 'large_sell', -2),
      change('10:00:30', 'd', 'large_buy', 2),
    ]
    expect(aggregateBoardChanges(mixed, [board('x', ['a', 'b', 'c', 'd'])])[0]!.direction).toBe('mixed')
  })

  it('CN_CHANGE_TYPES 每类都有明确的 side，偏多偏空各 11 类，涨停封板偏多、跌停封板偏空', () => {
    const side = new Map(CN_CHANGE_TYPES.map((type) => [type.id, type.side]))
    expect(CN_CHANGE_TYPES.filter((type) => type.side === 'up')).toHaveLength(11)
    expect(CN_CHANGE_TYPES.filter((type) => type.side === 'down')).toHaveLength(11)
    expect(side.get('limit_up_seal')).toBe('up')
    expect(side.get('limit_down_seal')).toBe('down')
  })

  it('方向按 side 字段，不按在列表里的位置：在中间插入新类型，已有类型的方向不变，新类型按自己的 side 算', () => {
    const inserted = [
      ...CN_CHANGE_TYPES.slice(0, 5),
      { id: 'new_down', group: 'price', side: 'down' },
      { id: 'new_up', group: 'price', side: 'up' },
      ...CN_CHANGE_TYPES.slice(5),
    ] as const
    const before = upTypesOf(CN_CHANGE_TYPES)
    const after = upTypesOf(inserted)
    for (const type of CN_CHANGE_TYPES) expect(after.has(type.id), type.id).toBe(before.has(type.id))
    expect(after.has('new_up')).toBe(true)
    expect(after.has('new_down')).toBe(false)
    // 聚合时用的就是这份：把 new_down 当偏多会让下面三条的方向算成 up。
    const three = [
      change('10:00:00', 'a', 'new_down', -3),
      change('10:00:10', 'b', 'new_down', -4),
      change('10:00:20', 'c', 'new_down', -2),
    ]
    expect(aggregateBoardChanges(three, [board('x', ['a', 'b', 'c'])], MIN_STOCKS, after)[0]!.direction).toBe('down')
    // 位置没有意义：旧写法 slice(0, 11) 在中间插了两类之后，第 11 个位置上是原来偏空的类型。
    expect(inserted.slice(0, 11).some((type) => type.side === 'down')).toBe(true)
  })

  it('最新的在前；同一分钟里涨跌幅绝对值大的板块在前', () => {
    const two = [
      change('09:31:00', 'a', 'rocket_launch', 2),
      change('09:31:01', 'b', 'rocket_launch', 2),
      change('09:31:02', 'c', 'rocket_launch', 2),
      change('09:40:00', 'a', 'rocket_launch', 9),
      change('09:40:01', 'b', 'rocket_launch', 9),
      change('09:40:02', 'c', 'rocket_launch', 9),
      change('09:40:03', 'd', 'rocket_launch', 1),
      change('09:40:04', 'e', 'rocket_launch', 1),
      change('09:40:05', 'f', 'rocket_launch', 1),
    ]
    const out = aggregateBoardChanges(two, [board('weak', ['d', 'e', 'f']), board('strong', ['a', 'b', 'c'])])
    expect(out.map((row) => `${row.clock} ${row.boardCode}`)).toEqual(['09:40 strong', '09:40 weak', '09:31 strong'])
  })
})

describe('取一次', () => {
  const table = (rows: DatasetRow[]): DatasetTable => ({
    dataset: 'cn.changes',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'eastmoney', fallback: false },
    rows,
  })
  const members = (symbols: string[]): DatasetTable => ({
    dataset: 'cn.boardMembers',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'sina', fallback: false },
    rows: symbols.map((symbol) => ({ symbol })),
  })

  it('涨幅前 BOARD_TOP 个加跌幅前 BOARD_TOP 个板块的成分，中间的不取；领跌板块的异动也出得来；没取到成分的不参与，数量与名字写进来源', async () => {
    const asked: string[] = []
    const total = BOARD_TOP * 2 + 3
    const boards = Array.from({ length: total }, (_, index) => ({
      code: `b${index}`,
      name: `板块${index}`,
      changePercent: 20 - index,
    }))
    const last = `b${total - 1}`
    const source = createBoardChanges({
      now: () => at('15:10:00'),
      changes: async () =>
        table([
          change('09:35:00', 'a', 'rocket_launch', 4),
          change('09:35:01', 'b', 'rocket_launch', 4),
          change('09:35:02', 'c', 'rocket_launch', 4),
          change('10:05:00', 'x', 'accelerate_down', -4),
          change('10:05:01', 'y', 'accelerate_down', -4),
          change('10:05:02', 'z', 'accelerate_down', -4),
        ]),
      boards: async () => [...boards].reverse(),
      members: async (code) => {
        asked.push(code)
        if (code === 'b1') throw new Error('新浪限频')
        if (code === 'b0') return members(['a', 'b', 'c'])
        if (code === last) return members(['x', 'y', 'z'])
        return members(['none'])
      },
    })
    const result = await source.query()
    expect(asked).toHaveLength(BOARD_TOP * 2)
    expect(asked).toContain(`b${BOARD_TOP - 1}`)
    expect(asked).not.toContain(`b${BOARD_TOP}`)
    expect(asked).toContain(`b${total - BOARD_TOP}`)
    expect(asked).not.toContain(`b${total - BOARD_TOP - 1}`)
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({ boardCode: last, stocks: 3, direction: 'down' })
    expect(result.rows[1]).toMatchObject({ boardCode: 'b0', stocks: 3, direction: 'up' })
    expect(result.source.incomplete).toContain('1 个板块没取到成分，不参与聚合：板块1')
    expect(result.asOf).toBe(at('15:00:00'))
  })
})

describe('板块涨跌榜从板块盘中快照现排与完整回看（#2430 审查）', () => {
  const changesTable = (rows: DatasetRow[]): DatasetTable => ({
    dataset: 'cn.changes',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'eastmoney', fallback: false },
    rows,
  })
  const membersTable = (symbols: string[]): DatasetTable => ({
    dataset: 'cn.boardMembers',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'sina', fallback: false },
    rows: symbols.map((symbol) => ({ symbol })),
  })
  /** 30 个板块 b0…b29，涨幅从高到低排；rank 里谁在榜首由调用方移动。 */
  const boardList = (leader: string) => {
    const names = Array.from({ length: 30 }, (_, index) => `b${index}`)
    const ordered = [leader, ...names.filter((name) => name !== leader)]
    return ordered.map((code, index) => ({ code, name: `板块${code}`, changePercent: 15 - index * 0.5 }))
  }
  /** 那一分钟的一份概念板块快照（板块盘中快照 board-intraday.ts 存的形状）。 */
  const snapshot = (clock: string, leader: string): BoardSnapshot => ({
    time: at(clock),
    capturedAt: at(clock) + 5000,
    rows: boardList(leader).map((row) => ({ ...row, netInflow: null, turnover: null })),
  })
  /** 只有一个板块的快照：它只在这一分钟出现。 */
  const lone = (clock: string, code: string): BoardSnapshot => ({
    time: at(clock),
    capturedAt: at(clock),
    rows: [{ code, name: code, changePercent: 1, netInflow: null, turnover: null }],
  })
  const earlyChanges = () =>
    changesTable([
      change('09:35:05', 'p', 'rocket_launch', 4),
      change('09:35:20', 'q', 'rocket_launch', 5),
      change('09:35:40', 'r', 'quick_rebound', 6),
    ])

  it('早盘进过榜、收盘掉到中段的板块，早盘三只成分股同分钟异动的事件收盘后仍在；只按收盘的榜选板块时它不在', async () => {
    // 板块盘中快照（main 的 board-intraday.ts，同一份存取）里存了 09:35（b17 在榜首）与 09:36（b17 回落到中段第 14 位）两分钟。
    const store = createBoardIntradayStore({})
    await store.append('2026-10-26', 'concept', snapshot('09:35', 'b17'))
    await store.append('2026-10-26', 'concept', snapshot('09:36', 'b3'))
    const asked: string[] = []
    const now = () => at('15:10:00')
    const source = createBoardChanges({
      now,
      ranks: boardRanksOf((date, type) => store.load(date, type)),
      changes: async () => earlyChanges(),
      boards: async () => boardList('b3'),
      members: async (code) => {
        asked.push(code)
        return code === 'b17' ? membersTable(['p', 'q', 'r']) : membersTable(['none'])
      },
    })
    const result = await source.query()
    expect(asked).toContain('b17')
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ boardCode: 'b17', clock: '09:35', stocks: 3, direction: 'up' })
    // 只按收盘那一刻的榜选板块：b17 不在名单里，事件丢了。
    const closingOnly = createBoardChanges({
      now,
      changes: async () => earlyChanges(),
      boards: async () => boardList('b3'),
      members: async (code) => (code === 'b17' ? membersTable(['p', 'q', 'r']) : membersTable(['none'])),
    })
    const closed = await closingOnly.query()
    expect(closed.rows).toEqual([])
    // 没有分钟榜存取时范围只剩此刻的榜：来源里写明，不悄悄缩小（#2430 审查）。
    expect(closed.source.incomplete).toContain('没有板块分钟榜')
    // 记到的分钟少于一整天：来源里写记了几分钟，不悄悄少。
    expect(result.source.incomplete).toBe(
      `涨跌榜只记到 2 分钟（共 ${RANK_MINUTES} 分钟；服务没开着或那一分钟没存上板块盘中快照），没记到的分钟里才进榜的板块没参与聚合`,
    )
  })

  it('只数交易时段里的快照分钟（15:01 那一轮存的是 15:00 的表，午休、盘前的不算），读的是概念板块', async () => {
    const asked: string[] = []
    const ranks = boardRanksOf(async (date, type) => {
      asked.push(`${date}:${type}`)
      return [
        lone('09:29', 'x1'),
        snapshot('10:00', 'b1'),
        lone('12:00', 'x2'),
        snapshot('15:00', 'b2'),
        lone('15:01', 'x3'),
      ]
    })
    const back = await ranks.boardsOf('2026-10-26')
    expect(asked).toEqual(['2026-10-26:concept'])
    expect(back.minutes).toBe(2)
    expect(back.boards.has('b1')).toBe(true)
    expect(back.boards.has('b2')).toBe(true)
    for (const outside of ['x1', 'x2', 'x3']) expect(back.boards.has(outside), outside).toBe(false)
  })

  it('榜单不足两倍 BOARD_TOP 时两头重叠：按代码去重，算涨幅榜；没有涨跌幅的不排名', () => {
    const few = Array.from({ length: 15 }, (_, index) => ({
      code: `b${index}`,
      name: `n${index}`,
      changePercent: 10 - index,
    }))
    const entries = topBoards([...few, { code: 'nochange', name: 'x', changePercent: null }])
    expect(entries).toHaveLength(15)
    expect(new Set(entries.map((entry) => entry.board.code)).size).toBe(15)
    expect(entries.filter((entry) => entry.side === 'up')).toHaveLength(BOARD_TOP)
    expect(entries.filter((entry) => entry.side === 'down')).toHaveLength(5)
    expect(entries.find((entry) => entry.board.code === 'b14')).toMatchObject({ side: 'down', rank: 1 })
  })
})

describe('异动取不到时不起整批成分请求（#3484 审查）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(at('10:00:20'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 东方财富异动 after 毫秒后回 rc=1；一个板块的成分要 6 秒。 */
  function down(after: number) {
    const asked: string[] = []
    const state = { broken: true }
    const source = createBoardChanges({
      now: () => Date.now(),
      changes: async () => {
        if (after) await new Promise((resolve) => setTimeout(resolve, after))
        if (state.broken) throw new Error('东方财富盘口异动 rc=1')
        return { dataset: 'cn.changes', asOf: Date.now(), availableAt: Date.now(), source: EAST, rows: [] }
      },
      boards: async () => ['b0', 'b1', 'b2'].map((code) => ({ code, name: code, changePercent: 1 })),
      members: async (code) => {
        asked.push(code)
        await new Promise((resolve) => setTimeout(resolve, 6000))
        const table = { dataset: 'cn.boardMembers', asOf: Date.now(), availableAt: Date.now(), rows: [] }
        return { ...table, source: { provider: 'sina', fallback: false } }
      },
    })
    const ask = async (ms: number, run = () => source.query()) => {
      let error: unknown = null
      void run().catch((caught: unknown) => (error = caught))
      await vi.advanceTimersByTimeAsync(ms)
      return error as Error | null
    }
    return { source, asked, ask, state }
  }
  const EAST = { provider: 'eastmoney', fallback: false } as const

  it('马上就失败：直接报这个错，一个成分也不问；下次异动还取不到照样不问', async () => {
    const { asked, ask, state, source } = down(0)
    expect((await ask(10))?.message).toContain('rc=1')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked).toEqual([])
    expect((await ask(10))?.message).toContain('rc=1')
    expect((await ask(10, () => runInBackground(() => source.query())))?.message).toContain('rc=1')
    expect(asked).toEqual([])
    state.broken = false
    await ask(60_000)
    expect(asked).toEqual(['b0', 'b1', 'b2'])
  })

  it('过一会儿才失败：第一秒内知道了就直接报错，排着队的板块不再问', async () => {
    const { asked, ask } = down(300)
    expect((await ask(400))?.message).toContain('rc=1')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked).toEqual(['b0'])
  })

  /** 异动第一次马上失败，以后 5 秒回来；板块清单每次 cost 毫秒；成分立即回。 */
  function recovering(cost: number) {
    const asked: string[] = []
    let calls = 0
    const source = createBoardChanges({
      now: () => Date.now(),
      changes: async () => {
        if (calls++ === 0) throw new Error('东方财富盘口异动 rc=1')
        await new Promise((resolve) => setTimeout(resolve, 5000))
        const rows = ['a', 'b', 'c'].map((code) => change('09:35:00', code, 'rocket_launch', 4))
        return { dataset: 'cn.changes', asOf: Date.now(), availableAt: Date.now(), source: EAST, rows }
      },
      boards: async () => {
        await new Promise((resolve) => setTimeout(resolve, cost))
        return [{ code: 'b0', name: 'b0', changePercent: 1 }]
      },
      members: async (code) => {
        asked.push(code)
        const rows = ['a', 'b', 'c'].map((symbol) => ({ symbol }))
        const table = { dataset: 'cn.boardMembers', asOf: Date.now(), availableAt: Date.now(), rows }
        return { ...table, source: { provider: 'sina', fallback: false } }
      },
    })
    return { source, asked }
  }

  it('异动马上失败、清单要 11 秒：当场报错，不等清单，一个成分也不问', async () => {
    const { source, asked } = recovering(11_000)
    const first = await answer(() => source.query(), 10)
    expect((first.error as Error | undefined)?.message).toContain('rc=1')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked).toEqual([])
  })

  it('上次异动失败后恢复：异动 5 秒、清单 7 秒并着取，7 秒就回，不串起来变 12 秒', async () => {
    const { source } = recovering(7000)
    await answer(() => source.query(), 10)
    await vi.advanceTimersByTimeAsync(40_000)
    const next = await answer(() => source.query(), 7000)
    expect(next.table?.rows).toMatchObject([{ boardCode: 'b0', stocks: 3 }])
  })
})

describe('成分请求全部失败（#2430 审查）', () => {
  const changesTable = (): DatasetTable => ({
    dataset: 'cn.changes',
    asOf: at('15:00:00'),
    availableAt: at('15:00:00'),
    source: { provider: 'eastmoney', fallback: false },
    rows: [change('09:35:00', 'a', 'rocket_launch', 4)],
  })
  const options = (members: (code: string) => Promise<DatasetTable>) => ({
    now: () => at('15:10:00'),
    changes: async () => changesTable(),
    boards: async () => [
      { code: 'b0', name: '板块0', changePercent: 3 },
      { code: 'b1', name: '板块1', changePercent: -3 },
    ],
    members,
  })

  it('板块清单非空、每个成分请求都失败：报错，不回成功的空表；失败的不进缓存，下一次照常重取', async () => {
    let calls = 0
    let broken = true
    const source = createBoardChanges(
      options(async (code) => {
        calls++
        if (broken) throw new Error(`新浪限频 ${code}`)
        return {
          dataset: 'cn.boardMembers',
          asOf: at('15:00:00'),
          availableAt: at('15:00:00'),
          source: { provider: 'sina', fallback: false },
          rows: [],
        }
      }),
    )
    await expect(source.query()).rejects.toThrow(/2 个板块的成分全都没取到.*新浪限频/)
    expect(calls).toBe(2)
    broken = false
    await expect(source.query()).resolves.toMatchObject({ rows: [] })
    expect(calls).toBe(4)
  })

  it('部分成功照旧降级：取到的参与聚合，没取到的写进来源', async () => {
    const source = createBoardChanges(
      options(async (code) => {
        if (code === 'b1') throw new Error('新浪限频')
        return {
          dataset: 'cn.boardMembers',
          asOf: at('15:00:00'),
          availableAt: at('15:00:00'),
          source: { provider: 'sina', fallback: false },
          rows: [{ symbol: 'a' }],
        }
      }),
    )
    const result = await source.query()
    expect(result.source.incomplete).toContain('1 个板块没取到成分，不参与聚合：板块1')
  })
})

describe('成分取得慢（新浪一页隔 5 秒）：先给已取到的，后台接着取', () => {
  /** 一个板块的成分要这么久（毫秒）。 */
  const SLOW = 6000
  const members = (symbols: string[]): DatasetTable => {
    // 同 board-members.ts：此刻，收盘后是那天 15:00。
    const asOf = Math.min(Date.now(), closeOf(tradeDate(undefined, Date.now())))
    return {
      dataset: 'cn.boardMembers',
      asOf,
      availableAt: asOf,
      source: { provider: 'sina', fallback: false },
      rows: symbols.map((symbol) => ({ symbol })),
    }
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(at('15:10:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 4 个板块，只有第一个 b0 里有异动的三只票；记下每次问成分的板块、是否按后台请求、同时在问几个。 */
  function slow(store?: SeriesStore, changesAfter = 0) {
    const seen = {
      asked: [] as string[],
      background: [] as boolean[],
      changesLate: [] as boolean[],
      running: 0,
      most: 0,
    }
    const source = createBoardChanges({
      now: () => Date.now(),
      ...(store ? { rosters: store } : {}),
      changes: async () => ({
        ...(await new Promise<object>((resolve) => setTimeout(resolve, changesAfter, {}))),
        ...(seen.changesLate.push(isBackground()), {}),
        dataset: 'cn.changes',
        asOf: at('15:00:00'),
        availableAt: at('15:00:00'),
        source: { provider: 'eastmoney', fallback: false },
        rows: [
          change('09:35:00', 'a', 'rocket_launch', 4),
          change('09:35:01', 'b', 'rocket_launch', 4),
          change('09:35:02', 'c', 'rocket_launch', 4),
        ],
      }),
      boards: async () =>
        [3, 2, 1, -1].map((pct, index) => ({ code: `b${index}`, name: `板块${index}`, changePercent: pct })),
      members: async (code) => {
        seen.asked.push(code)
        seen.background.push(isBackground())
        seen.most = Math.max(seen.most, ++seen.running)
        await new Promise((resolve) => setTimeout(resolve, SLOW))
        seen.running--
        return members(code === 'b0' ? ['a', 'b', 'c'] : ['none'])
      },
    })
    return { source, seen }
  }
  /** 不等结果地问一次：拨钟 ms 毫秒以后看它回没回、回了什么。 */
  async function ask(query: () => Promise<DatasetTable>, ms: number) {
    let settled: { table?: DatasetTable; error?: unknown } | null = null
    void query().then(
      (table) => (settled = { table }),
      (error: unknown) => (settled = { error }),
    )
    await vi.advanceTimersByTimeAsync(ms)
    return settled as { table?: DatasetTable; error?: unknown } | null
  }

  it('一个也没取到：1 秒内回「首次准备中 0/4」，不让界面等满 10 秒，也不回一张空表', async () => {
    const { source } = slow()
    const first = await ask(() => source.query(), 1000)
    expect(first?.table).toBeUndefined()
    expect((first!.error as { reason?: unknown }).reason).toMatchObject({
      code: 'preparing',
      progress: { done: 0, total: 4 },
    })
  })

  it('一份名单也没有时不等异动翻完页：异动要 6 秒，照样 1 秒内回「首次准备中」', async () => {
    const { source } = slow(undefined, 6000)
    const first = await ask(() => source.query(), 1000)
    expect((first?.error as { reason?: unknown } | undefined)?.reason).toMatchObject({ code: 'preparing' })
  })

  // 异动那份缓存和「个股异动」表共用：翻到一半降级，别处的前台查询就得跟着它等（#3484 二审）。
  it('看表返回以后还在翻的异动页仍算前台', async () => {
    const { source, seen } = slow(undefined, 6000)
    await ask(() => source.query(), 1000)
    await vi.advanceTimersByTimeAsync(SLOW)
    expect(seen.changesLate).toEqual([false])
  })

  it('取到一部分：先给这部分并写明还差几个；一次只问一个板块、按后台排；取齐后不再重取，换了交易日才重取', async () => {
    const { source, seen } = slow()
    await ask(() => source.query(), 1000)
    await vi.advanceTimersByTimeAsync(SLOW)
    const partial = await ask(() => source.query(), 1000)
    expect(partial?.table?.rows).toMatchObject([{ boardCode: 'b0', stocks: 3 }])
    expect(partial?.table?.source.incomplete).toContain('还差 3 个板块的成分在取')

    // 下一次刷新（看表的缓存 30 秒）：后台这时已经取齐。
    await vi.advanceTimersByTimeAsync(30_000)
    const full = await ask(() => source.query(), 1000)
    expect(full?.table?.rows).toHaveLength(1)
    expect(full?.table?.source.incomplete).not.toContain('成分')
    expect(seen.asked).toEqual(['b0', 'b1', 'b2', 'b3'])
    expect(seen.most).toBe(1)
    expect(seen.background).toEqual([true, true, true, true])

    // 二十分钟后（成分缓存、30 秒的表缓存都过期了）：名单按天记着，不重取。
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect((await ask(() => source.query(), 10))?.table?.rows).toHaveLength(1)
    expect(seen.asked).toHaveLength(4)
    vi.setSystemTime(utc('2026-10-27T15:10:00') - 8 * 3_600_000)
    await ask(() => source.query(), 1000)
    expect(seen.asked).toHaveLength(5)
  })

  it('名单记进日序列存档：服务重启后直接用，一次就给齐', async () => {
    const store = createSeriesStore({})
    const before = slow(store)
    await ask(() => before.source.query(), SLOW * 5)
    const after = slow(store)
    const table = await ask(() => after.source.query(), 10)
    expect(table?.table?.rows).toHaveLength(1)
    expect(table?.table?.source.incomplete).not.toContain('成分')
    expect(after.seen.asked).toEqual([])
  })

  it('日序列存档（后台请求）等到取齐才回，成分也按后台排；同时看表的人不跟着它等', async () => {
    const { source, seen } = slow()
    let archived: DatasetTable | null = null
    void runInBackground(() => source.query()).then((table) => (archived = table))
    const seenByUser = await ask(() => source.query(), 1000)
    expect((seenByUser!.error as { reason?: { code: string } }).reason?.code).toBe('preparing')
    expect(archived).toBeNull()
    await vi.advanceTimersByTimeAsync(SLOW * 4)
    expect(archived).not.toBeNull()
    expect((archived as unknown as DatasetTable).source.incomplete).not.toContain('成分')
    expect(seen.background).toEqual([true, true, true, true])
  })
})

/** 新浪成分接口的替身：每次请求隔 delay 毫秒回 page 给出的这一页代码。 */
function sinaMembers(
  page: (board: string, at: number, pageNumber: number) => string[],
  delay: (board: string, asked: number) => number = () => 0,
) {
  const requests: { board: string; page: number; background: boolean }[] = []
  const provider = {
    request: async (url: string, parse: (body: Uint8Array) => unknown) => {
      const query = new URL(url).searchParams
      const board = query.get('node')!
      const number = Number(query.get('page'))
      const asked = Date.now()
      requests.push({ board, page: number, background: isBackground() })
      await new Promise((resolve) => setTimeout(resolve, delay(board, asked)))
      const list = page(board, asked, number).map((symbol) => ({ symbol, changepercent: 1 }))
      return parse(new TextEncoder().encode(JSON.stringify(list)))
    },
  } as unknown as Parameters<typeof createBoardMembers>[0]
  return { members: createBoardMembers(provider, { now: () => Date.now() }), requests }
}
const beijing = (text: string) => Date.parse(`${text}+08:00`)
const flows = async (rows: DatasetRow[]): Promise<DatasetTable> => ({
  dataset: 'cn.changes',
  asOf: Date.now(),
  availableAt: Date.now(),
  source: { provider: 'eastmoney', fallback: false },
  rows,
})
const events = (...codes: string[]) =>
  codes.map((code, index) => change(`09:35:0${index}`, `${code}.XSHG`, 'rocket_launch', 4))
const kept = async (store: SeriesStore, date: string, board: string) => {
  const entry = await store.get(date, `cn.boardMembers.${board}`)
  return entry && beijingDate(entry.table.asOf)
}
async function answer(query: () => Promise<DatasetTable>, ms: number) {
  let settled: { table?: DatasetTable; error?: unknown } = {}
  void query().then(
    (table) => (settled = { table }),
    (error: unknown) => (settled = { error }),
  )
  await vi.advanceTimersByTimeAsync(ms)
  return settled
}

describe('名单按它自己的交易日认（#3484 审查）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(beijing('2026-12-29T09:14:50'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 29 日 09:25 以后问到的是 29 日的名单（600002 换掉了 600001）。 */
  const roster = (_board: string, asked: number) =>
    asked < beijing('2026-12-29T09:25:00') ? ['sh600001', 'sh600003', 'sh600004'] : ['sh600002', 'sh600003', 'sh600004']

  it('09:14:50 和 09:15:05 连查：28 日的名单不记到 29 日名下，09:25 前保持待补，10:00 重新取', async () => {
    const store = createSeriesStore({})
    const sina = sinaMembers(roster)
    const source = createBoardChanges({
      now: () => Date.now(),
      rosters: store,
      changes: () => flows(events('600002', '600003', '600004')),
      boards: async () => [{ code: 'gn_5Ggn', name: '5G概念', changePercent: 3 }],
      members: (code, options) => sina.members.members(code, options),
    })
    await answer(() => source.query(), 1000)
    expect(await kept(store, '2026-12-28', 'gn_5Ggn')).toBe('2026-12-28')

    vi.setSystemTime(beijing('2026-12-29T09:15:05'))
    const early = await answer(() => source.query(), 1000)
    expect((early.error as { reason?: unknown }).reason).toMatchObject({ code: 'preparing' })
    expect(await kept(store, '2026-12-29', 'gn_5Ggn')).toBeNull()
    expect(sina.requests).toHaveLength(1)

    vi.setSystemTime(beijing('2026-12-29T10:00:00'))
    const open = await answer(() => source.query(), 1000)
    expect(open.table?.rows).toMatchObject([{ stocks: 3 }])
    expect(await kept(store, '2026-12-29', 'gn_5Ggn')).toBe('2026-12-29')
    expect(sina.requests).toHaveLength(2)
  })

  it('09:14:50 发出的首板请求 09:26 才回：两板都不往 28 日写，跨过去的名单不当 29 日的', async () => {
    const store = createSeriesStore({})
    const sina = sinaMembers(roster, (_board, asked) =>
      asked < beijing('2026-12-29T09:15:00') ? beijing('2026-12-29T09:26:00') - asked : 0,
    )
    const source = createBoardChanges({
      now: () => Date.now(),
      rosters: store,
      changes: () => flows([]),
      boards: async () => ['gn_5Ggn', 'gn_hwqc'].map((code) => ({ code, name: code, changePercent: 1 })),
      members: (code, options) => sina.members.members(code, options),
    })
    await answer(() => source.query(), 1000)
    await vi.advanceTimersByTimeAsync(12 * 60_000)
    expect(await kept(store, '2026-12-28', 'gn_5Ggn')).toBeNull()
    expect(await kept(store, '2026-12-28', 'gn_hwqc')).toBeNull()
    expect(await kept(store, '2026-12-29', 'gn_5Ggn')).toBeNull()
    expect(await kept(store, '2026-12-29', 'gn_hwqc')).toBe('2026-12-29')
  })
})

describe('翻页时名单在动（#3484 审查）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(beijing('2026-12-29T15:10:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const code = (n: number) => `sh${600000 + n}`
  const hundred = Array.from({ length: 100 }, (_, index) => code(index + 1))
  /** 101 只。第一页回 1–100，其间第 101 只升进前百，第二页只回原来的第 100 只；稳下来以后两页对得上。 */
  function board(stable: (asked: number) => boolean) {
    const store = createSeriesStore({})
    const started = Date.now()
    const sina = sinaMembers(
      (_board, asked, page) => {
        if (page === 2) return [code(100)]
        return stable(asked - started) ? [code(101), ...hundred.slice(0, 99)] : hundred
      },
      () => 400,
    )
    const source = createBoardChanges({
      now: () => Date.now(),
      rosters: store,
      changes: () => flows(events('600001', '600002', '600003', '600101')),
      boards: async () => [{ code: 'gn_hwqc', name: '华为汽车', changePercent: 3 }],
      members: (name, options) => sina.members.members(name, options),
    })
    return { store, sina, source }
  }

  it('跨页重复：这份先显示并标没取齐，不记存档；后台再取一次，取齐了换掉', async () => {
    const { store, sina, source } = board((since) => since >= 800)
    const first = await answer(() => source.query(), 1000)
    expect(first.table?.rows).toMatchObject([{ stocks: 3 }])
    expect(first.table?.source.incomplete).toContain('翻页时在动没取齐')
    expect(pendingGap(first.table!)).not.toBeNull()
    expect(await kept(store, '2026-12-29', 'gn_hwqc')).toBeNull()

    await vi.advanceTimersByTimeAsync(31_000)
    const second = await answer(() => source.query(), 1000)
    expect(second.table?.rows).toMatchObject([{ stocks: 4 }])
    expect(second.table?.source.incomplete).not.toContain('成分')
    expect(await kept(store, '2026-12-29', 'gn_hwqc')).toBe('2026-12-29')
    expect(sina.requests).toHaveLength(4)
  })

  it('15:04 取到的是没取齐的名单，15:05 存档时不用缓存里那份，重新取到整张', async () => {
    vi.setSystemTime(beijing('2026-12-29T15:04:30'))
    const { store, sina, source } = board((since) => since >= 10_000)
    await answer(() => source.query(), 2000)
    expect(sina.requests).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(28_000)
    const archived = await answer(() => runInBackground(() => source.query()), 2000)
    expect(sina.requests).toHaveLength(6)
    expect(pendingGap(archived.table!)).toBeNull()
    expect(await kept(store, '2026-12-29', 'gn_hwqc')).toBe('2026-12-29')
  })

  it('盘中一直对不上：看表的十分钟内不再重取（成分缓存 60 秒就过期了也不追），收盘存档（后台）要时照样重取', async () => {
    vi.setSystemTime(beijing('2026-12-29T10:00:00'))
    const { sina, source } = board(() => false)
    await answer(() => source.query(), 2000)
    for (let view = 0; view < 8; view++) {
      await vi.advanceTimersByTimeAsync(31_000)
      await answer(() => source.query(), 1000)
    }
    expect(sina.requests).toHaveLength(4)
    await answer(() => runInBackground(() => source.query()), 2000)
    expect(sina.requests).toHaveLength(6)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    await answer(() => source.query(), 2000)
    expect(sina.requests).toHaveLength(8)
  })

  it('一直对不上：表一直带着没取齐的记号（收盘存档不当整表存），只多取一次，缓存期内不再追', async () => {
    const { store, sina, source } = board(() => false)
    await answer(() => source.query(), 2000)
    await vi.advanceTimersByTimeAsync(31_000)
    const later = await answer(() => source.query(), 1000)
    expect(pendingGap(later.table!)).not.toBeNull()
    expect(await kept(store, '2026-12-29', 'gn_hwqc')).toBeNull()
    expect(sina.requests).toHaveLength(4)
  })
})

describe('板块异动取成分不挤掉分钟采样（#3484 三审、四审）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const codes = Array.from({ length: 20 }, (_, index) => `gn_b${index}`)

  /**
   * 盘中跑一遍：start 起开服务、每分钟采样，view 打开板块异动一次。missing 是没存下名单的那几个板块各有几只（排在 codes 前头），
   * 其余当天名单已经存下。新浪 150 毫秒回，成分一页最多 100 只，两次请求隔 5.5 秒。
   */
  async function session(start: string, view: string, missing: number[]) {
    vi.setSystemTime(beijing(`2026-12-29T${start}`))
    const fetch = async (url: string | URL | Request) => {
      await new Promise((resolve) => setTimeout(resolve, 150))
      const query = new URL(url as string).searchParams
      const node = query.get('node')
      const from = 100 * (Number(query.get('page')) - 1)
      const size = node ? missing[codes.indexOf(node)] : 0
      const list = node
        ? Array.from({ length: Math.min(100, size - from) }, (_, index) => ({ symbol: `sh${600001 + from + index}` }))
        : codes.map((category, index) => ({ category, name: category, avg_changeratio: String((10 - index) / 1000) }))
      return new Response(JSON.stringify(list))
    }
    const provider = createProvider({ name: '新浪财经', gapMs: 5000, jitterMs: 1000, random: () => 0.5, fetch })
    const moneyFlow = createSinaFlow(provider)
    const members = createBoardMembers(provider)
    const store = createBoardIntradayStore({})
    const rosters = createSeriesStore({})
    const stored = { dataset: 'cn.boardMembers', asOf: Date.now(), availableAt: Date.now() }
    const table: DatasetTable = { ...stored, source: { provider: 'sina', fallback: false }, rows: [] }
    for (const code of codes.slice(missing.length))
      await rosters.put('2026-12-29', `cn.boardMembers.${code}`, { fetchedAt: Date.now(), table })
    const clock: ServiceClock = {
      now: () => Date.now(),
      every: (ms, run) => {
        const timer = setInterval(run, ms)
        return () => clearInterval(timer)
      },
    }
    const adapter: SourceAdapter = {
      info: () => ({ datasets: [{ id: 'cn.fundFlow' }] }) as never,
      open: () => ({ query: (_dataset, params) => moneyFlow.fundFlow(params.type as 'concept' | 'industry') }),
    }
    withBoardIntraday(adapter, { store }).open(clock)
    const source = createBoardChanges({
      now: () => Date.now(),
      changes: () => flows([]),
      boards: async () =>
        (await moneyFlow.fundFlow('concept')).rows.map((row) => ({
          code: String(row.code),
          name: String(row.name),
          changePercent: row.changePercent as number,
        })),
      members: (code, options) => members.members(code, options),
      ranks: boardRanksOf((date, type) => store.load(date, type)),
      rosters,
    })
    const until = (clockTime: string) => vi.advanceTimersByTimeAsync(beijing(`2026-12-29T${clockTime}`) - Date.now())
    await until(view)
    await answer(() => source.query(), 2000)
    // 二十个板块全冷时一页页取要十分钟左右
    await until('10:16:00')

    const minutes: Record<string, string[]> = {}
    for (const type of ['concept', 'industry'] as const)
      minutes[type] = (await store.load('2026-12-29', type))
        .map((snapshot) => new Date(snapshot.time + 8 * 3_600_000).toISOString().slice(11, 16))
        .filter((minute) => minute <= '10:05')
    const sizes: (number | undefined)[] = []
    for (const code of codes.slice(0, missing.length))
      sizes.push((await rosters.get('2026-12-29', `cn.boardMembers.${code}`))?.table.rows.length)
    return { minutes, sizes }
  }

  const all = ['10:00', '10:01', '10:02', '10:03', '10:04', '10:05']

  it('上一分钟末打开板块表，下一分钟仍存下新的概念快照', async () => {
    const { minutes } = await session('10:00:05', '10:00:57', [])
    expect(minutes.concept).toEqual(all)
  })

  const missingBoards: [string, number[]][] = [
    ['只差一个 99 只的', [99]],
    ['只差一个 101 只的', [101]],
    ['只差一个 301 只的', [301]],
    ['差三个各 301 只的', [301, 301, 301]],
    ['二十个一份都没有', codes.map(() => 301)],
  ]
  // 服务在一分钟里的第几秒起的，决定之后每分钟第几秒采样
  const cases = ['10:00:45', '10:00:52'].flatMap((start) =>
    missingBoards.map(([label, missing]) => ({ start, label, missing })),
  )

  it.each(cases)('$start 起采样、$label、10:01:41–46 逐秒看表：两类每分钟都存上、名单取全', async (scene) => {
    const lost: string[] = []
    for (let second = 41; second <= 46; second++) {
      vi.clearAllTimers()
      const { minutes, sizes } = await session(scene.start, `10:01:${second}`, scene.missing)
      for (const [type, stored] of Object.entries(minutes)) {
        const gaps = all.filter((minute) => !stored.includes(minute))
        if (gaps.length > 0) lost.push(`10:01:${second} ${type} 缺 ${gaps.join('、')}`)
      }
      expect(sizes, `10:01:${second} 的名单`).toEqual(scene.missing)
    }
    expect(lost).toEqual([])
  })
})
