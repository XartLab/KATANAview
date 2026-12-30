// SPDX-License-Identifier: AGPL-3.0-only
import { isIntradayMode } from '../../panels/chart/intraday/intraday-view'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { AUTHORED_BOARDS, BOARD_GROUPS, BUILT_IN_BOARDS } from '../../analysis/board'
import { BUILT_IN_TOOLS } from '../../analysis/tools'
import type { MarketScope, PanelKind } from '../../panels/catalog'
import { emptyConfig } from '../../panels/kit/config'
import type { PanelInstance } from '../../panels/kit/types'
import { isBuilt } from '../../panels/registry'
import { decodeWorkspaceState, emptyWorkspaceState, WORKSPACE_STORAGE_KEY } from '../model'
import { replaceSplitRatio, splitCells, splitLeaves } from '../pane/split-tree'
import { dockBacktest, editorRail } from '../pane/backtest-dock'
import {
  DEFAULT_TEMPLATE,
  FIRST_SCREEN_TEMPLATE,
  specCells,
  TEMPLATE_GROUPS,
  templateGroupsFor,
  tradingDeskTree,
  WORKSPACE_TEMPLATES,
} from './templates'
import { isTradingDesk } from './trading-desk'
import { foldedMarket, marketPair, tradeSides, unfoldMarket, visibleFolds } from './trade-panes'
import { buildLayout, parseWorkspaceSpec, type LayoutSpec } from '../workspace-spec'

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

describe('监控模板与按任务命名（#2355）', () => {
  const byId = (id: string) => WORKSPACE_TEMPLATES.find((template) => template.id === id)!
  const kinds = (layout: LayoutSpec): string[] =>
    'panels' in layout ? layout.panels.map((panel) => panel.kind) : layout.children.flatMap(kinds)

  it('交易模板默认主图在账户上方，右列上盘口（订单簿、成交、自选）下下单', () => {
    const spec = byId('trading-desk').spec()
    expect(parseWorkspaceSpec(spec).ok).toBe(true)
    const [chart, account, market, ticket] = specCells(spec)
    expect(chart).toMatchObject({ x: 0, y: 0, width: 0.8, height: 0.72 })
    expect(account).toMatchObject({ x: 0, y: 0.72, width: 0.8 })
    expect(market).toMatchObject({ x: 0.8, y: 0, height: 0.45 })
    expect(ticket).toMatchObject({ x: 0.8, y: 0.45 })
    const layout = buildLayout(spec, make)
    expect(layout.panes[2].widgets.map((widget) => widget.kind)).toEqual(['orderBook', 'trades', 'watchlist'])
    expect(layout.panes[3].widgets.map((widget) => widget.kind)).toEqual(['orderTicket'])
    const origin = { kind: 'template', template: 'trading-desk' } as const
    expect(isTradingDesk({ ...emptyWorkspaceState().workspaces[0], origin })).toBe(true)
  })

  it('交易台回测与账户同格，重跑保留拖过的分隔线和已有页签', () => {
    const layout = buildLayout(byId('trading-desk').spec(), make)
    const [top, bottom, rail] = layout.panes
    const chart = top.widgets[0]
    const report = make('backtest')
    expect(editorRail(layout, top.id)).toBe(rail)
    const next = dockBacktest(layout, chart, report)!
    expect(splitLeaves(next.tree)).toEqual(splitLeaves(layout.tree))
    expect(next.panes[1].widgets).toEqual([report, ...bottom.widgets])
    expect(next.panes[1].activeWidgetIndex).toBe(0)
    expect(splitCells(next.tree)[1].height).toBeGreaterThan(splitCells(layout.tree)[1].height)
    const tree = replaceSplitRatio(layout.tree, [0], 0.66)
    const adjusted = dockBacktest({ ...layout, tree }, chart, report)!
    expect(adjusted.tree).toEqual(tree)
    expect(dockBacktest(adjusted, chart, report)).toEqual(adjusted)
    const moved = {
      ...layout,
      panes: [top, bottom, { ...rail, widgets: [...rail.widgets, report] }, ...layout.panes.slice(3)],
    }
    const reopened = dockBacktest(moved, chart, report)!
    expect(reopened.tree).toEqual(layout.tree)
    expect(reopened.panes[2].widgets[reopened.panes[2].activeWidgetIndex]).toBe(report)
  })

  it('交易模板四格：自选与订单簿同格，主图在中间，右侧下单，账户横跨底部', () => {
    const spec = byId('trading-desk-wide').spec()
    expect(parseWorkspaceSpec(spec).ok).toBe(true)
    const cells = specCells(spec)
    expect(cells).toHaveLength(4)
    const [side, chart, ticket, account] = cells
    expect(side.width * 1095).toBeCloseTo(260)
    expect(chart.x).toBeCloseTo(side.width)
    expect(ticket.x).toBeCloseTo(chart.x + chart.width)
    expect(ticket.width * 1095).toBeCloseTo(316)
    expect(account.width).toBe(1)
    expect(account.height).toBeCloseTo(0.21)
    for (const top of [side, chart, ticket]) expect(top.height).toBeCloseTo(account.y)
  })

  it('交易台按分格树识别左右栏，换边后不看原来的格子顺序，也不收起底部账户', () => {
    const layout = buildLayout(byId('trading-desk-wide').spec(), make)
    const [side, chart, ticket, account] = layout.panes
    expect(tradeSides(layout)).toEqual({ chart: chart.id, left: [side.id], right: [ticket.id] })
    const tree = tradingDeskTree([ticket.id, chart.id, side.id, account.id])
    expect(tradeSides({ ...layout, tree })).toEqual({ chart: chart.id, left: [ticket.id], right: [side.id] })
    const desk = buildLayout(byId('trading-desk').spec(), make)
    expect(tradeSides(desk)).toEqual({ chart: 'p1', left: [], right: ['p3', 'p4'] })
  })

  it('侧栏上下分格一起收起，含账户或其他图表的分支保持可见', () => {
    const cell = (kind: PanelKind): LayoutSpec => ({ panels: [{ kind }] })
    const desk = (kind: PanelKind) =>
      buildLayout(
        {
          layout: {
            split: 'row',
            children: [cell('chart'), { split: 'column', children: [cell('orderBook'), cell(kind)] }],
          },
        },
        make,
      )
    expect(tradeSides(desk('orderTicket')).right).toEqual(['p2', 'p3'])
    expect(tradeSides(desk('accounts')).right).toEqual([])
    expect(tradeSides(desk('chart')).right).toEqual([])
  })

  it('两栏可同时收起，图表打开票据只展开票据栏，关闭或换边的格子不再隐藏', () => {
    const layout = buildLayout(byId('trading-desk-wide').spec(), make)
    const [side, chart, ticket, account] = layout.panes
    const left = { ids: [side.id], restore: side.id }
    const right = { ids: [ticket.id], restore: null }
    const both = { left, right }
    const sides = tradeSides(layout)
    expect(visibleFolds(both, sides, chart.id)).toBe(both)
    const opened = visibleFolds(both, sides, ticket.id)
    expect(opened).toEqual({ left, right: null })
    expect(visibleFolds(opened, sides, chart.id)).toBe(opened)
    const tree = tradingDeskTree([ticket.id, chart.id, side.id, account.id])
    expect(visibleFolds(both, tradeSides({ ...layout, tree }), chart.id)).toEqual({ left: null, right: null })
    expect(visibleFolds(both, { ...sides, left: [] }, chart.id)).toEqual({ left: null, right })
  })

  it('重排既有面板沿用模板的分格比例，格子编号由调用方传入', () => {
    const tree = tradingDeskTree(['side', 'chart', 'ticket', 'account'])
    expect(splitLeaves(tree)).toEqual(['side', 'chart', 'ticket', 'account'])
    const spec = byId('trading-desk-wide').spec()
    expect(tradingDeskTree(['p1', 'p2', 'p3', 'p4'])).toEqual(buildLayout(spec, make).tree)
  })

  it('旧交易布局展开后，订单簿仍有焦点，主图和每个面板实例都保留，只拆一次', () => {
    const layout = buildLayout(byId('trading-desk-wide').spec(), make)
    const [side, chart, ticket, account] = layout.panes
    const all = [...chart.widgets, ...side.widgets]
    const folded = {
      ...layout,
      panes: [{ ...chart, widgets: all, activeWidgetIndex: all.length - 1 }, ticket, account],
      focusedPaneId: chart.id,
    }
    expect(foldedMarket(folded)?.market).toEqual(side.widgets)
    expect(unfoldMarket(folded, chart.id)).toBe(folded)
    const open = unfoldMarket(folded, 'left')
    expect(marketPair(open)).toEqual({ side: 'left', chart: chart.id })
    expect(open.focusedPaneId).toBe('left')
    expect(open.panes[0].widgets[open.panes[0].activeWidgetIndex].kind).toBe('orderBook')
    expect(open.panes[1].widgets[open.panes[1].activeWidgetIndex].kind).toBe('chart')
    expect(splitLeaves(open.tree)).toEqual(open.panes.map((pane) => pane.id))
    const widgets = open.panes.flatMap((pane) => pane.widgets)
    layout.panes.flatMap((pane) => pane.widgets).forEach((widget, i) => expect(widgets[i]).toBe(widget))
    expect(unfoldMarket(open, 'again')).toBe(open)
  })

  it('交易工作区只依赖主图、票据和账户，改名或关掉自选与盘口仍可复盘', () => {
    const layout = buildLayout(byId('trading-desk-wide').spec(), make)
    const desk = { ...emptyWorkspaceState().workspaces[0], name: '自用布局', layout }
    expect(isTradingDesk(desk)).toBe(true)
    const [side, chart, ticket, account] = layout.panes
    const stacked = { ...account, widgets: [...account.widgets, ...ticket.widgets] }
    expect(isTradingDesk({ ...desk, layout: { ...layout, panes: [chart, account] } })).toBe(true)
    expect(isTradingDesk({ ...desk, layout: { ...layout, panes: [side, chart, stacked] } })).toBe(false)
    for (const kind of ['watchlist', 'orderBook', 'chart', 'orderTicket', 'accounts']) {
      const panes = layout.panes.map((pane) => ({
        ...pane,
        widgets: pane.widgets.filter((widget) => widget.kind !== kind),
      }))
      expect(isTradingDesk({ ...desk, name: '交易', layout: { ...layout, panes } }), kind).toBe(
        kind === 'watchlist' || kind === 'orderBook',
      )
    }
  })

  it('订单流交易的足迹图、盘口、逐笔、下单和账户同屏且同组', () => {
    const spec = byId('order-flow-trading').spec()
    const parsed = parseWorkspaceSpec(spec)
    expect(parsed.ok ? [] : parsed.problems).toEqual([])
    const { panes } = buildLayout(spec, (kind, settings) => ({
      ...make(kind),
      config: { ...emptyConfig(), settings: settings ?? {} },
    }))
    expect(panes.map((p) => p.widgets.map((w) => w.kind))).toEqual([
      ['chart'],
      ['accounts'],
      ['dom'],
      ['smartTape'],
      ['orderTicket'],
    ])
    expect(panes.every((p) => p.widgets[0].group === 'A')).toBe(true)
    expect(panes[0].widgets[0].config.settings).toMatchObject({ chartType: 'footprint', timeframe: 'M1' })
    expect(specCells(spec)[2].height).toBe(1)
  })

  it('盘口盯盘右边一格只有一个订单簿，Delta、DOM 不占工作区页签', () => {
    const spec = byId('order-flow-desk').spec()
    expect(parseWorkspaceSpec(spec).ok).toBe(true)
    expect(kinds(spec.layout)).toEqual(['chart', 'depthChart', 'watchlist', 'accounts', 'orderBook'])
    const layout = buildLayout(spec, make)
    const origin = { kind: 'template', template: 'order-flow-desk' } as const
    expect(isTradingDesk({ ...emptyWorkspaceState().workspaces[0], layout, origin })).toBe(true)
    expect(tradeSides(layout)).toEqual({ chart: 'p1', left: [], right: ['p3'] })
    expect(layout.panes.at(-1)?.widgets.map((w) => [w.kind, w.group])).toEqual([['orderBook', 'A']])
    const right = specCells(spec).at(-1)!
    expect(right.width).toBeCloseTo(0.3)
    expect(right.height).toBe(1)
  })

  it('监控：左上运行中心，左下账户，右上收件箱，右下图表；都是已实装的面板，规格过校验', () => {
    const spec = byId('monitor').spec()
    expect(spec.name).toBe('监控')
    const parsed = parseWorkspaceSpec(spec)
    expect(parsed.ok ? [] : parsed.problems).toEqual([])
    expect(kinds(spec.layout)).toEqual(['runCenter', 'accounts', 'inbox', 'chart'])
    for (const kind of kinds(spec.layout)) expect([kind, isBuilt(kind as PanelKind)]).toEqual([kind, true])
    const layout = buildLayout(spec, make)
    expect(layout.panes.map((pane) => pane.widgets.map((widget) => [widget.kind, widget.group]))).toEqual([
      [['runCenter', null]],
      [['accounts', 'A']],
      [['inbox', null]],
      [['chart', 'A']],
    ])
  })

  it('监控的格子：运行中心最大，图表是最小的一格；格子在单位正方形里铺满、不重叠', () => {
    const cells = specCells(byId('monitor').spec())
    expect(cells).toHaveLength(4)
    const area = cells.map((cell) => cell.width * cell.height)
    expect(area.reduce((sum, item) => sum + item, 0)).toBeCloseTo(1)
    expect(Math.max(...area)).toBe(area[0])
    expect(Math.min(...area)).toBe(area[3])
    // 左上（运行中心）与右上（收件箱）并排，运行中心更宽。
    expect(cells[0].x).toBe(0)
    expect(cells[2].x).toBeCloseTo(cells[0].width)
    expect(cells[0].width).toBeGreaterThan(cells[2].width)
  })

  it('模板按任务命名：监控、交易、A 股复盘、个股盯盘、多股同屏；新建菜单里监控在交易前面', () => {
    const names = ['monitor', 'trading-desk', 'cn-overview', 'cn-watch', 'cn-compare'].map((id) => byId(id).name())
    expect(names).toEqual(['监控', '交易', 'A 股复盘', '个股盯盘', '多股同屏'])
    // 搭出来的工作区也用这个名字。
    expect(
      ['monitor', 'trading-desk', 'cn-overview', 'cn-watch', 'cn-compare'].map((id) => byId(id).spec().name),
    ).toEqual(names)
    const general = WORKSPACE_TEMPLATES.filter((template) => template.group === 'general').map((item) => item.id)
    expect(general.slice(0, 2)).toEqual(['monitor', 'trading-desk'])
    const order = WORKSPACE_TEMPLATES.map((template) => template.id)
    expect(order.indexOf('cn-overview')).toBeLessThan(order.indexOf('cn-watch'))
    expect(order.indexOf('cn-watch')).toBeLessThan(order.indexOf('cn-compare'))
  })

  it('量化研究：图表、回测和脚本编辑器，不含执行与账户面板', () => {
    const spec = byId('quant-research').spec()
    expect(parseWorkspaceSpec(spec).ok).toBe(true)
    const { tree, panes } = buildLayout(spec, make)
    expect(panes.map((pane) => pane.widgets.map((widget) => widget.kind))).toEqual([
      ['chart'],
      ['backtest'],
      ['editor'],
    ])
    const [chart, report, side] = splitCells(tree)
    expect(report.y).toBeCloseTo(chart.height)
    expect(report.width).toBe(chart.width)
    expect(side.x).toBeCloseTo(chart.width)
    expect(side.height).toBe(1)
    expect(panes[0].widgets[0].symbol).toBeNull()
  })

  it('策略运行：图表和账户同列，运行中心贯穿右侧，仍能切换下单和日志', () => {
    const spec = byId('strategy-run').spec()
    const parsed = parseWorkspaceSpec(spec)
    expect(parsed.ok ? [] : parsed.problems).toEqual([])
    for (const kind of kinds(spec.layout)) expect([kind, isBuilt(kind as PanelKind)]).toEqual([kind, true])
    const { tree, panes } = buildLayout(spec, make)
    expect(byId('strategy-run').group).toBe('general')
    expect(panes.map((pane) => pane.widgets.map((widget) => widget.kind))).toEqual([
      ['chart'],
      ['accounts', 'logs'],
      ['runCenter', 'orderTicket'],
    ])
    const [chart, account, instances] = splitCells(tree)
    expect(account.y).toBeCloseTo(chart.height)
    expect(account.width).toBe(chart.width)
    expect(instances.x).toBeCloseTo(chart.width)
    expect(instances.height).toBe(1)
    expect(panes[0].widgets[0].group).toBe('A')
    expect(panes[2].widgets[0].group).toBe('A')
  })

  it('默认首屏：加密与跨市场是交易；A 股仍是 A 股复盘；有这份模板', () => {
    expect(FIRST_SCREEN_TEMPLATE).toMatchObject({ all: 'trading-desk', crypto: 'trading-desk', cn: 'cn-overview' })
    for (const id of Object.values(FIRST_SCREEN_TEMPLATE))
      expect(WORKSPACE_TEMPLATES.some((item) => item.id === id)).toBe(true)
    expect(DEFAULT_TEMPLATE).toEqual({ cn: 'cn-overview' })
  })
})

describe('浏览器测试用的旧交易布局存档（#2355）', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

  it('旧七面板存档可读，市场深度保留，仓位和订单归入原账户面板', () => {
    const state = decodeWorkspaceState(read('../../../e2e/fixtures/trading-desk-archive.json'))
    expect(state?.workspaces).toHaveLength(1)
    expect(state!.workspaces[0].layout.panes.map((pane) => pane.widgets.map((widget) => widget.kind))).toEqual([
      ['chart'],
      ['watchlist'],
      ['symbolDetails'],
      ['dom', 'accounts'],
    ])
  })

  it('e2e/enter-app.ts 放存档用的键跟应用的一样（它引不了 model.ts，照写了一份）', () => {
    expect(read('../../../e2e/enter-app.ts')).toContain(`const WORKSPACE_STORAGE_KEY = '${WORKSPACE_STORAGE_KEY}'`)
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
    expect(order('crypto')).toEqual(['crypto', 'trading', 'general', ...cnOnly])
    expect(order('cn')).toEqual([...cnOnly, 'trading', 'general', 'crypto'])
    expect(order('all')).toEqual(['trading', ...ashare, 'crypto'])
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

  it('每日复盘（#2423）：左边的分析工具与右边两张图表同在联动组 A；图表一张分时一张日线；用到的工具都在内置清单里', () => {
    const template = WORKSPACE_TEMPLATES.find((item) => item.id === 'cn-daily-review')!
    expect(template.group).toBe('after')
    const spec = template.spec()
    expect(parseWorkspaceSpec(spec).ok).toBe(true)
    const layout = buildLayout(spec, (kind, settings) => ({
      ...make(kind),
      config: { ...emptyConfig(), settings: settings ?? {} },
    }))
    const widgets = layout.panes.flatMap((pane) => pane.widgets)
    expect(widgets.every((widget) => widget.group === 'A')).toBe(true)
    const charts = widgets.filter((widget) => widget.kind === 'chart')
    expect(charts.map((widget) => widget.symbol)).toEqual(['000001.XSHG', '000001.XSHG'])
    expect(charts.map((widget) => widget.config.settings.timeframe)).toEqual(['M1', 'D'])
    // 「个股分时」要进分时模式，点日线换日它才跟着定位。
    expect(charts.map((widget) => isIntradayMode(widget.config.settings))).toEqual([true, false])
    const tools = widgets.filter((widget) => widget.kind === 'analysis').map((widget) => widget.config.settings.tool)
    expect(tools).toEqual(
      expect.arrayContaining([
        'cn-hot-overview',
        'cn-earning-effect',
        'cn-strength',
        'cn-short-term',
        'cn-review-regime',
      ]),
    )
    for (const id of tools) expect(BUILT_IN_TOOLS.some((tool) => tool.id === id)).toBe(true)
  })
})
