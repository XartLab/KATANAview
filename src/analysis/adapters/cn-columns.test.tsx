// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜的一排席位（seats 列，#2463）：屏幕上最多三个加「+N」，净买涨色、净卖跌色；复制与导出是全部席位的全名。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { i18n } from '../../i18n/i18n'
import { describe, expect, it } from 'vite-plus/test'
import type { CnLabels } from '@katana-ui/react/cn'
import { seatSides, type SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'
import { cnItemColumn, SEATS_SHOWN } from './cn-columns'
import { seatOf, STOCKS_SHOWN, stockTouches } from './dragon-tiger-cells'

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const chip = (seat: string, kind: SeatChip['kind'], net: number | null, short = ''): SeatChip => ({
  seat,
  short,
  kind,
  net,
  buy: null,
  sell: null,
  buyRank: null,
  sellRank: null,
  times: null,
  rise: null,
})
const chips = [
  chip('Institutional seat', 'institution', 5e7),
  chip('Connect seat', 'northbound', -4e7),
  chip('Broker Ltd Beijing branch', 'branch', 3e7, 'Beijing'),
  chip('Broker Ltd Shanghai branch', 'branch', -2e7, 'Shanghai'),
  chip('Broker Ltd Hangzhou branch', 'branch', 1e7, 'Hangzhou'),
  chip('Broker Ltd Ningbo branch', 'branch', null, 'Ningbo'),
]
const column = cnItemColumn<{ row: Record<string, unknown> }>(
  { key: 'seats', label: 'Seats', item: 'seats', map: { institution: 'Inst', northbound: 'North' } },
  // 这一列不读 A 股标签。
  {} as CnLabels,
  (content) => content,
)!
const item = (value: unknown) => ({ row: { seats: value } })

describe('seats 列', () => {
  it('屏幕上：前三个各一块，机构与北向按类别写、营业部写简称，净买是 is-up、净卖是 is-down；多的写「+N」并在悬停里写全', () => {
    if (column.type !== 'custom') throw new Error('seats is a custom column')
    const html = renderToStaticMarkup(<>{column.cell!(item(JSON.stringify(chips)))}</>)
    expect(html.match(/kc-an-badge/g)).toHaveLength(SEATS_SHOWN + 1)
    // 机构、北向是带框圆角（is-kind），营业部不是；悬停写全名、类别、净买还是净卖与金额（#2663 设计评审）。
    expect(html).toContain(
      'class="kc-an-badge is-up is-kind" title="Institutional seat（Inst）· 净买 +5,000万"><span class="kc-an-seat-label">Inst<',
    )
    expect(html).toContain(
      'class="kc-an-badge is-down is-kind" title="Connect seat（North）· 净卖 −4,000万"><span class="kc-an-seat-label">North<',
    )
    expect(html).toContain('class="kc-an-badge is-up" title="Broker Ltd Beijing branch（营业部）· 净买 +3,000万"')
    // 整排的悬停是图例：颜色是买卖方向、形状是类别。
    expect(html).toMatch(/kc-an-seats-trigger"[^>]*title="[^"]*涨色是净买、跌色是净卖[^"]*机构、北向/)
    expect(html).toContain('>Beijing<')
    expect(html).not.toContain('>Shanghai<')
    expect(html).not.toContain('>Hangzhou<')
    expect(html).toContain('>+3<')
    expect(html).toMatch(
      /title="Broker Ltd Shanghai branch [^"]*\nBroker Ltd Hangzhou branch [^"]*\nBroker Ltd Ningbo branch —"/,
    )
  })

  it('复制与导出：全部席位，营业部写全名，不因为屏幕上只画三个就少', () => {
    const text = column.text!(item(JSON.stringify(chips)))
    expect(text.split('; ')).toHaveLength(chips.length)
    expect(text).toContain('Broker Ltd Ningbo branch —')
    expect(text.startsWith('Inst ')).toBe(true)
  })

  it('没有席位、或那一格不是席位数组：写「—」', () => {
    if (column.type !== 'custom') throw new Error('seats is a custom column')
    expect(column.cell!(item('[]'))).toBe('—')
    expect(column.cell!(item(null))).toBe('—')
  })
})

describe('席位弹层的买入前五、卖出前五（#2663）', () => {
  const ranked = (seat: string, kind: SeatChip['kind'], buyRank: number | null, sellRank: number | null): SeatChip => ({
    ...chip(seat, kind, 1, seat),
    buy: 1,
    sell: 0,
    buyRank,
    sellRank,
  })

  it('有名次的按名次分两边：又买又卖的两边都有，只在一边的只进那一边', () => {
    const sides = seatSides([
      ranked('B', 'branch', 2, null),
      ranked('A', 'branch', 1, 3),
      ranked('S', 'branch', null, 1),
    ])
    expect(sides.buy.map((item) => item.seat)).toEqual(['A', 'B'])
    expect(sides.sell.map((item) => item.seat)).toEqual(['S', 'A'])
  })

  it('没有名次的席位哪边都不进：只认新契约，不把全部席位同时当买入榜与卖出榜（旧存档由服务端重取）', () => {
    const sides = seatSides(chips)
    expect(sides.buy).toEqual([])
    expect(sides.sell).toEqual([])
  })

  it('营业部写简称、标战绩；机构与北向写上游席位名、标类别；没有战绩的营业部不标', () => {
    const record = (item: SeatChip) => (item.times === null ? null : `${item.times}x`)
    const kinds = { institution: 'Inst', northbound: 'North' }
    expect(seatOf({ ...chips[2]!, times: 86 }, kinds, record)).toMatchObject({ name: 'Beijing', tag: '86x' })
    expect(seatOf(chips[2]!, kinds, record)).not.toHaveProperty('tag')
    expect(seatOf(chips[0]!, kinds, record)).toMatchObject({ name: 'Institutional seat', tag: 'Inst' })
  })

  it('格子：整排是一个按钮（点开是弹层），读屏名写着这只票', () => {
    if (column.type !== 'custom') throw new Error('seats is a custom column')
    const html = renderToStaticMarkup(
      <>{column.cell!({ row: { seats: JSON.stringify(chips), name: 'Sample A', reason: 'Rise 7%' } })}</>,
    )
    expect(html).toMatch(/<button[^>]*class="kc-an-seats kc-an-seats-trigger"/)
    expect(html).toContain('Sample A · Rise 7%')
  })
})

describe('营业部碰过的票（stocks 列，#2663）', () => {
  const touch = (symbol: string, name: string, netAmount: number | null) => ({
    symbol,
    name,
    netAmount,
    buyAmount: 1,
    sellAmount: 1,
  })
  const value = [
    touch('A.XSHG', 'Alpha', 1e6),
    touch('B.XSHE', 'Bravo', -5e7),
    touch('A.XSHG', 'Alpha', 1e6),
    touch('C.XSHE', 'Charlie', null),
    touch('D.XSHE', 'Delta', 2e7),
    touch('E.XSHE', 'Echo', 0),
  ]
  const picked: [string, string][] = []
  const stocks = cnItemColumn<{ row: Record<string, unknown> }>(
    { key: 'stocks', label: 'Stocks', item: 'stocks', nameKey: 'seatShort' },
    {} as CnLabels,
    (content) => content,
    { onPick: (channel, symbol) => picked.push([channel, symbol]), label: () => '' },
  )!

  it('按净额的绝对值排，同一只票几条原因只留一次，没有净额的排最后；不是数组回空', () => {
    expect(stockTouches(value).map((item) => item.name)).toEqual(['Bravo', 'Delta', 'Alpha', 'Echo', 'Charlie'])
    expect(stockTouches('nope')).toEqual([])
  })

  it('屏幕上：「N 只」按钮写总数，后面最多三个票名小块（净卖跌色）；复制与导出是全部', () => {
    if (stocks.type !== 'custom') throw new Error('stocks is a custom column')
    const html = renderToStaticMarkup(<>{stocks.cell!({ row: { stocks: value, seatShort: 'Beijing' } })}</>)
    expect(html.match(/class="kc-an-badge [^"]*kc-an-touch"/g)).toHaveLength(STOCKS_SHOWN)
    expect(html).toContain('is-down kc-an-touch')
    expect(html).toMatch(/kc-an-touches-count[^>]*>5 /)
    expect(html).not.toContain('>Echo ')
    expect(stocks.text!({ row: { stocks: value } }).split('; ')).toHaveLength(5)
    expect(renderToStaticMarkup(<>{stocks.cell!({ row: { stocks: [] } })}</>)).toBe('—')
  })
})

describe('营业部名（seatName 列，#2663）', () => {
  const name = cnItemColumn<{ row: Record<string, unknown> }>(
    { key: 'seatShort', label: 'Branch', item: 'seatName' },
    {} as CnLabels,
    (content) => content,
  )!
  it('屏幕上写简称（封顶宽、省略），悬停与复制写全名；没有写「—」', () => {
    if (name.type !== 'custom') throw new Error('seatName is a custom column')
    const row = { seatShort: 'Beijing', seat: 'Broker Ltd Beijing branch' }
    expect(renderToStaticMarkup(<>{name.cell!({ row })}</>)).toBe(
      '<span class="kc-an-seat-name" title="Broker Ltd Beijing branch">Beijing</span>',
    )
    expect(name.text!({ row })).toBe('Broker Ltd Beijing branch')
    expect(renderToStaticMarkup(<>{name.cell!({ row: { seatShort: '', seat: 'Institutional seat' } })}</>)).toContain(
      '>Institutional seat<',
    )
    expect(name.cell!({ row: {} })).toBe('—')
  })
})
