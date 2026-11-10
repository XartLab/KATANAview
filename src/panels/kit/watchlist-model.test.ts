// SPDX-License-Identifier: AGPL-3.0-only
import { type Quote24h } from '@katanaview/market'
import { loadSimDirectory } from '@katanaview/market/sim'
import '../../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import {
  EMPTY_SELECTION,
  aggregateRows,
  changeAmount,
  formatChangeAmount,
  nextStat,
  summarize,
  MARKET_LETTER,
  clickSelection,
  cursorAfterRemove,
  dropPlace,
  filterRows,
  groupRows,
  formatAmount,
  formatChange,
  formatFunding,
  formatPrice,
  moveCursor,
  nextSort,
  priceMoves,
  sortRows,
  watchRow,
  type WatchRow,
} from './watchlist-model'
import type { Watchlist, WatchlistItem } from './watchlists'

const NOW = Date.UTC(2026, 9, 8, 3)
const { instruments, quotes } = loadSimDirectory({ now: () => NOW })
const byRef = new Map(instruments.map((item) => [item.ref, item]))
const rowOf = (ref: string, data: Partial<Quote24h> | null = quotes.get(ref) ?? null) =>
  watchRow(ref, byRef.get(ref), data && { last: 1, changePercent: 0, quoteVolume: 0, ...data })
const refs = (rows: readonly WatchRow[]) => rows.map((row) => row.ref)

describe('自选面板的模型', () => {
  it('一行：目录里有的带名字、类型、精度；没有的只有代码与交易所', () => {
    expect(rowOf('SIM1USDT-PERP.SIM')).toMatchObject({
      code: 'SIM1USDT.P',
      base: 'SIM1',
      quote: 'USDT',
      venue: 'SIM',
      product: 'perp',
      category: 'crypto',
      precision: 1,
    })
    expect(watchRow('BTCUSDT-PERP.BINANCE', undefined, null)).toEqual({
      ref: 'BTCUSDT-PERP.BINANCE',
      code: 'BTCUSDT.P',
      base: null,
      quote: null,
      venue: 'BINANCE',
      product: null,
      category: null,
      precision: null,
      data: null,
    })
    expect(MARKET_LETTER.future).toBe('D')
  })

  it('筛选：名字里含的字不分大小写；资产类、交易所、市场类型', () => {
    const rows = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM'].map((ref) => rowOf(ref))
    const all = { text: '', assetClass: 'all', venue: 'all', product: 'all' }
    expect(refs(filterRows(rows, { ...all, text: 'sim3' }))).toEqual(['SIM3USDT.SIM'])
    expect(refs(filterRows(rows, { ...all, product: 'spot' }))).toEqual(['SIM3USDT.SIM', 'SIM4USDT.SIM'])
    expect(filterRows(rows, { ...all, assetClass: 'stocks' })).toEqual([])
    expect(filterRows(rows, { ...all, venue: 'BINANCE' })).toEqual([])
  })

  it('排序：数字从大到小、名字从 A 到 Z；没有值的总在最后；值一样的保持原来的顺序', () => {
    const rows = [
      rowOf('A.SIM', { changePercent: 1 }),
      rowOf('B.SIM', null),
      rowOf('C.SIM', { changePercent: 5 }),
      rowOf('D.SIM', { changePercent: 1 }),
    ]
    expect(refs(sortRows(rows, { column: 'change', descending: true }))).toEqual(['C.SIM', 'A.SIM', 'D.SIM', 'B.SIM'])
    expect(refs(sortRows(rows, { column: 'change', descending: false }))).toEqual(['A.SIM', 'D.SIM', 'C.SIM', 'B.SIM'])
    expect(refs(sortRows(rows, { column: 'symbol', descending: true }))).toEqual(['D.SIM', 'C.SIM', 'B.SIM', 'A.SIM'])
    expect(refs(sortRows(rows, { column: 'funding', descending: true }))).toEqual(refs(rows))
    expect(refs(sortRows(rows, { column: 'nope', descending: true }))).toEqual(refs(rows))
    expect(refs(sortRows(rows, null))).toEqual(refs(rows))
  })

  it('点列头：先排、再反过来、第三下回到加进来的顺序；名字先从 A 到 Z', () => {
    expect(nextSort(null, 'price')).toEqual({ column: 'price', descending: true })
    expect(nextSort({ column: 'price', descending: true }, 'price')).toEqual({ column: 'price', descending: false })
    expect(nextSort({ column: 'price', descending: false }, 'price')).toBeNull()
    expect(nextSort({ column: 'price', descending: false }, 'symbol')).toEqual({ column: 'symbol', descending: false })
    expect(nextSort({ column: 'symbol', descending: false }, 'symbol')).toEqual({ column: 'symbol', descending: true })
    expect(nextSort({ column: 'symbol', descending: true }, 'symbol')).toBeNull()
  })

  it('多选：单击只选这一行；Ctrl 加减一行；Shift 从起点选到这一行（按显示的顺序）', () => {
    const order = ['a', 'b', 'c', 'd']
    const one = clickSelection(order, EMPTY_SELECTION, 'b', { range: false, toggle: false })
    expect(one).toEqual({ selected: new Set(['b']), anchor: 'b', cursor: 'b' })
    const added = clickSelection(order, one, 'd', { range: false, toggle: true })
    expect([...added.selected]).toEqual(['b', 'd'])
    expect([...clickSelection(order, added, 'd', { range: false, toggle: true }).selected]).toEqual(['b'])
    const range = clickSelection(order, one, 'd', { range: true, toggle: false })
    expect(range).toEqual({ selected: new Set(['b', 'c', 'd']), anchor: 'b', cursor: 'd' })
    expect([...clickSelection(order, range, 'a', { range: true, toggle: false }).selected]).toEqual(['a', 'b'])
    // 还没点过（键盘所在的那一行是图上开着的）：Shift 点选从那一行起。
    expect([
      ...clickSelection(order, { ...EMPTY_SELECTION, cursor: 'b' }, 'd', { range: true, toggle: false }).selected,
    ]).toEqual(['b', 'c', 'd'])
    // 起点已经不在显示的行里（筛掉了）：Shift 点选就是单选。
    expect([...clickSelection(['c', 'd'], range, 'd', { range: true, toggle: false }).selected]).toEqual(['d'])
  })

  it('键盘：上下一行、到头到尾；没有所在行时往下从第一行、往上从最后一行开始', () => {
    const order = ['a', 'b', 'c']
    expect(moveCursor(order, 'b', 'down')).toBe('c')
    expect(moveCursor(order, 'c', 'down')).toBe('c')
    expect(moveCursor(order, 'a', 'up')).toBe('a')
    expect(moveCursor(order, null, 'down')).toBe('a')
    expect(moveCursor(order, 'gone', 'up')).toBe('c')
    expect(moveCursor(order, 'b', 'last')).toBe('c')
    expect(moveCursor([], 'a', 'first')).toBeNull()
  })

  it('去掉几行之后落在它们后面的第一行，没有就是前面的最后一行', () => {
    expect(cursorAfterRemove(['a', 'b', 'c', 'd'], new Set(['b', 'c']))).toBe('d')
    expect(cursorAfterRemove(['a', 'b', 'c'], new Set(['b', 'c']))).toBe('a')
    expect(cursorAfterRemove(['a'], new Set(['a']))).toBeNull()
  })

  it('价格闪烁：变了的行，涨是 true、跌是 false；第一次见到的、没价格的不闪', () => {
    const rows = [rowOf('a', { last: 10 }), rowOf('b', { last: 5 }), rowOf('c', { last: 7 }), rowOf('d', null)]
    expect(
      priceMoves(
        new Map([
          ['a', 9],
          ['b', 6],
          ['c', 7],
          ['d', 1],
        ]),
        rows,
      ),
    ).toEqual(
      new Map([
        ['a', true],
        ['b', false],
      ]),
    )
  })

  it('写法：价格按品种精度加千分位；涨跌带正负号；成交额缩写不带货币符号；资金费率四位小数；没有的是「—」', () => {
    expect(formatPrice(93646.5, 1)).toBe('93,646.5')
    expect(formatPrice(0.42123456, null)).toBe('0.421235')
    expect(formatPrice(undefined, 2)).toBe('—')
    expect([formatChange(1.4), formatChange(-0.394), formatChange(0)]).toEqual(['+1.40%', '-0.39%', '0.00%'])
    expect(formatAmount(13_520_000_000)).toBe('13.5B')
    expect(formatFunding(0.0001)).toBe('+0.0100%')
    expect([formatChange(undefined), formatAmount(undefined), formatFunding(undefined)]).toEqual(['—', '—', '—'])
  })
})

describe('自选的 Σ 汇总与合并行', () => {
  const rows = [
    rowOf('A', { changePercent: 1, quoteVolume: 10 }),
    rowOf('B', { changePercent: -3, quoteVolume: 30 }),
    rowOf('C', { changePercent: 5, quoteVolume: 20 }),
    rowOf('D', null),
  ]
  it('Min / Max / Avg / Median 只算有行情的行，没有值是 null', () => {
    expect(summarize(rows, 'change', 'min')).toBe(-3)
    expect(summarize(rows, 'change', 'max')).toBe(5)
    expect(summarize(rows, 'change', 'avg')).toBe(1)
    expect(summarize(rows, 'volume', 'median')).toBe(20)
    expect(summarize(rows.slice(0, 2), 'volume', 'median')).toBe(20)
    expect(summarize(rows, 'oi', 'avg')).toBeNull()
    expect(summarize([], 'change', 'avg')).toBeNull()
  })
  it('点一下换下一个统计，绕一圈回来', () => {
    expect(['min', 'max', 'avg', 'median'].map(nextStat)).toEqual(['max', 'avg', 'median', 'min'])
  })
  it('合并：同币多市场一行，行情取成交额最大的，成交额相加，members 记着全部', () => {
    const a = { ...rowOf('X-spot', { last: 10, quoteVolume: 5 }), base: 'X' }
    const b = { ...rowOf('X-perp', { last: 11, quoteVolume: 50, openInterest: 7 }), base: 'X' }
    const c = { ...rowOf('Y', { last: 2, quoteVolume: 1 }), base: 'Y' }
    const merged = aggregateRows([a, c, b])
    expect(merged.map((row) => row.ref)).toEqual(['X-perp', 'Y'])
    expect(merged[0].data).toMatchObject({ last: 11, quoteVolume: 55, openInterest: 7 })
    expect(merged[0].members).toEqual(['X-spot', 'X-perp'])
    expect(merged[1].members).toBeUndefined()
  })
})

describe('自选分组的显示与拖放落点（#468）', () => {
  const sym = (ref: string): WatchlistItem => ({ type: 'symbol', ref })
  const sec = (id: string, collapsed = false): WatchlistItem => ({ type: 'section', id, name: id, collapsed })
  const change: Record<string, number | null> = { A: 1, B: 3, C: -2, D: null, E: 4 }
  const row = (ref: string) => rowOf(ref, change[ref] === null ? null : { changePercent: change[ref]! })
  const list = (items: WatchlistItem[], sort: Watchlist['sort'] = null): Watchlist => ({
    id: 'l',
    name: 'l',
    items,
    sort,
  })
  const all = { text: '', assetClass: 'all', venue: 'all', product: 'all' }
  const view = (groups: ReturnType<typeof groupRows>) =>
    groups.map((group) => [group.section?.id ?? null, group.total, group.average, ...refs(group.rows)])

  it('按分组切开：标题行带个数与组内等权平均涨跌（没有行情的不算）；空分组也显示；排序只在组内排', () => {
    const items = [sym('E'), sec('s1'), sym('A'), sym('B'), sym('D'), sec('s2'), sec('s3'), sym('C')]
    expect(view(groupRows(list(items), row, all, false))).toEqual([
      [null, 1, 4, 'E'],
      ['s1', 3, 2, 'A', 'B', 'D'],
      ['s2', 0, null],
      ['s3', 1, -2, 'C'],
    ])
    // 不属于分组的那一段没有品种就不显示；按涨跌从大到小排，B 排到 A 前面但不跑出 s1。
    const sorted = groupRows(list(items.slice(1), { column: 'change', descending: true }), row, all, false)
    expect(view(sorted)[0]).toEqual(['s1', 3, 2, 'B', 'A', 'D'])
    expect(sorted.map((group) => group.section?.id ?? null)).toEqual(['s1', 's2', 's3'])
  })

  it('筛选时没匹配上的分组藏起来；个数与平均不受筛选影响', () => {
    const items = [sec('s1'), sym('A'), sym('B'), sec('s2'), sym('C')]
    expect(view(groupRows(list(items), row, { ...all, text: 'zzz' }, false))).toEqual([])
    const a = groupRows(list(items), row, { ...all, text: row('A').code }, false)
    expect(view(a)).toEqual([['s1', 2, 2, 'A']])
  })

  it('GROUP BY：按币种、交易所自动分组，名字排序；自动组带 auto、id 带依据，折叠由调用方给；不分组是一整段', () => {
    const items = [sym('SIM1USDT-PERP.SIM'), sec('s1'), sym('605990.XSHG'), sym('004998.XSHE')]
    const l = list(items)
    const real = (ref: string) => rowOf(ref)
    const ids = (groups: ReturnType<typeof groupRows>) =>
      groups.map((group) => [group.section?.id, group.auto, ...refs(group.rows)])
    expect(ids(groupRows(l, real, all, false, 'currency'))).toEqual([
      ['auto:currency:CNY', true, '605990.XSHG', '004998.XSHE'],
      ['auto:currency:USDT', true, 'SIM1USDT-PERP.SIM'],
    ])
    expect(groupRows(l, real, all, false, 'exchange').map((group) => group.section?.name)).toEqual([
      'SIM',
      'XSHE',
      'XSHG',
    ])
    const folded = groupRows(l, real, all, false, 'currency', new Set(['auto:currency:CNY']))
    expect(folded.map((group) => group.section?.collapsed)).toEqual([true, false])
    expect(folded[0].total).toBe(2)
    expect(groupRows(l, real, { ...all, text: '605990' }, false, 'currency').map((group) => group.section?.id)).toEqual(
      ['auto:currency:CNY'],
    )
    const flat = groupRows(l, real, all, false, 'none')
    expect(flat).toHaveLength(1)
    expect(flat[0].section).toBeNull()
    expect(refs(flat[0].rows)).toEqual(['SIM1USDT-PERP.SIM', '605990.XSHG', '004998.XSHE'])
    // 目录里没有的品种没有币种：归「其他」放最后，不编。
    expect(
      groupRows(list([sym('NOPE.XYZ'), sym('605990.XSHG')]), real, all, false, 'currency').map((g) => g.section?.id),
    ).toEqual(['auto:currency:CNY', 'auto:currency:'])
  })

  it('落点：行的上半插在它前面、下半插在它后面；标题行下半进这个组最前面、上半落到上一个组末尾（拖出分组）', () => {
    const l = list([sym('A'), sec('s1'), sym('B'), sym('C'), sec('s2')])
    const groups = groupRows(l, row, all, false)
    expect(dropPlace(l, groups, { ref: 'C', after: false })).toEqual({ section: 's1', before: 'C' })
    expect(dropPlace(l, groups, { ref: 'B', after: true })).toEqual({ section: 's1', before: 'C' })
    expect(dropPlace(l, groups, { ref: 'C', after: true })).toEqual({ section: 's1' })
    expect(dropPlace(l, groups, { section: 's1', after: true })).toEqual({ section: 's1', before: 'B' })
    expect(dropPlace(l, groups, { section: 's1', after: false })).toEqual({ section: null })
    expect(dropPlace(l, groups, { section: 's2', after: false })).toEqual({ section: 's1' })
    expect(dropPlace(l, groups, { section: 's2', after: true })).toEqual({ section: 's2' })
    expect(dropPlace(l, groups, { ref: 'nope', after: true })).toBeNull()
  })

  it('落点：按列排序时组内顺序由排序定，落在行上或标题行下半只换分组、不带 before', () => {
    const l = list([sym('A'), sec('s1'), sym('B'), sym('C'), sec('s2')], { column: 'change', descending: true })
    const groups = groupRows(l, row, all, false)
    expect(dropPlace(l, groups, { ref: 'C', after: false })).toEqual({ section: 's1' })
    expect(dropPlace(l, groups, { ref: 'A', after: true })).toEqual({ section: null })
    expect(dropPlace(l, groups, { section: 's1', after: true })).toEqual({ section: 's1' })
    expect(dropPlace(l, groups, { section: 's1', after: false })).toEqual({ section: null })
  })

  it('涨跌额由 last 和涨跌幅倒推，跟同一行的涨跌幅对得上；涨跌幅到 −100% 算不出', () => {
    // 110 涨了 10%：昨价 100，涨跌额 +10。
    expect(changeAmount({ last: 110, changePercent: 10, quoteVolume: 0 })).toBeCloseTo(10, 10)
    expect(changeAmount({ last: 90, changePercent: -10, quoteVolume: 0 })).toBeCloseTo(-10, 10)
    expect(changeAmount({ last: 5, changePercent: 0, quoteVolume: 0 })).toBe(0)
    expect(changeAmount({ last: 1, changePercent: -100, quoteVolume: 0 })).toBeNull()
    expect(formatChangeAmount(10, 2)).toBe('+10.00')
    expect(formatChangeAmount(-0.5, 2)).toBe('-0.50')
    expect(formatChangeAmount(null, 2)).toBe('—')
  })

  it('按涨跌额排序：值大的在前，没有行情的排最后', () => {
    const list = ['a', 'b', 'c'].map((ref) => rowOf(ref, null))
    const rows = [
      { ...list[0], data: { last: 110, changePercent: 10, quoteVolume: 0 } },
      { ...list[1], data: { last: 2000, changePercent: 1, quoteVolume: 0 } },
      list[2],
    ]
    expect(refs(sortRows(rows, { column: 'changeAbs', descending: true }))).toEqual(['b', 'a', 'c'])
    expect(refs(sortRows(rows, { column: 'changeAbs', descending: false }))).toEqual(['a', 'b', 'c'])
  })
})
