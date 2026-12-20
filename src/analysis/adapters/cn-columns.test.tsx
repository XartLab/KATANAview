// SPDX-License-Identifier: AGPL-3.0-only
// 龙虎榜的一排席位（seats 列，#2463）：屏幕上最多四个加「+N」，净买涨色、净卖跌色；复制与导出是全部席位的全名。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { CnLabels } from '@katana-ui/react/cn'
import type { SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'
import { cnItemColumn, SEATS_SHOWN } from './cn-columns'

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
  it('屏幕上：前四个各一块，机构与北向按类别写、营业部写简称，净买是 is-up、净卖是 is-down；多的写「+N」并在悬停里写全', () => {
    if (column.type !== 'custom') throw new Error('seats is a custom column')
    const html = renderToStaticMarkup(<>{column.cell!(item(JSON.stringify(chips)))}</>)
    expect(html.match(/kc-an-badge/g)).toHaveLength(SEATS_SHOWN + 1)
    expect(html).toContain('is-up" title="Institutional seat">Inst ')
    expect(html).toContain('is-down" title="Connect seat">North ')
    expect(html).toContain('>Beijing ')
    expect(html).not.toContain('>Hangzhou ')
    expect(html).toContain('>+2<')
    expect(html).toMatch(/title="Broker Ltd Hangzhou branch [^"]*\nBroker Ltd Ningbo branch —"/)
  })

  it('复制与导出：全部席位，营业部写全名，不因为屏幕上只画四个就少', () => {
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
