// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { AUTHORED_BOARDS, BOARD_GROUPS, BUILT_IN_BOARDS } from '../analysis/board'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import type { MarketScope, PanelKind } from '../panels/catalog'
import { emptyConfig } from '../panels/kit/config'
import type { PanelInstance } from '../panels/kit/types'
import { isBuilt } from '../panels/registry'
import { splitCells } from './split-tree'
import { specCells, TEMPLATE_GROUPS, templateGroupsFor, WORKSPACE_TEMPLATES } from './templates'
import { buildLayout, parseWorkspaceSpec, type LayoutSpec } from './workspace-spec'

const make = (kind: PanelKind): PanelInstance => ({
  id: `w-${kind}`,
  kind,
  symbol: null,
  group: null,
  config: emptyConfig(),
})

describe('工作区模板（#1801，照复盘吧的页面分组）', () => {
  it('每份模板的规格都过校验，编号不重复，都归在菜单的某一组里', () => {
    const ids = WORKSPACE_TEMPLATES.map((template) => template.id)
    expect(new Set(ids).size).toBe(ids.length)
    const groups = new Set(TEMPLATE_GROUPS.map((group) => group.id))
    for (const template of WORKSPACE_TEMPLATES) {
      expect(groups.has(template.group)).toBe(true)
      const parsed = parseWorkspaceSpec(template.spec())
      expect(parsed.ok ? [] : parsed.problems).toEqual([])
      expect(template.name()).not.toBe('')
    }
  })

  it('每份内置看板都是一份模板；每个分组至少一份', () => {
    for (const board of BUILT_IN_BOARDS) expect(WORKSPACE_TEMPLATES.some((item) => item.id === board.id)).toBe(true)
    // 整份都没接上数据源的看板不进模板（#2271 第 1 条），所以分组也只数还有看板的（现在「实用工具」一组没有）。
    for (const group of BOARD_GROUPS.filter((item) => BUILT_IN_BOARDS.some((board) => board.group === item.id)))
      expect(WORKSPACE_TEMPLATES.filter((template) => template.group === group.id).length).toBeGreaterThan(0)
  })

  it('只剩没接上的块的看板不进「从模板新建」', () => {
    const idle = AUTHORED_BOARDS.filter((board) => !BUILT_IN_BOARDS.includes(board)).map((board) => board.id)
    expect(idle).toEqual(['cn-funds'])
    for (const id of idle) expect(WORKSPACE_TEMPLATES.some((template) => template.id === id)).toBe(false)
  })

  it('还没接数据源的模块只在看板底下的「还没接上」里：标了 pending，写「未接数据源」，没有数据调用', () => {
    const pending = BUILT_IN_TOOLS.filter((tool) => tool.pending)
    expect(pending.length).toBeGreaterThan(0)
    for (const tool of pending) {
      const text = JSON.stringify(tool.definition)
      expect(text).toContain('未接数据源')
      expect(text).not.toContain('"call"')
    }
    // 每个占位都至少用在一份内置看板里：不用的占位是该删的。
    const used = new Set(AUTHORED_BOARDS.flatMap((board) => board.waiting))
    for (const tool of pending) expect(used.has(tool.id)).toBe(true)
  })
})

describe('交易所 · 加密货币模板（#2279）', () => {
  const exchange = WORKSPACE_TEMPLATES.filter((template) => template.group === 'crypto')
  const kinds = (layout: LayoutSpec): string[] =>
    'panels' in layout ? layout.panels.map((panel) => panel.kind) : layout.children.flatMap(kinds)

  it('至少 5 份（标准、专业左 / 右、K 线交易、4 图），都只用已实装的面板，规格都过校验', () => {
    expect(exchange.map((template) => template.id)).toEqual([
      'crypto-standard',
      'crypto-pro-left',
      'crypto-pro-right',
      'crypto-kline',
      'crypto-4-charts',
    ])
    for (const template of exchange) {
      const parsed = parseWorkspaceSpec(template.spec())
      expect(parsed.ok ? [] : parsed.problems).toEqual([])
      for (const kind of kinds(template.spec().layout))
        expect([template.id, kind, isBuilt(kind)]).toEqual([template.id, kind, true])
    }
  })

  it('4 图是 2×2，四张图表同在联动组 A', () => {
    const spec = exchange.find((template) => template.id === 'crypto-4-charts')!.spec()
    const layout = buildLayout(spec, make)
    expect(layout.panes.map((pane) => pane.widgets.map((widget) => [widget.kind, widget.group]))).toEqual([
      [['chart', 'A']],
      [['chart', 'A']],
      [['chart', 'A']],
      [['chart', 'A']],
    ])
    expect(splitCells(layout.tree)).toEqual([
      { x: 0, y: 0, width: 0.5, height: 0.5 },
      { x: 0.5, y: 0, width: 0.5, height: 0.5 },
      { x: 0, y: 0.5, width: 0.5, height: 0.5 },
      { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
    ])
  })

  it('排序：对口当前市场的组最前，不限市场的「通用」其次，别的市场的组最后；跨市场照原来的次序', () => {
    const order = (market: MarketScope) => templateGroupsFor(market).map((group) => group.id)
    const ashare = BOARD_GROUPS.map((group) => group.id)
    const cnOnly = ashare.filter((id) => id !== 'general')
    expect(order('crypto')).toEqual(['crypto', 'general', ...cnOnly])
    expect(order('cn')).toEqual([...cnOnly, 'general', 'crypto'])
    expect(order('all')).toEqual([...ashare, 'crypto'])
  })
})

describe('模板缩略图（#2279）', () => {
  it('每份模板的缩略图格子就是按同一份规格搭出来的布局的格子（比例、次序都一样）', () => {
    for (const template of WORKSPACE_TEMPLATES) {
      const spec = template.spec()
      expect([template.id, specCells(spec)]).toEqual([template.id, splitCells(buildLayout(spec, make).tree)])
    }
  })

  it('不对称的分割照规格的比例画（标准布局：自选在左一窄条，底栏占下面）', () => {
    const spec = WORKSPACE_TEMPLATES.find((template) => template.id === 'crypto-standard')!.spec()
    const cells = specCells(spec)
    expect(cells.length).toBe(buildLayout(spec, make).panes.length)
    // 底栏横跨整个宽度，占下面 28%
    expect(cells[cells.length - 1].width).toBeCloseTo(1)
    expect(cells[cells.length - 1].height).toBeCloseTo(0.28)
    // 自选是最左一格
    expect(cells[0].x).toBe(0)
    expect(cells[0].width).toBeLessThan(0.25)
  })
})
