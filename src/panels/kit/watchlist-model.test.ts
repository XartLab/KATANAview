// SPDX-License-Identifier: AGPL-3.0-only
import { type Quote24h } from '@katanaview/market'
import { loadSimDirectory } from '@katanaview/market/sim'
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
  sectionDropBefore,
  tickSplit,
  filterRows,
  groupRows,
  formatAmount,
  formatChange,
  formatFunding,
  formatPrice,
  moveCursor,
  nextWrapping,
  nextSort,
  priceMoves,
  sortValues,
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

  it('排序要的值：每列取自己的值，没有的是 null；合并行背后每个市场都记；旗标是旗在七色里的先后；不认识的列没有值', () => {
    const rows = [rowOf('A.SIM', { changePercent: 1 }), rowOf('B.SIM', null), rowOf('C.SIM', { changePercent: 5 })]
    expect(sortValues(rows, 'change')).toEqual({ 'A.SIM': 1, 'B.SIM': null, 'C.SIM': 5 })
    expect(sortValues(rows, 'symbol')).toEqual({ 'A.SIM': 'A', 'B.SIM': 'B', 'C.SIM': 'C' })
    expect(sortValues(rows, 'nope')).toEqual({})
    const merged = [{ ...rows[0], members: ['A.SIM', 'A2.SIM'] }]
    expect(Object.keys(sortValues(merged, 'change'))).toEqual(['A.SIM', 'A2.SIM'])
    const red = {
      id: 'r',
      name: 'r',
      items: [{ type: 'symbol' as const, ref: 'C.SIM' }],
      sort: null,
      flag: 'red' as const,
    }
    expect(sortValues(rows, 'flag', [red])).toEqual({ 'A.SIM': null, 'B.SIM': null, 'C.SIM': 0 })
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
    // 不属于分组的那一段没有品种就不显示；显示的是存着的顺序，不再按列实时排（排序一次定序，见 watchlists 的 sort 动作）。
    const sorted = groupRows(list(items.slice(1), { column: 'change', descending: true }), row, all, false)
    expect(view(sorted)[0]).toEqual(['s1', 3, 2, 'A', 'B', 'D'])
    expect(sorted.map((group) => group.section?.id ?? null)).toEqual(['s1', 's2', 's3'])
  })

  it('筛选时没匹配上的分组藏起来；个数与平均不受筛选影响', () => {
    const items = [sec('s1'), sym('A'), sym('B'), sec('s2'), sym('C')]
    expect(view(groupRows(list(items), row, { ...all, text: 'zzz' }, false))).toEqual([])
    const a = groupRows(list(items), row, { ...all, text: row('A').code }, false)
    expect(view(a)).toEqual([['s1', 2, 2, 'A']])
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

  it('落点：排序是一次性的，排过的列表照样按看到的邻居落点', () => {
    const l = list([sym('A'), sec('s1'), sym('B'), sym('C'), sec('s2')], { column: 'change', descending: true })
    const groups = groupRows(l, row, all, false)
    expect(dropPlace(l, groups, { ref: 'C', after: false })).toEqual({ section: 's1', before: 'C' })
    expect(dropPlace(l, groups, { section: 's1', after: true })).toEqual({ section: 's1', before: 'B' })
  })
})

describe('涨跌额（自选的「涨跌」列）', () => {
  it('数据源给了涨跌额就用它，不去倒推', () => {
    expect(changeAmount({ last: 110, changePercent: 10, change: 9.5 })).toBe(9.5)
  })

  it('没给就由最新价与涨跌幅倒推：最新价 − 最新价 ÷ (1 + 涨跌幅)', () => {
    expect(changeAmount({ last: 110, changePercent: 10 })).toBeCloseTo(10, 10)
    expect(changeAmount({ last: 90, changePercent: -10 })).toBeCloseTo(-10, 10)
    expect(changeAmount({ last: 100, changePercent: 0 })).toBe(0)
  })

  it('算不出就是 null：涨跌幅 ≤ −100% 或不是有限数', () => {
    expect(changeAmount({ last: 1, changePercent: -100 })).toBeNull()
    expect(changeAmount({ last: 1, changePercent: -250 })).toBeNull()
    expect(changeAmount({ last: 1, changePercent: Number.NaN })).toBeNull()
  })

  it('带正负号，精度跟价格一样；排序用的值：算不出的是 null', () => {
    expect(formatChangeAmount(10, 2)).toBe('+10.00')
    expect(formatChangeAmount(-0.5, 2)).toBe('-0.50')
    expect(formatChangeAmount(0, 2)).toBe('0.00')
    const row = (ref: string, last: number, changePercent: number): WatchRow =>
      watchRow(ref, undefined, { last, changePercent, quoteVolume: 1 })
    const rows = [row('a', 100, -100), row('b', 110, 10), row('c', 90, -10)]
    const values = sortValues(rows, 'changeAbs')
    expect(values.b).toBeCloseTo(10)
    expect(values.c).toBeCloseTo(-10)
    expect(values.a).toBeNull()
  })
})

describe('nextWrapping（Space 换下一行）', () => {
  const order = ['a', 'b', 'c']
  it('往下一行，到底绕回第一行', () => {
    expect(nextWrapping(order, 'a')).toBe('b')
    expect(nextWrapping(order, 'c')).toBe('a')
  })
  it('没有所在行时是第一行，空表是 null', () => {
    expect(nextWrapping(order, null)).toBe('a')
    expect(nextWrapping(order, 'zzz')).toBe('a')
    expect(nextWrapping([], null)).toBeNull()
  })
})

describe('自选的分组方式（#1744）', () => {
  const sym = (ref: string): WatchlistItem => ({ type: 'symbol', ref })
  const sec = (id: string): WatchlistItem => ({ type: 'section', id, name: id, collapsed: false })
  const meta: Record<string, { category: WatchRow['category']; venue: string | null }> = {
    A: { category: 'crypto', venue: 'BINANCE' },
    B: { category: 'stocks', venue: 'SSE' },
    C: { category: 'crypto', venue: 'SSE' },
    D: { category: null, venue: null },
  }
  const row = (ref: string): WatchRow => ({ ...rowOf(ref, { changePercent: ref === 'A' ? 2 : 4 }), ...meta[ref] })
  const list = (items: WatchlistItem[], sort: Watchlist['sort'] = null): Watchlist => ({
    id: 'l',
    name: 'l',
    items,
    sort,
  })
  const all = { text: '', assetClass: 'all', venue: 'all', product: 'all' }
  const items = [sym('A'), sec('s1'), sym('B'), sym('C'), sym('D')]
  const view = (groups: ReturnType<typeof groupRows>) =>
    groups.map((group) => [group.section?.id ?? null, group.auto?.key ?? null, group.total, ...refs(group.rows)])

  it('自定义分组：照列表里自己建的分组（原来的样子）', () => {
    expect(view(groupRows(list(items), row, all, false, 'custom'))).toEqual([
      [null, null, 1, 'A'],
      ['s1', null, 3, 'B', 'C', 'D'],
    ])
  })
  it('不分组：一个没有标题的组，品种按列表里的先后，列表里的分组被藏起来', () => {
    expect(view(groupRows(list(items), row, all, false, 'none'))).toEqual([[null, null, 4, 'A', 'B', 'C', 'D']])
  })
  it('按资产类：按第一次出现的先后分出只读的组，没有资料的归空键；组标题不是列表里的分组', () => {
    const groups = groupRows(list(items), row, all, false, 'assetClass')
    expect(view(groups)).toEqual([
      [null, 'crypto', 2, 'A', 'C'],
      [null, 'stocks', 1, 'B'],
      [null, '', 1, 'D'],
    ])
    expect(groups.every((group) => group.section === null && group.auto?.kind === 'assetClass')).toBe(true)
    expect(groups[0].average).toBe(3)
  })
  it('按交易所；筛选后一行都没有的组不显示', () => {
    expect(view(groupRows(list(items), row, all, false, 'venue')).map((group) => group[1])).toEqual([
      'BINANCE',
      'SSE',
      '',
    ])
    const filtered = groupRows(list(items), row, { ...all, venue: 'SSE' }, false, 'venue')
    expect(view(filtered)).toEqual([[null, 'SSE', 2, 'B', 'C']])
  })
})

describe('sectionDropBefore', () => {
  const items: WatchlistItem[] = [
    { type: 'symbol', ref: 'A' },
    { type: 'section', id: 's1', name: 's1', collapsed: false },
    { type: 'symbol', ref: 'B' },
    { type: 'section', id: 's2', name: 's2', collapsed: false },
    { type: 'symbol', ref: 'C' },
  ]
  it('落在行上半是它前面，下半是它后面那一条前面；落在最后一条下半是列表最后；落在自己身上不动', () => {
    expect(sectionDropBefore(items, 's1', { ref: 'A', after: false })).toEqual({ before: { ref: 'A' } })
    expect(sectionDropBefore(items, 's1', { ref: 'B', after: true })).toEqual({ before: { section: 's2' } })
    expect(sectionDropBefore(items, 's1', { ref: 'C', after: true })).toEqual({})
    expect(sectionDropBefore(items, 's1', { section: 's1', after: false })).toBeNull()
    expect(sectionDropBefore(items, 's1', { ref: 'ZZ', after: false })).toBeNull()
  })
})

describe('tickSplit', () => {
  it('从第一个不同的字符起到末尾是变了的尾数；没有上一口或一样就都不算变', () => {
    expect(tickSplit('4,038.700', '4,038.710')).toEqual(['4,038.7', '10'])
    expect(tickSplit('4,099.9', '4,100.0')).toEqual(['4,', '100.0'])
    expect(tickSplit(null, '73,680.64')).toEqual(['73,680.64', ''])
    expect(tickSplit('1.1167', '1.1167')).toEqual(['1.1167', ''])
  })
})
