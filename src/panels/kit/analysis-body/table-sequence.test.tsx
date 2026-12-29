// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../../i18n/i18n'
import type { LinkGroup } from '../../../ui/Led'
import { RowSequenceContext, tableSymbols, type RowSequenceHost } from '../../../analysis/adapters/row-sequence'
import { FeedView } from '../../../analysis/views/FeedView'
import { ladderOrder } from '../../../analysis/adapters/LadderBoard'
import type { TableRow } from '../../../analysis/table-rows'
import { retractSequence, sequencePosition, useSequencePosition, type SymbolSequence } from '../symbol/symbol-sequence'
import { createStockPreview, previewPosition } from '../symbol/stock-preview'
import { createTableSequence, tableKey } from './table-sequence'
import { renderToStaticMarkup } from 'react-dom/server'

// 看板里的 A 股表接上详情的上一只 / 下一只（#2843，TSP W16）：表报的是屏幕上此刻的顺序，名字是工具名，最近点过的那张优先，表卸掉就撤回。

function Probe({ group, symbol }: { group: LinkGroup; symbol: string }) {
  const position = useSequencePosition(group, symbol)
  return <i>{position ? `${position.name} ${position.index + 1}/${position.total}` : 'none'}</i>
}
/** 详情那边看到的：这一组、这只票在哪张表、第几只。 */
const seen = (symbol: string, group: LinkGroup = 'A') =>
  renderToStaticMarkup(<Probe group={group} symbol={symbol} />).replace(/^<i>|<\/i>$/g, '')

const panel = (id: string, group: LinkGroup | null, name: string) => {
  const sequence = createTableSequence(id)
  sequence.configure(group, name)
  return sequence
}

describe('看板表报顺序的宿主', () => {
  const made: string[] = []
  afterEach(() => {
    for (const key of made.splice(0)) retractSequence(key)
  })
  const track = (id: string, table: string) => made.push(tableKey(id, table))

  it('一张表报上去：详情写工具名与「第 n / N 只」；表卸掉就撤回', () => {
    const board = panel('board', 'A', '涨停池')
    track('board', 't1')
    board.publish('t1', ['600001.SH', '000002.SZ', '300003.SZ'])
    expect(seen('000002.SZ')).toBe('涨停池 2/3')
    board.retract('t1')
    expect(seen('000002.SZ')).toBe('none')
  })

  it('开着个股预览时表空了（撤回）：预览的序列跟着清空，还停在这一只', () => {
    const preview = createStockPreview()
    const board = createTableSequence('quotes', preview)
    board.configure('A', '行情明细')
    track('quotes', 't1')
    board.publish('t1', ['A', 'B', 'C'])
    board.openPreview('t1', 'B', null, () => {})
    board.retract('t1')
    const state = preview.get()!
    expect(state.symbol).toBe('B')
    expect(state.symbols).toEqual([])
    expect(previewPosition(state.symbols, state.symbol)).toBeNull()
  })

  it('同组两张表都有这只：最近点过的那张优先，写的是那张表的名字', () => {
    const pools = panel('board', 'A', '涨停池')
    const ladder = panel('board2', 'A', '连板梯队')
    track('board', 'pool')
    track('board2', 'ladder')
    pools.publish('pool', ['a', 'b', 'c'])
    ladder.publish('ladder', ['c', 'b'])
    expect(seen('b')).toBe('连板梯队 2/2')
    pools.touch('pool')
    expect(seen('b')).toBe('涨停池 2/3')
    ladder.touch('ladder')
    expect(seen('b')).toBe('连板梯队 2/2')
  })

  it('一个面板里几张表各记各的（看板的几格）：撤掉一张不影响另一张', () => {
    const board = panel('board', 'A', '寻龙看盘')
    track('board', 'x')
    track('board', 'y')
    board.publish('x', ['a', 'b'])
    board.publish('y', ['b', 'c', 'd'])
    board.retract('y')
    expect(seen('b')).toBe('寻龙看盘 2/2')
    expect(seen('d')).toBe('none')
  })

  it('不在联动组里不报；进了组、换了组、改了名字（切语言）整批重报', () => {
    const board = panel('board', null, '涨停池')
    track('board', 't1')
    board.publish('t1', ['a', 'b'])
    expect(seen('a')).toBe('none')
    board.configure('B', '涨停池')
    expect(seen('a', 'B')).toBe('涨停池 1/2')
    expect(seen('a', 'A')).toBe('none')
    board.configure('B', 'Limit-up pool')
    expect(seen('b', 'B')).toBe('Limit-up pool 2/2')
    board.configure(null, 'Limit-up pool')
    expect(seen('b', 'B')).toBe('none')
  })
})

describe('报的是屏幕上从上到下的顺序', () => {
  const row = (symbol: string, extra: TableRow = {}): TableRow => ({ symbol, ...extra })
  const symbolOf = (item: TableRow) => (typeof item.symbol === 'string' ? item.symbol : undefined)

  it('分节的表：节按次序、节里照排好的行；折起来的组（空节）不算，组尾淡的一段算；取不到编号的行跳过', () => {
    const sections = [
      { key: '3 板', rows: [row('c3'), row('a3')] },
      { key: '3 板:muted', rows: [row('z3')], muted: true },
      { key: '2 板:head', rows: [] },
      { key: '首板', rows: [row('b1'), { name: '没有编号' }, row('a1')] },
    ]
    expect(tableSymbols(sections, symbolOf)).toEqual(['c3', 'a3', 'z3', 'b1', 'a1'])
  })

  it('连板天梯：板位从高到低，层里照给的次序（不按代码重排）', () => {
    const item = (code: string) => ({ code, name: code, change: 10, status: 'sealed' as const })
    expect(
      ladderOrder([
        { board: 1, items: [item('b'), item('a')] },
        { board: 4, items: [item('z')] },
        { board: 2, items: [item('y'), item('c')] },
      ]),
    ).toEqual(['z', 'y', 'c', 'b', 'a'])
  })

  it('按某列排好之后报的就是排好的顺序：详情的下一只是表里的下一行，不是接口原始的次序', () => {
    const raw = [row('a', { change: 1 }), row('b', { change: 3 }), row('c', { change: 2 })]
    const sorted = [...raw].sort((x, y) => Number(y.change) - Number(x.change))
    const all: SymbolSequence[] = [
      { panel: 'p#t', group: 'A', name: '涨幅榜', symbols: tableSymbols([{ rows: sorted }], symbolOf) },
    ]
    expect(sequencePosition(all, 'A', 'b')).toMatchObject({ index: 0, previous: null, next: 'c' })
    expect(sequencePosition(all, 'A', 'c')).toMatchObject({ index: 1, previous: 'b', next: 'a' })
  })
})

describe('时间流', () => {
  it('当前品种的行（同一只出现几次都算）标成打开着的', () => {
    const rows: TableRow[] = [
      { at: 100, name: '甲', symbol: 'a', kind: 'x' },
      { at: 300, name: '乙', symbol: 'b', kind: 'x' },
      { at: 200, name: '甲', symbol: 'a', kind: 'y' },
    ]
    const host: RowSequenceHost = {
      actions: { publish: () => {}, retract: () => {}, touch: () => {} },
      current: 'a',
      source: null,
    }
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <RowSequenceContext value={host}>
          <FeedView
            rows={rows}
            fields={{ time: 'at', name: 'name', type: 'kind' }}
            onRow={() => {}}
            symbolOf={(row) => String(row.symbol)}
          />
        </RowSequenceContext>
      </I18nProvider>,
    )
    expect(html.match(/is-opened/g)).toHaveLength(2)
    expect(html).toContain('is-link is-opened')
  })
})
