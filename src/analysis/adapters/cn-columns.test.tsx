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

// 偏离异动的板块列（boardName，#2659 设计评审）：每行都写板块名（主板也写），涨跌幅档位是淡字，ST 另标一块。
describe('boardName 列', () => {
  const labels = {
    board: {
      kind: { main: '主板', gem: '创业板', star: '科创板', bj: '北交所', st: 'ST' },
      limit: (p: number) => `${p}cm`,
      unavailable: '—',
    },
  } as unknown as CnLabels
  const board = cnItemColumn<{ row: Record<string, unknown> }>(
    { key: 'board', label: 'Board', item: 'boardName', nameKey: 'name', unitKey: 'limitPercent' },
    labels,
    (content) => content,
  )!
  const row = (board: string, name: string, limitPercent: number | null) => ({ row: { board, name, limitPercent } })

  it('主板也写板块名，后面淡字是涨跌幅；ST 另标，不顶掉板块', () => {
    if (board.type !== 'custom') throw new Error('boardName is a custom column')
    const main = renderToStaticMarkup(<>{board.cell!(row('main', '模拟沪主板', 0.1))}</>)
    expect(main).toContain('主板<span class="kc-an-cell-muted">10%</span>')
    const st = renderToStaticMarkup(<>{board.cell!(row('chinext', '*ST测试', 0.2))}</>)
    expect(st).toContain('创业板<span class="kc-an-cell-muted">20%</span>')
    expect(st).toContain('data-kind="st"')
    expect(board.text!(row('bse', 'B', 0.3))).toBe('北交所 30%')
  })

  it('按数据集的 board 列认板块：309 段的创业板不被当成主板；认不出写「—」', () => {
    expect(board.text!(row('chinext', '模拟创业板', 0.2))).toBe('创业板 20%')
    if (board.type !== 'custom') throw new Error('boardName is a custom column')
    expect(board.cell!(row('', 'X', null))).toBe('—')
  })

  it('明天不设涨跌幅（新股）只写板块名', () => {
    expect(board.text!(row('star', 'N', null))).toBe('科创板')
  })
})
