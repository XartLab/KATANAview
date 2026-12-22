// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../../panels/kit/config'
import type { PanelInstance } from '../../panels/kit/types'
import { MAX_PANES } from '../model'
import { splitCells, splitLeaves } from '../pane/split-tree'
import { buildCompareLayout, compareGrid, compareSymbols, type CompareRole } from './compare-layout'

// 多股对比一键排版（#3005）：几只排几行几列，每只一格上日 K 下分时。

const make = (role: CompareRole, symbol: string, index: number): PanelInstance => ({
  id: `${role}-${index}`,
  kind: 'chart',
  symbol,
  group: null,
  config: emptyConfig(),
})
const codes = (n: number) => Array.from({ length: n }, (_, index) => `60000${index}.XSHG`)

describe('几只排几行', () => {
  it('3 只以内一行；4 只起两行，第一行 ⌈n/2⌉ 只', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(compareGrid)).toEqual([
      [1],
      [2],
      [3],
      [2, 2],
      [3, 2],
      [3, 3],
      [4, 3],
      [4, 4],
      [5, 4],
      [5, 5],
    ])
  })

  it('0 只、超过 10 只：空的、按 10 只排', () => {
    expect(compareGrid(0)).toEqual([])
    expect(compareGrid(14)).toEqual([5, 5])
  })
})

describe('输入的代码', () => {
  it('去空、去重保持先后，超过 10 只截掉并报多了几只', () => {
    expect(compareSymbols([' A.X ', '', 'B.X', 'A.X'])).toEqual({ symbols: ['A.X', 'B.X'], dropped: 0 })
    const many = compareSymbols(codes(12).map((code, index) => code.replace('0000', String(index).padStart(4, '0'))))
    expect(many.symbols).toHaveLength(10)
    expect(many.dropped).toBe(2)
  })
})

describe('搭出来的布局', () => {
  it('每只两格，阅读顺序日 K、分时交替；第一张日 K 是焦点', () => {
    const layout = buildCompareLayout(codes(4), make)
    expect(layout.panes.map((pane) => pane.widgets[0].id)).toEqual([
      'daily-0',
      'intraday-0',
      'daily-1',
      'intraday-1',
      'daily-2',
      'intraday-2',
      'daily-3',
      'intraday-3',
    ])
    expect(layout.focusedPaneId).toBe(layout.panes[0].id)
    expect(splitLeaves(layout.tree)).toEqual(layout.panes.map((pane) => pane.id))
  })

  it('10 只 20 格不超工作区上限；格子等宽、日 K 在分时正上方', () => {
    const layout = buildCompareLayout(codes(10), make)
    expect(layout.panes).toHaveLength(20)
    expect(layout.panes.length).toBeLessThanOrEqual(MAX_PANES)
    // 格子按阅读顺序，跟 panes 的先后一一对应。
    const cells = splitCells(layout.tree)
    // 两行各 5 只：每格宽 1/5，日 K、分时各占那一行高度的一半（行高 1/2）。
    const [daily, intraday] = cells
    expect(daily.width).toBeCloseTo(0.2)
    expect(daily.height).toBeCloseTo(0.25)
    expect(intraday.x).toBeCloseTo(daily.x)
    expect(intraday.y).toBeCloseTo(daily.y + daily.height)
    // 第二行第一只（第 6 只）从左边起、在上一行下面。
    expect(cells[10].x).toBeCloseTo(0)
    expect(cells[10].y).toBeCloseTo(0.5)
  })

  it('奇数只：第二行少一只，那一行按自己的只数等分整行宽', () => {
    const layout = buildCompareLayout(codes(5), make)
    const widths = splitCells(layout.tree)
      .filter((_, index) => index % 2 === 0)
      .map((cell) => cell.width)
    expect(widths.map((width) => Math.round(width * 1000) / 1000)).toEqual([0.333, 0.333, 0.333, 0.5, 0.5])
  })
})
