// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../i18n/text'
import { describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, catalogs } from '../i18n/i18n'
import { CATALOG_ITEMS } from '../panels/catalog'
import { packToolItem } from '../panels/pack-catalog'
import { ALL_DRAWING_TOOLS } from '../panels/chart/drawings'
import { INDICATORS } from '../panels/chart/indicators'
import { SCALES } from '../panels/chart/shared'
import { timeframes } from '../panels/kit/timeframe-presets'
import type { PanelAction } from '../panels/kit/types'
import { initialWorkspaceState, emptyWorkspaceState } from '../workspace/model'
import {
  quickSearchChart,
  quickSearchDefault,
  quickSearchEntries,
  runQuickSearch,
  searchQuickSearch,
  type QuickSearchDeps,
  type QuickSearchSources,
} from './quick-search-model'

// 条目来自真实的目录（画图工具、指标、面板、周期、设置页），搜的结果就是界面里看到的。
const SOURCES: QuickSearchSources = {
  chart: true,
  drawingTools: ALL_DRAWING_TOOLS.map((tool) => ({ id: tool.id, name: tool.name, aliases: tool.aliases })),
  indicators: INDICATORS,
  panels: CATALOG_ITEMS,
  timeframes: timeframes(),
  settingsPages: [
    {
      id: 'hotkeys',
      title: '快捷键',
      aliases: ['快捷键'],
      items: [{ id: 'list', title: '全部快捷键', aliases: ['全部快捷键'] }],
    },
    { id: 'sound', title: '声音', aliases: ['声音'], items: [{ id: 'volume', title: '音量', aliases: ['音量'] }] },
  ],
  priceScales: SCALES.map(([id, label]) => [id, textOf(label)] as const),
}
const entries = quickSearchEntries(SOURCES)
const titles = (query: string) => searchQuickSearch(entries, query).map((hit) => hit.entry.title)
const first = (query: string) => searchQuickSearch(entries, query)[0]?.entry

describe('命令搜索：条目', () => {
  it('有图表时列画图工具、指标、图表命令、周期、价格轴；没有图表时只剩跟图表无关的命令、设置与面板', () => {
    const kinds = new Set(entries.map((entry) => entry.kind))
    expect([...kinds].sort()).toEqual(['command', 'drawing', 'indicator', 'panel', 'setting', 'timeframe'])
    expect(entries.filter((entry) => entry.kind === 'drawing')).toHaveLength(ALL_DRAWING_TOOLS.length)
    expect(entries.filter((entry) => entry.kind === 'indicator')).toHaveLength(INDICATORS.length)

    const bare = quickSearchEntries({ ...SOURCES, chart: false })
    expect(new Set(bare.map((entry) => entry.kind))).toEqual(new Set(['command', 'setting', 'panel']))
    expect(bare.every((entry) => entry.run.type !== 'chart' && entry.run.type !== 'symbolSearch')).toBe(true)
  })

  it('命令的名字随界面语言：英文界面里搜 settings 先出 Open settings', async () => {
    await activateLocale('en')
    try {
      const english = quickSearchEntries(SOURCES)
      expect(searchQuickSearch(english, 'open settings')[0].entry.title).toBe('Open settings')
      expect(english.find((entry) => entry.id === 'setting:chart.priceScale.log')?.title).toBe('Price scale: 对数')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('id 不重复（「最近」按 id 存）', () => {
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length)
  })

  it('扩展工具的入口新开的是分析组件加那份工具（键是 ext:包:工具）', () => {
    const tool = 'ext:macro-calendar:economic-calendar'
    const item = packToolItem({
      key: tool,
      id: 'economic-calendar',
      source: { pack: 'macro-calendar', version: '1.0.0', builtin: true },
      name: '经济日历',
      description: '',
      definition: null,
      problems: [],
    })
    const entry = quickSearchEntries({ ...SOURCES, panels: [item] }).find((candidate) => candidate.title === '经济日历')
    expect(entry?.id).toBe(`panel:analysis:${tool}`)
    expect(entry?.run).toMatchObject({ type: 'addPanel', kind: 'analysis', settings: { tool } })
  })
})

describe('命令搜索：搜与排', () => {
  it('「布林」第一条是布林带指标，选了是往图上加 bollinger', () => {
    expect(first('布林')).toMatchObject({ kind: 'indicator', title: '布林带' })
    expect(first('布林')?.run).toEqual({ type: 'chart', actions: [{ type: 'addLayer', ref: 'bollinger' }] })
    // 别的布林类指标也在，排在后面
    expect(titles('布林').length).toBeGreaterThan(3)
  })

  it('换名前的旧名也能搜到绘图工具（「标注气泡」→ 标注）', () => {
    expect(first('标注气泡')).toMatchObject({
      kind: 'drawing',
      run: { type: 'chart', actions: [{ type: 'drawingTool', tool: 'callout' }] },
    })
  })

  it('「趋势线」第一条是趋势线画图工具（名字完全一样排最前），选了是拿起 trend-line', () => {
    expect(first('趋势线')).toMatchObject({ kind: 'drawing', title: '趋势线' })
    expect(first('趋势线')?.run).toEqual({ type: 'chart', actions: [{ type: 'drawingTool', tool: 'trend-line' }] })
  })

  it('名字一样 → 名字开头 → 名字含 → 只靠别名：英文原名能搜到，行上写匹配的别名', async () => {
    // 英文原名这条别名要英文目录加载过才有（names.ts），条目在建的时候读别名：先加载再建，不靠别的用例或别的文件先把它加载进来。
    await catalogs.load('en')
    const aliased = quickSearchEntries(SOURCES)
    const hits = searchQuickSearch(aliased, 'bollinger')
    expect(hits[0].entry.title).toBe('布林带')
    expect(hits[0].alias).toBe('Bollinger Bands')
    // 名字里有的不写别名
    expect(searchQuickSearch(aliased, '布林')[0].alias).toBeUndefined()
    const order = titles('图表')
    expect(order[0]).toBe('图表')
    expect(order.indexOf('打开图表设置')).toBeGreaterThan(0)
  })

  it('空白隔开的词都要命中、不分大小写；混合的结果里有面板、命令与设置', () => {
    expect(titles('5 分钟')).toContain('5 分钟')
    expect(titles('MACD')).toEqual(titles('macd'))
    expect(titles('不存在的东西')).toEqual([])
    expect(titles('')).toEqual([])
    const mixed = searchQuickSearch(entries, '设置').map((hit) => hit.entry.kind)
    expect(mixed).toContain('command')
    expect(mixed).toContain('setting')
    expect(searchQuickSearch(entries, '市场深度').some((hit) => hit.entry.kind === 'panel')).toBe(true)
  })

  it('最多列 limit 条', () => {
    expect(searchQuickSearch(entries, 'a', 7)).toHaveLength(7)
  })

  it('空框：最近（只留还在的，按最近的先后）与全部命令', () => {
    const fallback = quickSearchDefault(entries, ['indicator:bollinger', 'drawing:gone', 'drawing:trend-line'])
    expect(fallback.recents.map((entry) => entry.id)).toEqual(['indicator:bollinger', 'drawing:trend-line'])
    expect(fallback.commands.every((entry) => entry.kind === 'command')).toBe(true)
    expect(fallback.commands.map((entry) => entry.title)).toContain('切换品种…')
  })
})

describe('命令搜索：对哪张图、怎么做', () => {
  it('聚焦格子里显示着的图表优先；没有就是别的格子里显示着的第一张；没有图表是 null', () => {
    const state = initialWorkspaceState()
    const workspace = state.workspaces[0]
    const chartPane = workspace.layout.panes.find((pane) => pane.widgets[pane.activeWidgetIndex]?.kind === 'chart')!
    const chartId = chartPane.widgets[chartPane.activeWidgetIndex].id
    expect(quickSearchChart(workspace)).toBe(chartId)
    const other = workspace.layout.panes.find((pane) => pane !== chartPane)!
    expect(quickSearchChart({ ...workspace, layout: { ...workspace.layout, focusedPaneId: other.id } })).toBe(chartId)
    expect(quickSearchChart(emptyWorkspaceState().workspaces[0])).toBeNull()
  })

  it('有格子最大化、或主区窄到只显示聚焦的格子时只看那一格：别的格子藏着，不改看不见的图', () => {
    const workspace = initialWorkspaceState().workspaces[0]
    const chartPane = workspace.layout.panes.find((pane) => pane.widgets[pane.activeWidgetIndex]?.kind === 'chart')!
    const chartId = chartPane.widgets[chartPane.activeWidgetIndex].id
    const other = workspace.layout.panes.find((pane) => pane !== chartPane)!
    const maximized = {
      ...workspace,
      layout: { ...workspace.layout, focusedPaneId: other.id, maximizedPaneId: other.id },
    }
    expect(quickSearchChart(maximized)).toBeNull()
    const chartMaximized = { ...workspace, layout: { ...workspace.layout, maximizedPaneId: chartPane.id } }
    expect(quickSearchChart(chartMaximized)).toBe(chartId)
    const focusedOther = { ...workspace, layout: { ...workspace.layout, focusedPaneId: other.id } }
    expect(quickSearchChart(focusedOther, true)).toBeNull()
    expect(quickSearchChart(workspace, true)).toBe(chartId)
  })

  const deps = (chartId: string | null = 'c1') => {
    const calls: [string, PanelAction][] = []
    const value: QuickSearchDeps = {
      chartId,
      panelAction: (id, action) => {
        calls.push([id, action])
        return action.type === 'set' && action.value === 'bad' ? { ok: false, message: '坏值' } : { ok: true }
      },
      addPanel: vi.fn((kind: string) => (kind === 'full' ? null : `w-${kind}`)),
      openDialog: vi.fn(),
    }
    return { calls, value }
  }

  it('图表的条目经 panelAction 对当前图表依次做；切周期是先回时间柱、再换时间框架', () => {
    const { calls, value } = deps()
    const m15 = entries.find((entry) => entry.id === 'timeframe:M15')!
    expect(runQuickSearch(m15.run, value)).toEqual({ ok: true })
    expect(calls).toEqual([
      ['c1', { type: 'set', key: 'barType', value: 'time' }],
      ['c1', { type: 'set', key: 'timeframe', value: 'M15' }],
    ])
  })

  it('有一个动作失败就停下，返回它的原因；没有图表时不做', () => {
    const { calls, value } = deps()
    const result = runQuickSearch(
      {
        type: 'chart',
        actions: [
          { type: 'set', key: 'x', value: 'bad' },
          { type: 'set', key: 'y', value: 1 },
        ],
      },
      value,
    )
    expect(result).toEqual({ ok: false, message: '坏值' })
    expect(calls).toHaveLength(1)
    const none = deps(null)
    expect(runQuickSearch(first('布林')!.run, none.value)).toEqual({ ok: false, message: '先打开一张图表' })
    expect(none.calls).toEqual([])
  })

  it('切换品种在当前图表上开品种搜索；设置开设置窗的那一页；面板在聚焦的格子里新开，放不下返回原因', () => {
    const { value } = deps()
    runQuickSearch({ type: 'symbolSearch', mode: 'switch' }, value)
    expect(value.openDialog).toHaveBeenCalledWith({ type: 'instruments', widgetId: 'c1', mode: 'switch' })
    const volume = entries.find((entry) => entry.id === 'setting:sound.volume')!
    runQuickSearch(volume.run, value)
    expect(value.openDialog).toHaveBeenLastCalledWith({ type: 'settings', page: 'sound' })
    expect(runQuickSearch({ type: 'addPanel', kind: 'dom' }, value)).toEqual({ ok: true })
    expect(value.addPanel).toHaveBeenCalledWith('dom', undefined)
    expect(runQuickSearch({ type: 'addPanel', kind: 'full' }, value).ok).toBe(false)
  })
})
