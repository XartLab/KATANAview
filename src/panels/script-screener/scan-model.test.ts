// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  alertOf,
  applyRanges,
  beijingClock,
  clockOf,
  defaultScoreOutput,
  expiredHits,
  freezeCells,
  rowCell,
  settleScan,
  ledgerKeyOf,
  mergeHits,
  NO_SCORE,
  rankHits,
  readTop,
  scanDay,
  scoreDigits,
  scoreOutput,
  basicCell,
  BASIC_FIELDS,
  changePercent,
  chunk,
  columnValue,
  filterScan,
  formatCnAmount,
  groupFailures,
  parseRanges,
  parseScanConditions,
  passes,
  readAsOf,
  sharesOf,
  type RangeFilter,
  type ShareData,
  type ScanCondition,
  type ScanHit,
} from './scan-model'

const last = {
  open: 10,
  high: 11,
  low: 9,
  close: 10.5,
  volume: 1000,
  prevClose: 10 as number | null,
  amount: 2.5e8 as number | null,
}
const row = (values: (number | null)[], previous: (number | null)[], over: Partial<ScanHit> = {}): ScanHit => ({
  symbol: 'X',
  name: null,
  time: 0,
  values,
  previous,
  last,
  ...over,
})

describe('脚本扫描的条件', () => {
  it('高于、低于比这一根；上穿、下穿要前一根在另一边', () => {
    const value = (op: ScanCondition['op'], target: number): ScanCondition => ({
      output: 0,
      op,
      target: { kind: 'value', value: target },
    })
    expect(passes(row([11], [9]), value('above', 10))).toBe(true)
    expect(passes(row([11], [9]), value('below', 10))).toBe(false)
    expect(passes(row([11], [9]), value('crossUp', 10))).toBe(true)
    expect(passes(row([11], [10.5]), value('crossUp', 10))).toBe(false)
    expect(passes(row([9], [10]), value('crossDown', 10))).toBe(true)
    expect(passes(row([null], [10]), value('above', 1))).toBe(false)
  })

  it('比另一个输出：快线上穿慢线（两条线前一根、这一根都看）', () => {
    const cross: ScanCondition = { output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } }
    expect(passes(row([12, 11], [10, 10.5]), cross)).toBe(true)
    expect(passes(row([12, 11], [11, 10.5]), cross)).toBe(false)
    expect(passes(row([12, null], [10, 10.5]), cross)).toBe(false)
  })

  it('全部条件都满足才留；取不到数据的行另交', () => {
    const { hits, failed } = filterScan(
      [row([5], [4]), row([15], [14]), { symbol: 'Y', name: null, error: 'no_bars' }],
      [{ output: 0, op: 'above', target: { kind: 'value', value: 10 } }],
    )
    expect(hits.map((hit) => hit.values[0])).toEqual([15])
    expect(failed).toEqual([{ symbol: 'Y', name: null, error: 'no_bars' }])
  })

  it('设置里的 JSON：坏的项丢掉', () => {
    const text = JSON.stringify([
      { output: 0, op: 'above', target: { kind: 'value', value: 1 } },
      { output: -1, op: 'above', target: { kind: 'value', value: 1 } },
      { output: 0, op: 'nope', target: { kind: 'value', value: 1 } },
      { output: 1, op: 'crossUp', target: { kind: 'output', index: 0 } },
    ])
    expect(parseScanConditions(text)).toHaveLength(2)
    expect(parseScanConditions('{')).toEqual([])
  })

  it('比数值的条件能挂成价位告警，比输出的不能', () => {
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'value', value: 3 } })).toEqual({
      condition: 'above',
      price: 3,
    })
    expect(alertOf({ output: 0, op: 'crossUp', target: { kind: 'output', index: 1 } })).toBeNull()
  })
})

describe('A 股扫描的读数与范围', () => {
  it('涨跌幅按前收算，前收不知道是 null；成交额写成万 / 亿', () => {
    expect(changePercent({ close: 11, prevClose: 10 })).toBeCloseTo(10)
    expect(changePercent({ close: 11, prevClose: null })).toBeNull()
    expect(changePercent({ close: 11, prevClose: 0 })).toBeNull()
    expect(formatCnAmount(2.5e8)).toBe('2.50亿')
    expect(formatCnAmount(12_345_678)).toBe('1234.57万')
    expect(formatCnAmount(900)).toBe('900')
    expect(formatCnAmount(null)).toBe('—')
  })

  it('数值范围：两端含；缺值的行设了范围就不留；成交额按亿', () => {
    const rows = [
      row([1], [0], { symbol: 'A', last: { ...last, close: 5, amount: 1e8 } }),
      row([2], [0], { symbol: 'B', last: { ...last, close: 15, amount: null } }),
      row([null], [0], { symbol: 'C', last: { ...last, close: 25, amount: 5e8 } }),
    ]
    const ids = (ranges: Parameters<typeof applyRanges>[1]) => applyRanges(rows, ranges).map((hit) => hit.symbol)
    expect(ids([{ column: 'close', min: 5, max: 15 }])).toEqual(['A', 'B'])
    expect(ids([{ column: 'amount', min: 1, max: null }])).toEqual(['A', 'C'])
    expect(ids([{ column: 'out0', min: 0, max: null }])).toEqual(['A', 'B'])
    expect(ids([{ column: 'close', min: null, max: null }])).toEqual(['A', 'B', 'C'])
    expect(columnValue(rows[0], 'amount')).toBe(1)
  })

  it('范围从设置里读：坏的与重复的列丢掉', () => {
    const text = JSON.stringify([
      { column: 'close', min: 1, max: 'x' },
      { column: 'close', min: 2, max: 3 },
      { column: 'bogus', min: 1, max: 2 },
      { column: 'out2', min: null, max: 4 },
    ])
    expect(parseRanges(text)).toEqual([
      { column: 'close', min: 1, max: null },
      { column: 'out2', min: null, max: 4 },
    ])
    expect(parseRanges('{')).toEqual([])
  })

  it('历史日期：空是最新，格式或日历不对是不行（不悄悄当最新去扫）', () => {
    expect(readAsOf('')).toEqual({ ok: true, asOf: null })
    expect(readAsOf('2026-11-20')).toEqual({ ok: true, asOf: '2026-11-20' })
    expect(readAsOf('2026-02-30')).toEqual({ ok: false })
    expect(readAsOf('2026-13-01')).toEqual({ ok: false })
    expect(readAsOf('2026-00-10')).toEqual({ ok: false })
    expect(readAsOf('20261120')).toEqual({ ok: false })
  })

  it('分批与失败分组', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunk([], 2)).toEqual([])
    const groups = groupFailures([
      { symbol: 'A', name: '甲', error: 'no_bar_on_date' },
      { symbol: 'B', name: null, error: 'no_bar_on_date' },
      { symbol: 'C', name: null, error: 'no_bars' },
    ])
    expect(groups.map((group) => [group.code, group.items])).toEqual([
      ['no_bar_on_date', ['A 甲', 'B']],
      ['no_bars', ['C']],
    ])
  })
})

describe('基础过滤的字段（#2846）', () => {
  const day = Date.parse('2026-12-14T00:00:00Z')
  const basics = { momentum5: 0.052, momentum20: -0.1, volumeRatio5: 1.8, rsi14: 28.5, limitStreak: 2 }
  const ready: ShareData = {
    status: 'ready',
    day: '2026-12-14',
    byRef: sharesOf([
      { symbol: 'A', last: 20, marketCap: 2e10, floatMarketCap: 1e10, turnoverRate: 3.2 },
      { symbol: 'B', last: 0, marketCap: 2e10, floatMarketCap: null, turnoverRate: null },
    ]),
  }
  const hit = (symbol: string, over: Partial<ScanHit> = {}) =>
    row([], [], { symbol, time: day, last: { ...last, close: 21 }, basics, ...over })

  it('涨幅换成百分数；市值 = 这根收盘 × 由快照推的股本（亿）；换手率取快照的', () => {
    const a = hit('A')
    expect(basicCell(a, 'momentum5', ready)).toEqual({ value: expect.closeTo(5.2, 12) })
    expect(basicCell(a, 'momentum20', ready).value).toBeCloseTo(-10, 12)
    expect(basicCell(a, 'limitStreak', ready)).toEqual({ value: 2 })
    // 股本 1e9 股，收盘 21 → 210 亿；流通 5e8 股 → 105 亿。
    expect(basicCell(a, 'marketCap', ready).value).toBeCloseTo(210, 9)
    expect(basicCell(a, 'floatCap', ready).value).toBeCloseTo(105, 9)
    expect(basicCell(a, 'turnover', ready)).toEqual({ value: 3.2 })
  })

  it('缺数据写原因，不当 0', () => {
    expect(basicCell(hit('A', { basics: undefined }), 'rsi14', ready)).toEqual({ value: null, why: 'notDaily' })
    expect(basicCell(hit('A', { basics: { ...basics, rsi14: null } }), 'rsi14', ready).why).toBe('short')
    expect(basicCell(hit('A', { basics: { ...basics, limitStreak: null } }), 'limitStreak', ready).why).toBe(
      'notAshare',
    )
    expect(basicCell(hit('A'), 'marketCap', { status: 'pending' }).why).toBe('snapshotPending')
    expect(basicCell(hit('A'), 'marketCap', { status: 'missing', reason: 'x' }).why).toBe('snapshotMissing')
    expect(basicCell(hit('Z'), 'marketCap', ready).why).toBe('notInSnapshot')
    // 快照最新价是 0：推不出股本。
    expect(basicCell(hit('B'), 'marketCap', ready).why).toBe('notInSnapshot')
    // 看的是前一个交易日：快照的换手率不是那天的。
    expect(basicCell(hit('A', { time: day - 86_400_000 }), 'turnover', ready).why).toBe('otherDay')
  })

  it('范围按新字段过滤（量比 > 1.5 且 RSI14 < 30），缺值的行不留；存档认得新字段', () => {
    const rows = [
      hit('A'),
      hit('B', { basics: { ...basics, volumeRatio5: 1.2 } }),
      hit('C', { basics: { ...basics, rsi14: null } }),
    ]
    const ids = applyRanges(
      rows,
      [
        { column: 'volumeRatio', min: 1.5, max: null },
        { column: 'rsi14', min: null, max: 30 },
      ],
      ready,
    ).map((item) => item.symbol)
    expect(ids).toEqual(['A'])
    const text = JSON.stringify(BASIC_FIELDS.map((column) => ({ column, min: 1, max: null })))
    expect(parseRanges(text).map((range) => range.column)).toEqual([...BASIC_FIELDS])
  })
})

// 评分、只看前 N 只、今日失效行（#3068，TSP S07）。
describe('评分排序与截断', () => {
  const scored = (symbol: string, score: number | null) => row([1, score], [1, score], { symbol })

  it('默认评分列认 score 或「评分」（不分大小写、去空白）；存的输出名找不到退回自动；NO_SCORE 不评分', () => {
    expect(defaultScoreOutput(['Fast', ' Score ', 'score'])).toBe(1)
    expect(defaultScoreOutput(['动量', '评分'])).toBe(1)
    expect(defaultScoreOutput(['Fast', 'Slow'])).toBeNull()
    expect(scoreOutput('', ['Fast', 'score'])).toBe(1)
    expect(scoreOutput('Fast', ['Fast', 'score'])).toBe(0)
    expect(scoreOutput('Gone', ['Fast', 'score'])).toBe(1)
    expect(scoreOutput(NO_SCORE, ['Fast', 'score'])).toBeNull()
  })

  it('按评分降序，缺值排最后，同分按代码', () => {
    const rows = [scored('D', null), scored('A', 3), scored('C', 7), scored('B', 7), scored('E', Number.NaN)]
    expect(rankHits(rows, 1, null).rows.map((item) => item.symbol)).toEqual(['B', 'C', 'A', 'D', 'E'])
  })

  it('只看前 N 只：按评分取前 N，写明共几只；N 不小于命中数不算截', () => {
    const rows = [scored('A', 1), scored('B', 5), scored('C', 3), scored('D', null)]
    const ranked = rankHits(rows, 1, 2)
    expect(ranked.rows.map((item) => item.symbol)).toEqual(['B', 'C'])
    expect(ranked).toMatchObject({ total: 4, cut: true })
    expect(rankHits(rows, 1, 4).cut).toBe(false)
  })

  it('没有评分列：按代码排，不截', () => {
    const ranked = rankHits([scored('C', 1), scored('A', 9), scored('B', 5)], null, 1)
    expect(ranked.rows.map((item) => item.symbol)).toEqual(['A', 'B', 'C'])
    expect(ranked.cut).toBe(false)
  })

  it('前 N 只的设置：正整数，空、0、负数、写不成数是不截', () => {
    expect(readTop('20')).toBe(20)
    expect(readTop('2.6')).toBe(3)
    expect(readTop('')).toBeNull()
    expect(readTop('0')).toBeNull()
    expect(readTop('-3')).toBeNull()
    expect(readTop('abc')).toBeNull()
    expect(readTop(undefined)).toBeNull()
  })
})

describe('今日失效行的累计', () => {
  const at = (clock: string) => Date.parse(`2026-12-24T${clock}:00+08:00`)
  const hitRow = (symbol: string, close: number) => row([1], [1], { symbol, last: { ...last, close } })
  const scan = (
    clock: string,
    hits: ScanHit[],
    scanned: string[],
    over: Partial<{ key: string; day: string }> = {},
  ) => ({
    key: 'k',
    day: '2026-12-24',
    at: at(clock),
    hits,
    scanned: new Set(scanned),
    ...over,
  })
  const ALL = ['A', 'B', 'C']

  it('前面命中、这次扫到却不命中：记下从哪一次起失效，留着最后一次命中时的读数', () => {
    let ledger = mergeHits(null, scan('09:35', [hitRow('A', 10), hitRow('B', 20)], ALL))
    ledger = mergeHits(ledger, scan('10:05', [hitRow('A', 11), hitRow('B', 21)], ALL))
    ledger = mergeHits(ledger, scan('10:32', [hitRow('A', 12)], ALL))
    ledger = mergeHits(ledger, scan('11:00', [hitRow('A', 13)], ALL))
    const expired = expiredHits(ledger, new Set(['A']))
    expect(expired.map((item) => item.last.symbol)).toEqual(['B'])
    expect(beijingClock(expired[0].missedAt)).toBe('10:32')
    expect(beijingClock(expired[0].lastHitAt)).toBe('10:05')
    expect(expired[0].last.last.close).toBe(21)
  })

  it('同票重新命中后不再算失效；之后再落空按新的时刻记', () => {
    let ledger = mergeHits(null, scan('09:35', [hitRow('A', 10), hitRow('B', 20)], ALL))
    ledger = mergeHits(ledger, scan('10:00', [hitRow('A', 10)], ALL))
    expect(expiredHits(ledger, new Set(['A'])).map((item) => item.last.symbol)).toEqual(['B'])
    ledger = mergeHits(ledger, scan('10:30', [hitRow('A', 10), hitRow('B', 22)], ALL))
    expect(expiredHits(ledger, new Set(['A', 'B']))).toEqual([])
    expect(expiredHits(ledger, new Set(['A']))).toEqual([])
    ledger = mergeHits(ledger, scan('11:00', [hitRow('A', 10)], ALL))
    const expired = expiredHits(ledger, new Set(['A']))
    expect(expired.map((item) => [item.last.symbol, beijingClock(item.missedAt), item.last.last.close])).toEqual([
      ['B', '11:00', 22],
    ])
  })

  it('这一次没扫到的（取消、取数失败）不当成不命中', () => {
    let ledger = mergeHits(null, scan('09:35', [hitRow('A', 10), hitRow('B', 20)], ALL))
    ledger = mergeHits(ledger, scan('10:00', [hitRow('A', 10)], ['A']))
    expect(expiredHits(ledger, new Set(['A']))).toEqual([])
  })

  it('现在的命中里有的（条件放宽了）不算失效', () => {
    let ledger = mergeHits(null, scan('09:35', [hitRow('A', 10), hitRow('B', 20)], ALL))
    ledger = mergeHits(ledger, scan('10:00', [hitRow('A', 10)], ALL))
    expect(expiredHits(ledger, new Set(['A', 'B']))).toEqual([])
  })

  it('换交易日、换脚本或范围（key）：从空的开始', () => {
    const first = mergeHits(null, scan('14:55', [hitRow('A', 10), hitRow('B', 20)], ALL))
    const nextDay = mergeHits(first, scan('09:35', [hitRow('A', 10)], ALL, { day: '2026-12-25' }))
    expect(expiredHits(nextDay, new Set(['A']))).toEqual([])
    expect([...nextDay.records.keys()]).toEqual(['A'])
    const otherScript = mergeHits(first, scan('15:00', [hitRow('A', 10)], ALL, { key: 'other' }))
    expect(expiredHits(otherScript, new Set(['A']))).toEqual([])
  })

  it('几次落空的按时刻新的在前，同一时刻按代码', () => {
    let ledger = mergeHits(null, scan('09:35', [hitRow('C', 1), hitRow('B', 1), hitRow('A', 1)], ALL))
    ledger = mergeHits(ledger, scan('10:00', [hitRow('A', 1)], ALL))
    ledger = mergeHits(ledger, scan('10:30', [], ALL))
    expect(expiredHits(ledger, new Set()).map((item) => `${item.last.symbol}@${beijingClock(item.missedAt)}`)).toEqual([
      'A@10:30',
      'B@10:00',
      'C@10:00',
    ])
  })

  it('交易日：日线用服务定的交易日，分钟线用扫描时刻的北京日期', () => {
    expect(scanDay('2025-10-09', at('10:00'))).toBe('2025-10-09')
    expect(scanDay(null, Date.parse('2026-12-24T23:30:00Z'))).toBe('2026-12-25')
  })
})

describe('评分列的小数位', () => {
  it('整列一个位数：有不小于 1 的写 2 位，全在 1 以内写 4 位；缺值不算', () => {
    expect(scoreDigits([17.9, -0.08, null])).toBe(2)
    expect(scoreDigits([0.12, -0.5, undefined, Number.NaN])).toBe(4)
    expect(scoreDigits([null])).toBe(2)
  })
})

describe('失效行的时刻写法', () => {
  it('平常写 HH:MM；同一分钟里有两次不同的扫描时，这两次写到秒', () => {
    const at = (clock: string) => Date.parse(`2026-12-24T${clock}+08:00`)
    const clock = clockOf([at('10:32:05'), at('10:32:40'), at('11:00:10'), at('11:00:10')])
    expect(clock(at('10:32:05'))).toBe('10:32:05')
    expect(clock(at('10:32:40'))).toBe('10:32:40')
    expect(clock(at('11:00:10'))).toBe('11:00')
  })
})

describe('命中累计的口径', () => {
  const base = {
    source: 's',
    scope: 'all' as const,
    members: 'stock',
    interval: 'D',
    conditions: [] as ScanCondition[],
    ranges: [
      { column: 'change', min: 0, max: null },
      { column: 'close', min: null, max: 10 },
    ] as RangeFilter[],
  }
  it('范围只看设了的、不管次序；条件、范围、脚本、周期变了就是另一份', () => {
    const key = ledgerKeyOf(base)
    expect(
      ledgerKeyOf({
        ...base,
        ranges: [...base.ranges].reverse().concat([{ column: 'rsi14', min: null, max: null }]),
      }),
    ).toBe(key)
    expect(ledgerKeyOf({ ...base, ranges: [{ column: 'change', min: 1, max: null }] })).not.toBe(key)
    const condition: ScanCondition = { output: 0, op: 'above', target: { kind: 'value', value: 1 } }
    expect(ledgerKeyOf({ ...base, conditions: [condition] })).not.toBe(key)
    expect(ledgerKeyOf({ ...base, source: 't' })).not.toBe(key)
    expect(ledgerKeyOf({ ...base, interval: 'M5' })).not.toBe(key)
    expect(ledgerKeyOf({ ...base, members: 'fund' })).not.toBe(key)
  })
})

// #3074 评审：首次扫描时快照还没取到；失效行的快照派生读数要冻结在命中那一刻。
describe('快照与命中累计', () => {
  const day = Date.UTC(2026, 11, 24)
  const hitAt = (symbol: string, close: number) => row([1], [1], { symbol, time: day, last: { ...last, close } })
  const ready = (total: number, turnoverRate: number): ShareData => ({
    status: 'ready',
    byRef: new Map([
      ['A', { total, float: total / 2, turnoverRate }],
      ['B', { total, float: total / 2, turnoverRate }],
    ]),
    day: '2026-12-24',
  })
  const capRange = [{ column: 'marketCap' as const, min: 0, max: null }]
  const pending = (at: number, rows: ScanHit[]) => ({
    key: 'k',
    day: '2026-12-24',
    at,
    rows,
    conditions: [] as ScanCondition[],
    ranges: capRange,
  })

  it('快照还在取：先不判（null）；取到后按它判命中，首次扫描的命中也进累计', () => {
    const first = pending(1, [hitAt('A', 10), hitAt('B', 20)])
    expect(settleScan(first, { status: 'pending' })).toBeNull()
    const settled = settleScan(first, ready(1e8, 1.5))!
    expect(settled.hits.map((item) => item.symbol)).toEqual(['A', 'B'])
    // 第二次扫描 B 跌到 12 元、总市值 12 亿 < 15 亿：扫到了、没命中，成了失效行。
    const tight = [{ column: 'marketCap' as const, min: 15, max: null }]
    let ledger = mergeHits(null, settleScan({ ...first, ranges: tight }, ready(1e8, 1.5))!)
    expect([...ledger.records.keys()]).toEqual(['B'])
    ledger = mergeHits(
      ledger,
      settleScan({ ...pending(2, [hitAt('A', 10), hitAt('B', 12)]), ranges: tight }, ready(1e8, 1.5))!,
    )
    expect(expiredHits(ledger, new Set()).map((item) => item.last.symbol)).toEqual(['B'])
  })

  it('下一次扫描开始时快照还没着落：照样记命中，但范围设在快照列上时不记落空', () => {
    const forced = settleScan(pending(1, [hitAt('A', 10)]), { status: 'pending' }, true)!
    expect(forced.hits).toEqual([])
    expect([...forced.scanned]).toEqual([])
    const noSnapshotRange = settleScan({ ...pending(1, [hitAt('A', 10)]), ranges: [] }, { status: 'pending' }, true)!
    expect(noSnapshotRange.hits.map((item) => item.symbol)).toEqual(['A'])
  })

  it('失效行的换手率、市值是命中那一刻的：快照之后刷新了也不变', () => {
    const tight = [{ column: 'marketCap' as const, min: 15, max: null }]
    let ledger = mergeHits(
      null,
      settleScan({ ...pending(1, [hitAt('A', 30), hitAt('B', 20)]), ranges: tight }, ready(1e8, 1.5))!,
    )
    ledger = mergeHits(
      ledger,
      settleScan({ ...pending(2, [hitAt('A', 30), hitAt('B', 12)]), ranges: tight }, ready(1e8, 1.5))!,
    )
    const [gone] = expiredHits(ledger, new Set(['A']))
    expect(gone.last.symbol).toBe('B')
    const later = ready(3e8, 9.9)
    // 冻结的：B 命中时 20 元 × 1 亿股 = 20 亿，换手率 1.5%。
    expect(rowCell(gone.last, 'marketCap', later, gone.frozen).value).toBeCloseTo(20)
    expect(rowCell(gone.last, 'turnover', later, gone.frozen).value).toBe(1.5)
    expect(rowCell(gone.last, 'floatCap', later, gone.frozen).value).toBeCloseTo(10)
    // 别的字段照常算；不给冻结读数时按现在的快照。
    expect(rowCell(gone.last, 'close', later, gone.frozen).value).toBe(20)
    expect(rowCell(gone.last, 'marketCap', later).value).toBeCloseTo(60)
    expect(freezeCells(gone.last, { status: 'pending' }).turnover.why).toBe('snapshotPending')
  })
})
