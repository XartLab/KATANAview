// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d）backend/tests 的 test_volume_delta_monitor.py（命中、冷却、合并、基础过滤、快照差值的边界）、
// test_date_rule.py（引擎按天去重）、test_monitor_group_scope.py（分组范围的失败即关闭）、test_sector_monitor.py（边缘触发、窗口涨幅）、
// test_abnormal_intraday.py（盘中异动）；Python 译成 TypeScript。涨停、封单额、板块范围是 A 股通道自己的用例。MIT 全文见 ashare-rules.ts 的文件头。
import { describe, expect, it } from 'vite-plus/test'
import {
  BATCH_OVER,
  createAshareEngine,
  readAshareRule,
  type AshareInput,
  type AshareRule,
  type ChangeRow,
  type MarketRow,
} from './index.ts'

const T0 = Date.UTC(2026, 10, 27, 2, 0) // 10:00 北京
const MINUTE = 60_000
const TODAY = '2026-11-27'

let seq = 0
const rule = (input: Record<string, unknown>, armedAt = 0): AshareRule => {
  const read = readAshareRule({ name: '规则', ...input }, { id: `r${++seq}`, createdAt: 0, armedAt })
  if (!('rule' in read)) throw new Error(read.problem.id)
  return read.rule
}
const row = (symbol: string, patch: Partial<MarketRow> = {}): MarketRow => ({
  symbol,
  name: `名${symbol}`,
  last: 10,
  changePercent: 1,
  amount: 5e8,
  volume: 1_000_000,
  turnoverRate: 2,
  volumeRatio: 1,
  marketCap: 50e8,
  floatMarketCap: 30e8,
  sealAmount: null,
  limitUp: false,
  broken: false,
  limitDown: false,
  ...patch,
})
const input = (patch: Partial<AshareInput> = {}): AshareInput => ({
  at: T0,
  today: TODAY,
  rows: [],
  snapshotAt: null,
  sessionStart: T0 - 30 * MINUTE,
  boards: null,
  members: new Map(),
  changes: null,
  ...patch,
})
const limitUp = (symbol: string, sealAmount = 5e7, patch: Partial<MarketRow> = {}) =>
  row(symbol, { limitUp: true, sealAmount, changePercent: 10, ...patch })

describe('价格与市场条件', () => {
  it('任一满足与全部满足；数是空的条件不成立', () => {
    const engine = createAshareEngine()
    const both = rule({
      type: 'market',
      scope: 'all',
      cooldownSeconds: 0,
      conditions: [
        { field: 'changePercent', op: '>', value: 5 },
        { field: 'turnoverRate', op: '>', value: 10 },
      ],
    })
    const either = rule({
      type: 'market',
      scope: 'all',
      cooldownSeconds: 0,
      logic: 'or',
      conditions: [
        { field: 'changePercent', op: '>', value: 5 },
        { field: 'turnoverRate', op: '>', value: 10 },
      ],
    })
    const rows = [
      row('A', { changePercent: 6, turnoverRate: 11 }),
      row('B', { changePercent: 6, turnoverRate: 1 }),
      row('C', { changePercent: null, turnoverRate: null }),
    ]
    const hits = engine.evaluate([both, either], input({ rows }))
    expect(hits.filter((hit) => hit.ruleId === both.id).map((hit) => hit.symbol)).toEqual(['A'])
    expect(hits.filter((hit) => hit.ruleId === either.id).map((hit) => hit.symbol)).toEqual(['A', 'B'])
  })

  it('布尔条件：涨停；命中的信号记在命中里', () => {
    const engine = createAshareEngine()
    const hits = engine.evaluate(
      [rule({ type: 'price', scope: 'symbols', symbols: ['A'], conditions: [{ field: 'limitUp', op: 'truth' }] })],
      input({ rows: [limitUp('A'), row('B')] }),
    )
    expect(hits).toHaveLength(1)
    expect(hits[0]!.detail).toEqual({ kind: 'conditions', flags: ['limitUp'] })
  })

  it('停用的规则不判；改了规则 reset 之后冷却清掉', () => {
    const engine = createAshareEngine()
    const base = { type: 'price', scope: 'symbols', symbols: ['A'], conditions: [{ field: 'limitUp', op: 'truth' }] }
    const off = rule({ ...base, enabled: false })
    expect(engine.evaluate([off], input({ rows: [limitUp('A')] }))).toEqual([])
    const on = rule(base)
    expect(engine.evaluate([on], input({ rows: [limitUp('A')] }))).toHaveLength(1)
    expect(engine.evaluate([on], input({ rows: [limitUp('A')] }))).toHaveLength(0)
    engine.reset(on.id)
    expect(engine.evaluate([on], input({ rows: [limitUp('A')] }))).toHaveLength(1)
  })

  it('行情取不到：这一轮不判', () => {
    const engine = createAshareEngine()
    expect(
      engine.evaluate(
        [rule({ type: 'price', scope: 'symbols', symbols: ['A'], conditions: [{ field: 'limitUp', op: 'truth' }] })],
        input({ rows: null }),
      ),
    ).toEqual([])
  })
})

describe('冷却与合并', () => {
  const base = { type: 'market', scope: 'all', conditions: [{ field: 'changePercent', op: '>', value: 5 }] }

  it('冷却期内同一只不再报，过了冷却期再报；不同的票各记各的', () => {
    const engine = createAshareEngine()
    const one = rule({ ...base, cooldownSeconds: 600 })
    expect(engine.evaluate([one], input({ rows: [row('A', { changePercent: 6 })] }))).toHaveLength(1)
    expect(engine.evaluate([one], input({ at: T0 + 5 * MINUTE, rows: [row('A', { changePercent: 6 })] }))).toHaveLength(
      0,
    )
    expect(engine.evaluate([one], input({ at: T0 + 5 * MINUTE, rows: [row('B', { changePercent: 6 })] }))).toHaveLength(
      1,
    )
    expect(
      engine.evaluate([one], input({ at: T0 + 11 * MINUTE, rows: [row('A', { changePercent: 6 })] })),
    ).toHaveLength(1)
  })

  it('冷却期 0 是每轮都报', () => {
    const engine = createAshareEngine()
    const one = rule({ ...base, cooldownSeconds: 0 })
    expect(engine.evaluate([one], input({ rows: [row('A', { changePercent: 6 })] }))).toHaveLength(1)
    expect(engine.evaluate([one], input({ at: T0 + 1, rows: [row('A', { changePercent: 6 })] }))).toHaveLength(1)
  })

  it(`一轮命中超过 ${BATCH_OVER} 只合成一条，名字只列前几只；下一轮同样的几只不再报（TSP test_volume_delta_batch_merge_over_five）`, () => {
    const engine = createAshareEngine()
    const one = rule(base)
    const rows = Array.from({ length: 12 }, (_, index) => row(`S${index}`, { changePercent: 6 }))
    const hits = engine.evaluate([one], input({ rows }))
    expect(hits).toHaveLength(1)
    expect(hits[0]!.symbol).toBe('')
    expect(hits[0]!.detail).toMatchObject({ kind: 'batch', of: 'conditions', count: 12 })
    expect((hits[0]!.detail as { names: string[] }).names).toHaveLength(8)
    expect(engine.evaluate([one], input({ at: T0 + MINUTE, rows }))).toEqual([])
  })

  it('正好 5 只不合并', () => {
    const engine = createAshareEngine()
    const rows = Array.from({ length: BATCH_OVER }, (_, index) => row(`S${index}`, { changePercent: 6 }))
    expect(engine.evaluate([rule(base)], input({ rows }))).toHaveLength(BATCH_OVER)
  })
})

describe('范围', () => {
  const cond = [{ field: 'limitUp', op: 'truth' }]

  it('指定标的只看这几只', () => {
    const engine = createAshareEngine()
    const hits = engine.evaluate(
      [rule({ type: 'price', scope: 'symbols', symbols: ['B'], conditions: cond })],
      input({ rows: [limitUp('A'), limitUp('B')] }),
    )
    expect(hits.map((hit) => hit.symbol)).toEqual(['B'])
  })

  it('自选分组：只看分组里的；分组空了不判，绝不退化成全市场（TSP test_engine_group_scope_empty_group）', () => {
    const engine = createAshareEngine()
    const group = { id: 'g', name: '核心' }
    const some = rule({ type: 'price', scope: 'watchlist_group', group, symbols: ['A'], conditions: cond })
    expect(engine.evaluate([some], input({ rows: [limitUp('A'), limitUp('B')] })).map((hit) => hit.symbol)).toEqual([
      'A',
    ])
    const empty = rule({ type: 'price', scope: 'watchlist_group', group, symbols: [], conditions: cond })
    expect(engine.evaluate([empty], input({ rows: [limitUp('A'), limitUp('B')] }))).toEqual([])
  })

  it('板块：只看这个板块的成分；板块成分取不到不判（不退化成全市场）', () => {
    const engine = createAshareEngine()
    const board = { code: 'new_x', name: '某板块' }
    const one = rule({ type: 'price', scope: 'sector', board, conditions: cond, cooldownSeconds: 0 })
    const rows = [limitUp('A'), limitUp('B')]
    expect(
      engine.evaluate([one], input({ rows, members: new Map([['new_x', new Set(['A'])]]) })).map((hit) => hit.symbol),
    ).toEqual(['A'])
    expect(engine.evaluate([one], input({ rows }))).toEqual([])
    expect(engine.evaluate([one], input({ rows, members: new Map([['new_x', new Set<string>()]]) }))).toEqual([])
  })

  it('板块内任一只涨停：分组与板块都能表达', () => {
    const engine = createAshareEngine()
    const board = { code: 'new_x', name: '某板块' }
    const one = rule({ type: 'price', scope: 'sector', board, conditions: cond })
    const hits = engine.evaluate(
      [one],
      input({ rows: [row('A'), limitUp('B'), limitUp('Z')], members: new Map([['new_x', new Set(['A', 'B'])]]) }),
    )
    expect(hits.map((hit) => [hit.symbol, hit.severity])).toEqual([['B', 'info']])
  })
})

describe('封单额（涨停封单、跌停封单）', () => {
  it('涨停池里的票封单额降到线以下才报；封单额为 0 或空、不在池里的不报', () => {
    const engine = createAshareEngine()
    const one = rule({ type: 'ladder', scope: 'all', direction: 'up', threshold: 3e7, cooldownSeconds: 0 })
    const rows = [
      limitUp('A', 2e7),
      limitUp('B', 5e7),
      limitUp('C', 0),
      limitUp('D', null as unknown as number),
      row('E', { sealAmount: 1e6 }),
    ]
    const hits = engine.evaluate([one], input({ rows }))
    expect(hits.map((hit) => hit.symbol)).toEqual(['A'])
    expect(hits[0]!.detail).toEqual({ kind: 'seal', direction: 'up', sealAmount: 2e7, threshold: 3e7 })
    expect(hits[0]!.type).toBe('ladder')
  })

  it('封单额正好等于线也报（不高于）；跌停封单只看跌停池', () => {
    const engine = createAshareEngine()
    const up = rule({ type: 'ladder', scope: 'all', direction: 'up', threshold: 3e7 })
    const down = rule({ type: 'ladder', scope: 'all', direction: 'down', threshold: 3e7 })
    const rows = [limitUp('A', 3e7), row('B', { limitDown: true, sealAmount: 1e7 })]
    const hits = engine.evaluate([up, down], input({ rows }))
    expect(hits.map((hit) => [hit.ruleId === up.id ? 'up' : 'down', hit.symbol])).toEqual([
      ['up', 'A'],
      ['down', 'B'],
    ])
  })

  it('用条件也能表达：封单额小于线且在涨停池里', () => {
    const engine = createAshareEngine()
    const one = rule({
      type: 'market',
      scope: 'all',
      conditions: [
        { field: 'limitUp', op: 'truth' },
        { field: 'sealAmount', op: '<', value: 3e7 },
      ],
    })
    expect(
      engine.evaluate([one], input({ rows: [limitUp('A', 2e7), limitUp('B', 5e7)] })).map((hit) => hit.symbol),
    ).toEqual(['A'])
  })
})

describe('轮询放量（相邻两张快照的差）', () => {
  const rule1 = (extra: Record<string, unknown> = {}) => rule({ type: 'volume_delta', scope: 'all', ...extra })
  /** 股数：成交量 1 手 = 100 股。 */
  const snap = (at: number, rows: MarketRow[], patch: Partial<AshareInput> = {}) =>
    input({ at, snapshotAt: at, rows, ...patch })
  const lots = (symbol: string, total: number, amount: number, patch: Partial<MarketRow> = {}) =>
    row(symbol, { volume: total * 100, amount, ...patch })

  it('第一张没有上一张：不报；第二张起，增量不低于线才报，手数按 100 股换算（TSP test_volume_delta_hits_above_threshold、test_delta_computed）', () => {
    const engine = createAshareEngine()
    const one = rule1()
    expect(engine.evaluate([one], snap(T0, [lots('A', 10000, 5e8), lots('B', 500, 5e8)]))).toEqual([])
    const hits = engine.evaluate([one], snap(T0 + 6000, [lots('A', 19500, 5.5e8), lots('B', 9000, 5.1e8)]))
    expect(hits.map((hit) => hit.symbol)).toEqual(['A'])
    expect(hits[0]!.detail).toEqual({ kind: 'volume', metric: 'volume', delta: 9500, threshold: 9000, spanSeconds: 6 })
  })

  it('同一张快照重复给不重复算；成交量变小（口径跳变）的丢掉', () => {
    const engine = createAshareEngine()
    const one = rule1({ cooldownSeconds: 0 })
    engine.evaluate([one], snap(T0, [lots('A', 10000, 5e8), lots('B', 20000, 5e8)]))
    const second = snap(T0 + 6000, [lots('A', 20000, 5.5e8), lots('B', 100, 5.5e8)])
    expect(engine.evaluate([one], second).map((hit) => hit.symbol)).toEqual(['A'])
    expect(engine.evaluate([one], second)).toEqual([])
  })

  it('冷却期内连续放量只报一次（TSP test_volume_delta_cooldown_suppresses_repeat）', () => {
    const engine = createAshareEngine()
    const one = rule1()
    engine.evaluate([one], snap(T0, [lots('A', 10000, 5e8)]))
    expect(engine.evaluate([one], snap(T0 + 6000, [lots('A', 30000, 5.5e8)]))).toHaveLength(1)
    expect(engine.evaluate([one], snap(T0 + 12000, [lots('A', 50000, 6e8)]))).toHaveLength(0)
  })

  it('按金额：增量金额不低于金额线（TSP test_volume_delta_metric_amount）', () => {
    const engine = createAshareEngine()
    const one = rule1({ metric: 'amount', thresholdAmount: 5e6 })
    engine.evaluate([one], snap(T0, [lots('A', 1000, 1e8), lots('B', 1000, 1e8)]))
    const hits = engine.evaluate([one], snap(T0 + 6000, [lots('A', 1100, 1.06e8), lots('B', 21000, 1.049e8)]))
    expect(hits.map((hit) => hit.symbol)).toEqual(['A'])
    expect(hits[0]!.detail).toMatchObject({ metric: 'amount', delta: 6e6 })
  })

  it('一轮合并时按增量从大到小列名字', () => {
    const engine = createAshareEngine()
    const one = rule1()
    const first = Array.from({ length: 8 }, (_, index) => lots(`S${index}`, 1000, 5e8))
    engine.evaluate([one], snap(T0, first))
    const hits = engine.evaluate(
      [one],
      snap(
        T0 + 6000,
        first.map((item, index) => lots(item.symbol, 1000 + 20000 + index, 5.5e8)),
      ),
    )
    expect(hits).toHaveLength(1)
    expect(hits[0]!.detail).toMatchObject({ kind: 'batch', of: 'volume', count: 8 })
    expect((hits[0]!.detail as { names: string[] }).names[0]).toBe('名S7')
  })

  it('合并的那条自己有冷却：冷却期里每轮都有新的一批票过线，也只出一条合并消息（TSP monitor.py:1629 的 _volume_delta_batch 键；独立审 #2399 的复现）', () => {
    const engine = createAshareEngine()
    const one = rule1() // 冷却期默认 300 秒
    const symbols = Array.from({ length: 60 }, (_, index) => `S${index}`)
    let totals = symbols.map(() => 1000)
    engine.evaluate(
      [one],
      snap(
        T0,
        symbols.map((symbol, index) => lots(symbol, totals[index]!, 5e8)),
      ),
    )
    const batches: number[] = []
    for (let round = 1; round <= 6; round++) {
      // 每轮换另外 10 只放量，每只增量 20000 手
      totals = totals.map((total, index) => (Math.floor(index / 10) === round - 1 ? total + 20000 : total + 1))
      const at = T0 + MINUTE * round
      const hits = engine.evaluate(
        [one],
        snap(
          at,
          symbols.map((symbol, index) => lots(symbol, totals[index]!, 5e8)),
        ),
      )
      batches.push(hits.length)
    }
    // 第 1 轮 10:01 出一条；10:02 到 10:05 在冷却里（不足 300 秒）；10:06 过了冷却，出第二条。
    expect(batches).toEqual([1, 0, 0, 0, 0, 1])
  })

  it('合并被冷却压住的那一轮，这些票不记冷却：冷却期过后还在放量的照样报', () => {
    const engine = createAshareEngine()
    const one = rule1()
    const symbols = Array.from({ length: 8 }, (_, index) => `S${index}`)
    const at = (minutes: number, total: number) =>
      snap(
        T0 + MINUTE * minutes,
        symbols.map((symbol) => lots(symbol, total, 5e8)),
      )
    engine.evaluate([one], at(0, 1000))
    expect(engine.evaluate([one], at(1, 21000))).toHaveLength(1)
    expect(engine.evaluate([one], at(2, 41000))).toHaveLength(0)
    expect(engine.evaluate([one], at(7, 61000))).toHaveLength(1)
  })

  it('基础过滤：价格、成交额、总市值、剔除 ST（TSP test_volume_delta_basic_filter_*）', () => {
    const engine = createAshareEngine()
    const one = rule1({
      basicFilter: { priceMin: 5, priceMax: 100, amountMin: 1e8, marketCapMin: 20e8, excludeSt: true },
    })
    const names = ['LOW', 'HIGH', 'THIN', 'SMALL', 'ST', 'OK']
    const before = names.map((name) => lots(name, 1000, 5e8))
    engine.evaluate([one], snap(T0, before))
    const patch: Record<string, Partial<MarketRow>> = {
      LOW: { last: 3 },
      HIGH: { last: 200 },
      THIN: { amount: 5e7 + 2e8 },
      SMALL: { marketCap: 10e8 },
      ST: { name: '*ST 某某' },
    }
    // THIN 的成交额：这一轮累计 2.5 亿也不够线？线是当日成交额 1 亿，这里要它不够：单独给小的。
    const after = names.map((name) => lots(name, 30000, 5.5e8, patch[name] ?? {}))
    after[names.indexOf('THIN')] = lots('THIN', 30000, 5.5e8, { amount: 5e7 })
    expect(engine.evaluate([one], snap(T0 + 6000, after)).map((hit) => hit.symbol)).toEqual(['OK'])
  })

  it('开盘保护：上一张快照早于当前时段的起点，这一轮不算；再下一轮恢复（TSP test_delta_open_protection）', () => {
    const engine = createAshareEngine()
    const one = rule1({ cooldownSeconds: 0 })
    const start = T0
    engine.evaluate([one], snap(start - MINUTE, [lots('A', 10000, 5e8)], { sessionStart: start }))
    expect(engine.evaluate([one], snap(start + MINUTE, [lots('A', 99999, 5.5e8)], { sessionStart: start }))).toEqual([])
    const hits = engine.evaluate(
      [one],
      snap(start + MINUTE + 6000, [lots('A', 109999, 5.6e8)], { sessionStart: start }),
    )
    expect(hits.map((hit) => hit.detail)).toEqual([
      { kind: 'volume', metric: 'volume', delta: 10000, threshold: 9000, spanSeconds: 6 },
    ])
  })

  it('跨日清空：昨天的快照不当上一张（TSP test_delta_cross_day_reset）', () => {
    const engine = createAshareEngine()
    const one = rule1({ cooldownSeconds: 0 })
    engine.evaluate([one], snap(T0, [lots('A', 10000, 5e8)]))
    const next = T0 + 86_400_000
    expect(
      engine.evaluate(
        [one],
        snap(next, [lots('A', 99999, 5.5e8)], { today: '2026-11-28', sessionStart: next - 30 * MINUTE }),
      ),
    ).toEqual([])
  })

  it('范围：指定标的只看这几只（TSP test_volume_delta_scope_filters）', () => {
    const engine = createAshareEngine()
    const one = rule1({ scope: 'symbols', symbols: ['B'] })
    engine.evaluate([one], snap(T0, [lots('A', 1000, 5e8), lots('B', 1000, 5e8)]))
    expect(
      engine
        .evaluate([one], snap(T0 + 6000, [lots('A', 21000, 5.5e8), lots('B', 21000, 5.5e8)]))
        .map((hit) => hit.symbol),
    ).toEqual(['B'])
  })

  it('规则建在中途：建之前的快照不算上一张（没有放量规则的轮次不记）', () => {
    const engine = createAshareEngine()
    engine.evaluate([], snap(T0, [lots('A', 1000, 5e8)]))
    expect(engine.evaluate([rule1()], snap(T0 + 6000, [lots('A', 99000, 5.5e8)]))).toEqual([])
  })
})

describe('板块异动', () => {
  const board = (changePercent: number, code = 'new_x') => [{ code, name: '某板块', changePercent, leader: '龙头' }]
  const sector = (extra: Record<string, unknown> = {}) =>
    rule({
      type: 'sector',
      targets: [{ code: 'new_x', name: '某板块' }],
      thresholdPct: 1,
      cooldownSeconds: 0,
      ...extra,
    })

  it('涨幅线：边缘触发——第一轮只记状态；从线下到线上才报；一直在线上不重复报（TSP test_index_targets_are_evaluated_independently）', () => {
    const engine = createAshareEngine()
    const one = sector()
    expect(engine.evaluate([one], input({ boards: board(0.8) }))).toEqual([])
    const hits = engine.evaluate([one], input({ at: T0 + 6000, boards: board(1.2) }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ name: '某板块', changePercent: 1.2, severity: 'info' })
    expect(hits[0]!.detail).toMatchObject({
      kind: 'sector',
      trigger: 'changePct',
      direction: 'up',
      value: 1.2,
      leader: '龙头',
    })
    expect(engine.evaluate([one], input({ at: T0 + 12000, boards: board(1.5) }))).toEqual([])
    // 掉下去再冲上来，再报
    engine.evaluate([one], input({ at: T0 + 18000, boards: board(0.5) }))
    expect(engine.evaluate([one], input({ at: T0 + 24000, boards: board(1.1) }))).toHaveLength(1)
  })

  it('第一轮就在线上：不报（服务重启不补报）', () => {
    const engine = createAshareEngine()
    expect(engine.evaluate([sector()], input({ boards: board(3) }))).toEqual([])
  })

  it('跌：下跌方向看负的线', () => {
    const engine = createAshareEngine()
    const one = sector({ direction: 'down' })
    engine.evaluate([one], input({ boards: board(-0.5) }))
    expect(
      engine.evaluate([one], input({ at: T0 + 6000, boards: board(-1.3) })).map((hit) => hit.detail),
    ).toMatchObject([{ direction: 'down', value: -1.3 }])
  })

  it('规则里的板块写的是名字也认：代码对不上就按名字找', () => {
    const engine = createAshareEngine()
    const one = sector({ targets: [{ code: '某板块', name: '某板块' }] })
    engine.evaluate([one], input({ boards: board(0.8) }))
    expect(engine.evaluate([one], input({ at: T0 + 6000, boards: board(1.2) }))).toHaveLength(1)
  })

  it('多个板块各盯各的', () => {
    const engine = createAshareEngine()
    const one = sector({
      targets: [
        { code: 'a', name: 'A' },
        { code: 'b', name: 'B' },
      ],
    })
    const rows = (a: number, b: number) =>
      [...board(a, 'a'), ...board(b, 'b')].map((item) => ({ ...item, name: item.code.toUpperCase() }))
    engine.evaluate([one], input({ boards: rows(0.8, 0.9) }))
    const hits = engine.evaluate([one], input({ at: T0 + 6000, boards: rows(1.2, 0.95) }))
    expect(hits.map((hit) => hit.name)).toEqual(['A'])
  })

  it('异动（窗口涨幅）：窗口不满不报，满了涨够才报（TSP test_concept_snapshot…、test_momentum_rule_triggers_after_complete_window）', () => {
    const engine = createAshareEngine()
    const one = sector({ sectorTrigger: 'momentum', windowMinutes: 5 })
    expect(engine.evaluate([one], input({ at: T0, boards: board(0.2) }))).toEqual([])
    // 4 分钟：窗口还没满
    expect(engine.evaluate([one], input({ at: T0 + 4 * MINUTE, boards: board(1.5) }))).toEqual([])
    // 5 分钟：现在 1.4，五分钟前 0.2，涨了 1.2
    const hits = engine.evaluate([one], input({ at: T0 + 5 * MINUTE, boards: board(1.4) }))
    expect(hits).toHaveLength(1)
    expect(hits[0]!.detail).toMatchObject({ trigger: 'momentum', windowMinutes: 5 })
    expect((hits[0]!.detail as { value: number }).value).toBeCloseTo(1.2)
  })

  it('异动：最近的点离窗口起点太远（超过 90 秒）算没有', () => {
    const engine = createAshareEngine()
    const one = sector({ sectorTrigger: 'momentum', windowMinutes: 5 })
    engine.evaluate([one], input({ at: T0, boards: board(0.2) }))
    expect(engine.evaluate([one], input({ at: T0 + 8 * MINUTE, boards: board(3) }))).toEqual([])
  })

  it('板块表取不到：不判，也不动状态', () => {
    const engine = createAshareEngine()
    const one = sector()
    engine.evaluate([one], input({ boards: board(0.5) }))
    expect(engine.evaluate([one], input({ at: T0 + 6000, boards: null }))).toEqual([])
    expect(engine.evaluate([one], input({ at: T0 + 12000, boards: board(1.2) }))).toHaveLength(1)
  })
})

describe('盘中异动', () => {
  const change = (type: string, symbol: string, time: number): ChangeRow => ({
    time,
    symbol,
    name: `名${symbol}`,
    type,
    price: 10,
    changePercent: 5,
  })
  const events = (...types: string[]) => rule({ type: 'abnormal', scope: 'all', events: types, cooldownSeconds: 0 })

  it('规则生效之后新出现的异动才报；已有的行不补报；同一行不重复报', () => {
    const engine = createAshareEngine()
    const one = events('limit_up_seal')
    const old = change('limit_up_seal', 'A', T0 - 5 * MINUTE)
    expect(engine.evaluate([one], input({ changes: [old] }))).toEqual([])
    const fresh = change('limit_up_seal', 'B', T0 + 1000)
    const hits = engine.evaluate([one], input({ at: T0 + 2000, changes: [old, fresh] }))
    expect(hits.map((hit) => [hit.symbol, hit.type])).toEqual([['B', 'limit_up_seal']])
    expect(engine.evaluate([one], input({ at: T0 + 3000, changes: [old, fresh] }))).toEqual([])
  })

  it('规则建在引擎起来之后：只认建的那一刻之后的行', () => {
    const engine = createAshareEngine()
    engine.evaluate([], input({ changes: [] }))
    const early = change('limit_up_seal', 'A', T0 + 1000)
    const late = change('limit_up_seal', 'B', T0 + 5000)
    const one = rule({ type: 'abnormal', scope: 'all', events: ['limit_up_seal'], cooldownSeconds: 0 }, T0 + 3000)
    expect(engine.evaluate([one], input({ at: T0 + 6000, changes: [early, late] })).map((hit) => hit.symbol)).toEqual([
      'B',
    ])
  })

  it('只报选中的类型；同一只票的不同类型各算各的', () => {
    const engine = createAshareEngine()
    const one = events('limit_up_open', 'rocket_launch')
    engine.evaluate([one], input({ changes: [] }))
    const hits = engine.evaluate(
      [one],
      input({
        at: T0 + 2000,
        changes: [
          change('limit_up_open', 'A', T0 + 1000),
          change('rocket_launch', 'A', T0 + 1000),
          change('large_buy', 'A', T0 + 1000),
        ],
      }),
    )
    expect(hits.map((hit) => hit.type).sort()).toEqual(['limit_up_open', 'rocket_launch'])
  })

  it('回封：先炸板、后又封回，第二件事是「回封」，不再是普通封板', () => {
    const engine = createAshareEngine()
    const seal = events('limit_up_seal')
    const reseal = events('resealed')
    engine.evaluate([seal, reseal], input({ changes: [] }))
    const rows = [
      change('limit_up_seal', 'A', T0 + 1000),
      change('limit_up_open', 'A', T0 + 2000),
      change('limit_up_seal', 'A', T0 + 3000),
      change('limit_up_seal', 'B', T0 + 3000),
    ]
    const hits = engine.evaluate([seal, reseal], input({ at: T0 + 4000, changes: rows }))
    expect(hits.filter((hit) => hit.ruleId === reseal.id).map((hit) => hit.symbol)).toEqual(['A'])
    expect(
      hits
        .filter((hit) => hit.ruleId === seal.id)
        .map((hit) => hit.symbol)
        .sort(),
    ).toEqual(['A', 'A', 'B']) // 回封也是一次封涨停板：挂了「封涨停板」的规则照样报它
    // 两类都挂的规则：一次回封只报一条，写成回封。
    const both = events('limit_up_seal', 'resealed')
    const again = createAshareEngine()
    again.evaluate([both], input({ changes: [] }))
    expect(
      again
        .evaluate([both], input({ at: T0 + 4000, changes: rows }))
        .map((hit) => `${hit.symbol}:${hit.type}`)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['A:limit_up_seal', 'A:resealed', 'B:limit_up_seal'])
  })

  it('范围：分组外的票不报；板块成分取不到不判', () => {
    const engine = createAshareEngine()
    const group = rule({
      type: 'abnormal',
      scope: 'watchlist_group',
      group: { id: 'g', name: 'g' },
      symbols: ['A'],
      events: ['limit_up_seal'],
      cooldownSeconds: 0,
    })
    engine.evaluate([group], input({ changes: [] }))
    const rows = [change('limit_up_seal', 'A', T0 + 1000), change('limit_up_seal', 'B', T0 + 1000)]
    expect(engine.evaluate([group], input({ at: T0 + 2000, changes: rows })).map((hit) => hit.symbol)).toEqual(['A'])
  })
})

describe('日期提醒', () => {
  const dated = (extra: Record<string, unknown> = {}) =>
    rule({ type: 'date', symbols: ['600519'], remindDate: '2026-11-30', leadDays: 3, ...extra })

  it('窗口内命中，写明还有几天（TSP test_date_engine_fires_in_window）', () => {
    const engine = createAshareEngine()
    const hits = engine.evaluate([dated()], input({ today: '2026-11-28' }))
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ symbol: '600519', type: 'date_reminder', price: null, changePercent: null })
    expect(hits[0]!.detail).toEqual({ kind: 'date', remindDate: '2026-11-30', remainDays: 2, symbols: ['600519'] })
  })

  it('窗口外、过期、停用都不报；不看行情是否取到', () => {
    const engine = createAshareEngine()
    expect(engine.evaluate([dated()], input({ today: '2026-11-26', rows: null }))).toEqual([])
    expect(engine.evaluate([dated()], input({ today: '2026-12-01' }))).toEqual([])
    expect(engine.evaluate([dated({ enabled: false })], input({ today: '2026-11-28' }))).toEqual([])
    expect(engine.evaluate([dated()], input({ today: '2026-11-28', rows: null }))).toHaveLength(1)
  })

  it('每天最多一次，隔天窗口内再提醒一次（TSP test_date_engine_once_per_day）', () => {
    const engine = createAshareEngine()
    const one = dated()
    expect(engine.evaluate([one], input({ today: '2026-11-28' }))).toHaveLength(1)
    expect(engine.evaluate([one], input({ today: '2026-11-28', at: T0 + MINUTE }))).toEqual([])
    expect(engine.evaluate([one], input({ today: '2026-11-29', at: T0 + 86_400_000 }))).toHaveLength(1)
  })

  it('多只标的不指定一只', () => {
    const engine = createAshareEngine()
    const hits = engine.evaluate([dated({ symbols: ['A', 'B'] })], input({ today: '2026-11-30' }))
    expect(hits[0]!.symbol).toBe('')
  })
})
