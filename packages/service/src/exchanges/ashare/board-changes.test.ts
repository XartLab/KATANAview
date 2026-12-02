// SPDX-License-Identifier: AGPL-3.0-only
// 板块异动（#2423）：个股异动按板块成分按分钟聚合——哪一分钟、哪个板块、几只、偏多还是偏空、龙头是谁；取不到成分的板块写进来源里。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { CN_CHANGE_TYPES } from '@katanaview/market/wire/cn/changes'
import { createArchive } from './archive.ts'
import { aggregateBoardChanges, BOARD_TOP, createBoardChanges, MIN_STOCKS, upTypesOf } from './board-changes.ts'
import { BOARD_RANKS_KEY, createBoardRanks, RANK_MINUTES, startBoardRanks, topBoards } from './board-ranks.ts'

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
    expect(result.source.incomplete).toBe('1 个板块没取到成分，不参与聚合：板块1')
    expect(result.asOf).toBe(at('15:00:00'))
  })
})

describe('板块涨跌榜的分钟记录与完整回看（#2430 审查）', () => {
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
  /** 手动时钟：每秒响一次的定时器登记在 ticks 里。 */
  function manualClock(start: number) {
    let now = start
    const ticks: (() => void)[] = []
    const clock: ServiceClock = {
      now: () => now,
      every: (_ms, tick) => {
        ticks.push(tick)
        return () => {}
      },
    }
    return {
      clock,
      set: (time: number) => (now = time),
      tick: async () => {
        ticks.forEach((tick) => tick())
        await new Promise((resolve) => setImmediate(resolve))
      },
    }
  }

  it('早盘进过榜、收盘掉到中段的板块，早盘三只成分股同分钟异动的事件收盘后仍在；只按收盘的榜选板块时它不在', async () => {
    const archive = createArchive({})
    let leader = 'b17'
    const time = manualClock(at('09:35:10'))
    const asked: string[] = []
    const options = {
      archive,
      boards: async () => boardList(leader),
      now: time.clock.now,
    }
    const ranks = createBoardRanks(options)
    startBoardRanks({ clock: time.clock, ranks })
    await time.tick() // 09:35：b17 在榜首
    time.set(at('09:36:10'))
    leader = 'b3' // 09:36 起 b17 回落（榜首换成 b3，b17 掉到中段第 14 位）
    await time.tick()
    // 收盘后：榜里 b17 在中段，早盘三只成分股在 09:35 同一分钟异动。
    time.set(at('15:10:00'))
    const source = createBoardChanges({
      now: time.clock.now,
      ranks,
      changes: async () =>
        changesTable([
          change('09:35:05', 'p', 'rocket_launch', 4),
          change('09:35:20', 'q', 'rocket_launch', 5),
          change('09:35:40', 'r', 'quick_rebound', 6),
        ]),
      boards: async () => boardList(leader),
      members: async (code) => {
        asked.push(code)
        return code === 'b17' ? membersTable(['p', 'q', 'r']) : membersTable(['none'])
      },
    })
    const result = await source.query()
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ boardCode: 'b17', clock: '09:35', stocks: 3, direction: 'up' })
    // 只按收盘那一刻的榜选板块：b17 不在名单里，成分都没问过，事件丢了。
    const closingOnly = createBoardChanges({
      now: time.clock.now,
      changes: async () =>
        changesTable([
          change('09:35:05', 'p', 'rocket_launch', 4),
          change('09:35:20', 'q', 'rocket_launch', 5),
          change('09:35:40', 'r', 'quick_rebound', 6),
        ]),
      boards: async () => boardList(leader),
      members: async (code) => (code === 'b17' ? membersTable(['p', 'q', 'r']) : membersTable(['none'])),
    })
    expect((await closingOnly.query()).rows).toEqual([])
    // 记到的分钟少于一整天：来源里写记了几分钟，不悄悄少。
    expect(result.source.incomplete).toBe(
      `涨跌榜只记到 2 分钟（共 ${RANK_MINUTES} 分钟；服务没开着或那一分钟取榜失败），没记到的分钟里才进榜的板块没参与聚合`,
    )
  })

  it('记的榜写进每日存档（cn.boardRanks），新开一个实例读得回来，接着记；同一分钟再记替换那一分钟', async () => {
    const archive = createArchive({})
    const time = manualClock(at('10:00:10'))
    const first = createBoardRanks({ archive, boards: async () => boardList('b1'), now: time.clock.now })
    await first.sample()
    await first.sample() // 同一分钟再记：替换，不叠加
    const stored = await archive.read('2026-10-26', BOARD_RANKS_KEY)
    expect(stored!.rows).toHaveLength(BOARD_TOP * 2)
    expect(stored!.rows[0]).toMatchObject({ clock: '10:00', side: 'up', rank: 1, code: 'b1' })
    expect(stored!.rows.at(-1)).toMatchObject({ side: 'down', rank: BOARD_TOP })
    time.set(at('10:01:10'))
    const second = createBoardRanks({ archive, boards: async () => boardList('b2'), now: time.clock.now })
    await second.sample()
    const back = await second.boardsOf('2026-10-26')
    expect(back.minutes).toBe(2)
    expect(back.boards.has('b1')).toBe(true)
    expect(back.boards.has('b2')).toBe(true)
  })

  it('不在交易时段（午休、盘后、休市日）不记；取榜失败抛出、这一分钟没有记录', async () => {
    const archive = createArchive({})
    for (const [time, expected] of [
      ['12:00:00', 0],
      ['15:30:00', 0],
      ['09:29:00', 0],
      ['10:00:00', 1],
    ] as const) {
      const ranks = createBoardRanks({
        archive: createArchive({}),
        boards: async () => boardList('b1'),
        now: () => at(time),
      })
      await ranks.sample()
      expect((await ranks.boardsOf('2026-10-26')).minutes, time).toBe(expected)
    }
    const saturday = createBoardRanks({
      archive,
      boards: async () => boardList('b1'),
      now: () => utc('2026-10-24T02:00:00'),
    })
    await saturday.sample()
    expect((await saturday.boardsOf('2026-10-24')).minutes).toBe(0)
    const failing = createBoardRanks({
      archive,
      boards: async () => {
        throw new Error('新浪限频')
      },
      now: () => at('10:00:00'),
    })
    await expect(failing.sample()).rejects.toThrow('新浪限频')
    expect((await failing.boardsOf('2026-10-26')).minutes).toBe(0)
  })

  it('定时器每秒响一次：同一分钟只记一次，换了分钟再记；取榜失败的分钟不每秒重试', async () => {
    const archive = createArchive({})
    const time = manualClock(at('10:00:00'))
    let calls = 0
    let fail = false
    const ranks = createBoardRanks({
      archive,
      boards: async () => {
        calls++
        if (fail) throw new Error('boom')
        return boardList('b1')
      },
      now: time.clock.now,
    })
    const logs: string[] = []
    startBoardRanks({ clock: time.clock, ranks, log: (message) => logs.push(message) })
    await time.tick()
    for (const second of ['10:00:01', '10:00:30', '10:00:59']) {
      time.set(at(second))
      await time.tick()
    }
    expect(calls).toBe(1)
    fail = true
    for (const second of ['10:01:00', '10:01:01', '10:01:30']) {
      time.set(at(second))
      await time.tick()
    }
    expect(calls).toBe(2)
    expect(logs).toHaveLength(1)
    fail = false
    time.set(at('10:02:00'))
    await time.tick()
    expect(calls).toBe(3)
    expect((await ranks.boardsOf('2026-10-26')).minutes).toBe(2)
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
    expect(result.source.incomplete).toBe('1 个板块没取到成分，不参与聚合：板块1')
  })
})
