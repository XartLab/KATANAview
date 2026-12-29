// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动（#2423）：个股异动按板块成分按分钟聚合——哪一分钟、哪个板块、几只、偏多还是偏空、龙头是谁；取不到成分的板块写进来源里。不连外网。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { CN_CHANGE_TYPES } from '@katanaview/market/wire/cn/changes'
import { isBackground, runInBackground } from '../../priority.ts'
import { aggregateBoardChanges, BOARD_TOP, createBoardChanges, MIN_STOCKS, upTypesOf } from './board-changes.ts'
import type { BoardSnapshot } from '@katanaview/market/cn-board-intraday'
import { createBoardIntradayStore } from './board-intraday.ts'
import { boardRanksOf, RANK_MINUTES, topBoards } from './board-ranks.ts'
import { createSeriesStore, type SeriesStore } from './day-series.ts'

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
    asOf: 0,
    availableAt: 0,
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
    asOf: 0,
    availableAt: 0,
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
          asOf: 0,
          availableAt: 0,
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
          asOf: 0,
          availableAt: 0,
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
  const members = (symbols: string[]): DatasetTable => ({
    dataset: 'cn.boardMembers',
    asOf: 0,
    availableAt: 0,
    source: { provider: 'sina', fallback: false },
    rows: symbols.map((symbol) => ({ symbol })),
  })
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(at('15:10:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 4 个板块，只有第一个 b0 里有异动的三只票；记下每次问成分的板块、是否按后台请求、同时在问几个。 */
  function slow(store?: SeriesStore, changesAfter = 0) {
    const seen = { asked: [] as string[], background: [] as boolean[], running: 0, most: 0 }
    const source = createBoardChanges({
      now: () => Date.now(),
      ...(store ? { rosters: store } : {}),
      changes: async () => ({
        ...(await new Promise<object>((resolve) => setTimeout(resolve, changesAfter, {}))),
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

  it('取到一部分：先给这部分并写明还差几个；一次只问一个板块、按看表的前台请求排；取齐后不再重取，换了交易日才重取', async () => {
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
    expect(seen.background).toEqual([false, false, false, false])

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
