// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { CHART_TYPE_GROUPS, CHART_TYPE_HOTKEYS, CHART_TYPES, FOOTPRINT_PRESETS } from './shared'
import { chartTypeEntries } from './appearance/chart-type-menu'
import { chartSpec } from './spec'
import { CHART_TYPE_ICONS, chartTypeIcon } from './appearance/chart-type-icons'

// 图型下拉（#222，照 TradingView 的分组加收藏星）与工具条上的收藏图型。

function fakeCtx(settings: Record<string, string | string[]> = {}) {
  const actions: PanelAction[] = []
  const dialogs: string[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openSettings: (target?: string) => {
      dialogs.push(`settings:${target}`)
    },
  } as unknown as PanelContext
  return { ctx, actions, dialogs }
}

const tool = (id: string) => chartSpec.tools!.find((item) => item.id === id)!
// 工具条上的图型下拉（Footprint 是它里面的一层子菜单）；⋮ 里的是 tool.menu，下面单独测。
const menuOf = (_id: string, ctx: PanelContext) => ({ entries: chartTypeEntries(ctx) })
type Item = Extract<MenuEntry, { type: 'item' }>
type Submenu = Extract<MenuEntry, { type: 'submenu' }>
const PRESET = '分时（昨收为基准）'
/** 图型的行（不含最后那一项分时预设，它不是图型：没有收藏星、图标，见 intraday-preset.ts）。 */
const rows = (entries: MenuEntry[]) =>
  entries.filter((entry): entry is Item | Submenu => entry.type !== 'separator' && entry.label !== PRESET)

describe('图型表', () => {
  it('分组摊平就是 CHART_TYPES 的顺序，每个图型恰好在一组里', () => {
    expect(CHART_TYPE_GROUPS.flat()).toEqual(CHART_TYPES.map(([id]) => id))
  })

  it('新增「隐藏」图型；快捷键表里的图型都是真的图型', () => {
    expect(CHART_TYPES).toContainEqual(['hidden', expect.objectContaining({ message: '隐藏' })])
    for (const id of Object.keys(CHART_TYPE_HOTKEYS)) expect(CHART_TYPES.map(([item]) => item)).toContain(id)
  })
})

describe('⋮ 里的图表类型', () => {
  it('本身是二级菜单，里面不再有子菜单：成交量轨迹的几项内联在「足迹图」下面', () => {
    const entry = tool('chartType').menu!(fakeCtx().ctx) as Extract<MenuEntry, { type: 'submenu' }>
    expect(entry.type).toBe('submenu')
    expect(entry.entries.some((item) => item.type === 'submenu')).toBe(false)
    const labels = entry.entries.map((item) => (item.type === 'separator' ? '——' : item.label))
    const at = labels.indexOf('足迹图')
    expect(labels.slice(at, at + 6)).toEqual([
      '足迹图',
      '成交量',
      '成交笔数',
      'Bid × Ask',
      'Delta 分布',
      '成交量与 Delta',
    ])
    expect(labels).toContain('足迹图设置…')
  })
})

describe('图型下拉', () => {
  it('照 TradingView 按组排，组间分隔线；组里用我们的名字', () => {
    const entries = menuOf('chartType', fakeCtx().ctx).entries
    const groups: string[][] = [[]]
    for (const entry of entries) {
      if (entry.type === 'separator') groups.push([])
      else groups.at(-1)!.push(entry.label)
    }
    expect(groups).toEqual([
      ['美国线', '蜡烛', '空心蜡烛', '成交量柱'],
      ['线', '带标记的线', '阶梯线'],
      ['面积', 'HLC 面积', '基线'],
      ['柱状', '高低'],
      ['足迹图', '时间价格机会（TPO）', 'Order Flow'],
      ['Heikin Ashi'],
      ['隐藏'],
      [PRESET],
    ])
  })

  it('最后一项「分时」是一组设置的快捷入口：基线图、昨收为基准、关倒计时、加 VWAP 均价线（不带标准差带），周期换成 1 分钟', () => {
    const { ctx, actions } = fakeCtx()
    Object.assign(ctx, { instance: { id: 'p1', symbol: null, config: { layers: [] } } })
    const entry = menuOf('chartType', ctx).entries.find(
      (item): item is Item => item.type === 'item' && item.label === PRESET,
    )!
    entry.onSelect!()
    // 看几天、看哪一天由 use-intraday-window.ts 摆可见范围（K16），预设不再摆区间。
    expect(actions).toEqual([
      { type: 'set', key: 'barType', value: 'time' },
      { type: 'set', key: 'chartType', value: 'baseline' },
      { type: 'set', key: 'baselineAtPrevClose', value: true },
      { type: 'set', key: 'axisCountdown', value: 'off' },
      { type: 'addLayer', ref: 'vwap-twap', params: { band1: 0, band2: 0 } },
      { type: 'set', key: 'barType', value: 'time' },
      { type: 'set', key: 'timeframe', value: 'M1' },
    ])
  })

  it('有快捷键的行标出键，当前图型打勾', () => {
    const entries = rows(menuOf('chartType', fakeCtx({ chartType: 'line' }).ctx).entries)
    const byLabel = Object.fromEntries(entries.map((entry) => [entry.label, entry]))
    expect(Object.fromEntries(entries.filter((entry) => entry.keys).map((entry) => [entry.label, entry.keys]))).toEqual(
      {
        蜡烛: 'Shift+C',
        足迹图: 'Shift+K',
        空心蜡烛: 'Shift+T',
        线: 'Shift+L',
        美国线: 'Shift+O',
        隐藏: 'Shift+H',
        面积: 'Shift+M',
      },
    )
    expect(entries.filter((entry) => entry.checked).map((entry) => entry.label)).toEqual(['线'])
    expect(byLabel['蜡烛'].checked).toBe(false)
  })

  it('每行一颗收藏星；点星改「收藏的图表类型」，不切图型', () => {
    const { ctx, actions } = fakeCtx({ favoriteChartTypes: ['line'] })
    const entries = rows(menuOf('chartType', ctx).entries)
    expect(entries.every((entry) => entry.favorite)).toBe(true)
    expect(entries.filter((entry) => entry.favorite!.on).map((entry) => entry.label)).toEqual(['线'])
    entries.find((entry) => entry.label === '蜡烛')!.favorite!.onToggle()
    entries.find((entry) => entry.label === '线')!.favorite!.onToggle()
    expect(actions).toEqual([
      { type: 'set', key: 'favoriteChartTypes', value: ['line', 'candles'] },
      { type: 'set', key: 'favoriteChartTypes', value: [] },
    ])
  })

  it('点一行切到这个图型（切 TPO 周期换 30 分钟的规矩照旧）', () => {
    const { ctx, actions } = fakeCtx()
    const entries = rows(menuOf('chartType', ctx).entries)
    entries.find((entry) => entry.label === '隐藏')!.onSelect!()
    entries.find((entry) => entry.label === '时间价格机会（TPO）')!.onSelect!()
    expect(actions).toEqual([
      { type: 'set', key: 'chartType', value: 'hidden' },
      { type: 'set', key: 'chartType', value: 'tpo' },
      { type: 'set', key: 'timeframe', value: 'M30' },
    ])
  })

  it('足迹图（Footprint）一行带子菜单：成交量 · 成交笔数 · Bid × Ask · Delta 分布 · 成交量与 Delta · 分隔线 · 足迹图设置…', () => {
    const { ctx, actions, dialogs } = fakeCtx({ chartType: 'footprint' })
    const footprint = rows(menuOf('chartType', ctx).entries).find((entry) => entry.label === '足迹图')!
    expect(footprint.type).toBe('submenu')
    expect(footprint.keys).toBe('Shift+K')
    expect(footprint.checked).toBe(true)
    const sub = (footprint as Submenu).entries
    expect(
      sub.map((entry) =>
        entry.type === 'separator' ? '——' : `${entry.label}${'keys' in entry && entry.keys ? ` ${entry.keys}` : ''}`,
      ),
    ).toEqual([
      '成交量 Alt+V',
      '成交笔数 Alt+T',
      'Bid × Ask Alt+B',
      'Delta 分布 Alt+D',
      '成交量与 Delta',
      '——',
      '足迹图设置…',
    ])
    expect(sub.length - 2).toBe(FOOTPRINT_PRESETS.length)
    // 当前内容是 Bid × Ask（默认），显示方式是整行：只有 Bid × Ask 打勾。
    expect(
      rows(sub)
        .filter((entry) => entry.checked)
        .map((entry) => entry.label),
    ).toEqual(['Bid × Ask'])
    // 点子项：切到 Footprint 并改内容；点「成交量轨迹设置…」打开成交量轨迹设置页。
    const volumeDelta = rows(sub).find((entry) => entry.label === '成交量与 Delta') as Item
    volumeDelta.onSelect()
    expect(actions).toEqual([
      { type: 'set', key: 'chartType', value: 'footprint' },
      { type: 'set', key: 'footprintContent', value: 'volumeDelta' },
    ])
    ;(rows(sub).find((entry) => entry.label === '足迹图设置…') as Item).onSelect()
    expect(dialogs).toEqual(['settings:footprint'])
    // 点 Footprint 这一行本身：切到 Footprint，内容不动。
    actions.length = 0
    footprint.onSelect!()
    expect(actions).toEqual([{ type: 'set', key: 'chartType', value: 'footprint' }])
  })

  it('不在 Footprint 上时，子菜单里没有项打勾', () => {
    const footprint = rows(menuOf('chartType', fakeCtx({ chartType: 'candles' }).ctx).entries).find(
      (entry) => entry.label === '足迹图',
    ) as Submenu
    expect(footprint.checked).toBe(false)
    expect(rows(footprint.entries).filter((entry) => entry.checked)).toEqual([])
  })
})

describe('工具条上的图型按钮', () => {
  it('收藏是设置里的一项，默认没有；设置页里不出现（在图型下拉里点星改）', () => {
    expect(resolveSettings(chartSpec, {}).favoriteChartTypes).toEqual([])
    const field = chartSpec.fields.find((item) => item.key === 'favoriteChartTypes')!
    expect(chartSpec.tabs.map(([id]) => id)).not.toContain(field.tab)
  })

  /** 工具条上画出来的按钮：可读名称、按下状态、有没有图标（svg）、有没有 ▾、是不是带菜单的按钮。 */
  const buttons = (settings: Record<string, string | string[]>) => {
    const html = renderToStaticMarkup(<>{tool('chartType').render(fakeCtx(settings).ctx)}</>)
    return [...html.matchAll(/<button([^>]*)>([^]*?)<\/button>/g)].map((match) => ({
      name: /aria-label="([^"]*)"/.exec(match[1])?.[1],
      pressed: /aria-pressed="(true|false)"/.exec(match[1])?.[1],
      on: /class="[^"]*is-on/.test(match[1]),
      menu: /aria-haspopup="menu"/.test(match[1]),
      icon: /lucide-([a-z-]+)/.exec(match[2])?.[1],
      caret: match[2].includes('▾'),
    }))
  }

  it('一个都没收藏：当前图型的图标加 ▾，一个带菜单的按钮', () => {
    expect(buttons({ chartType: 'candles' })).toEqual([
      { name: '图表类型：蜡烛', pressed: undefined, on: false, menu: true, icon: 'chart-candles', caret: true },
    ])
    expect(buttons({ chartType: 'line' })[0]).toMatchObject({ name: '图表类型：线', icon: 'chart-line', caret: true })
  })

  it('只收藏一个：只有这一个图标按钮（没有 ▾），点它开图型下拉；是当前图型时亮着', () => {
    expect(buttons({ chartType: 'candles', favoriteChartTypes: ['line'] })).toEqual([
      { name: '线', pressed: undefined, on: false, menu: true, icon: 'chart-line', caret: false },
    ])
    expect(buttons({ chartType: 'line', favoriteChartTypes: ['line'] })[0]).toMatchObject({ name: '线', on: true })
  })

  it('收藏两个以上：图标按钮按下拉里的顺序排开（名字在 aria-label，当前这个按下），后面一个只有 ▾ 的下拉按钮', () => {
    expect(
      resolveSettings(chartSpec, { favoriteChartTypes: ['hidden', 'candles', 'line'] }).favoriteChartTypes,
    ).toEqual(['candles', 'line', 'hidden'])
    const list = buttons({ chartType: 'candles', favoriteChartTypes: ['hidden', 'candles', 'line'] })
    expect(list).toEqual([
      { name: '蜡烛', pressed: 'true', on: true, menu: false, icon: 'chart-candles', caret: false },
      { name: '线', pressed: 'false', on: false, menu: false, icon: 'chart-line', caret: false },
      { name: '隐藏', pressed: 'false', on: false, menu: false, icon: 'eye-off', caret: false },
      { name: '图表类型：蜡烛', pressed: undefined, on: false, menu: true, icon: undefined, caret: true },
    ])
  })

  it('收藏与下拉是同一个工具槽：没有单独的收藏工具；放不下时一起进 ⋮，里面是图型子菜单（行带星）', () => {
    expect(chartSpec.tools!.map((item) => item.id)).not.toContain('quickChartTypes')
    const { ctx, actions } = fakeCtx({ chartType: 'candles', favoriteChartTypes: ['line', 'hidden'] })
    const menu = tool('chartType').menu!(ctx) as Extract<MenuEntry, { type: 'submenu' }>
    expect(menu.label).toBe('图表类型：蜡烛')
    expect(menu.icon).toBeTruthy()
    const row = rows(menu.entries).find((entry) => entry.label === '隐藏')!
    expect(row.favorite).toMatchObject({ on: true })
    row.onSelect!()
    expect(actions).toEqual([{ type: 'set', key: 'chartType', value: 'hidden' }])
  })
})

describe('图型的图标', () => {
  it('每个图型一个图标（含隐藏、Footprint、TPO、Order Flow），互不相同', () => {
    const ids = CHART_TYPES.map(([id]) => id)
    expect(Object.keys(CHART_TYPE_ICONS).sort()).toEqual([...ids].sort())
    expect(new Set(ids.map((id) => chartTypeIcon(id))).size).toBe(ids.length)
  })

  it('图型下拉每一行（含 Footprint 那一行）左边有图标', () => {
    const entries = menuOf('chartType', fakeCtx().ctx).entries
    const list = rows(entries)
    expect(list).toHaveLength(CHART_TYPES.length)
    for (const entry of list) expect(entry.icon, entry.label).toBeTruthy()
  })
})
