import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { CHART_TYPE_GROUPS, CHART_TYPE_KEYS, CHART_TYPES, FOOTPRINT_PRESETS } from './shared'
import { chartSpec } from './spec'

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
const menuOf = (id: string, ctx: PanelContext) => tool(id).menu(ctx) as Extract<MenuEntry, { type: 'submenu' }>
type Item = Extract<MenuEntry, { type: 'item' }>
type Submenu = Extract<MenuEntry, { type: 'submenu' }>
const rows = (entries: MenuEntry[]) => entries.filter((entry): entry is Item | Submenu => entry.type !== 'separator')

describe('图型表', () => {
  it('分组摊平就是 CHART_TYPES 的顺序，每个图型恰好在一组里', () => {
    expect(CHART_TYPE_GROUPS.flat()).toEqual(CHART_TYPES.map(([id]) => id))
  })

  it('新增「隐藏」图型；快捷键表里的图型都是真的图型', () => {
    expect(CHART_TYPES).toContainEqual(['hidden', '隐藏'])
    for (const id of Object.keys(CHART_TYPE_KEYS)) expect(CHART_TYPES.map(([item]) => item)).toContain(id)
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
      ['Footprint', 'TPO', 'Order Flow'],
      ['Heikin Ashi'],
      ['隐藏'],
    ])
  })

  it('有快捷键的行标出键，当前图型打勾', () => {
    const entries = rows(menuOf('chartType', fakeCtx({ chartType: 'line' }).ctx).entries)
    const byLabel = Object.fromEntries(entries.map((entry) => [entry.label, entry]))
    expect(Object.fromEntries(entries.filter((entry) => entry.keys).map((entry) => [entry.label, entry.keys]))).toEqual(
      {
        蜡烛: 'Shift+C',
        Footprint: 'Shift+K',
        空心蜡烛: 'Shift+T',
        线: 'Shift+L',
        美国线: 'Shift+B',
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
    entries.find((entry) => entry.label === 'TPO')!.onSelect!()
    expect(actions).toEqual([
      { type: 'set', key: 'chartType', value: 'hidden' },
      { type: 'set', key: 'chartType', value: 'tpo' },
      { type: 'set', key: 'timeframe', value: 'M30' },
    ])
  })

  it('Footprint 一行带子菜单：Volume · Trades · Bid × Ask · Delta Profile · Volume and Delta · 分隔线 · Footprint 设置…', () => {
    const { ctx, actions, dialogs } = fakeCtx({ chartType: 'footprint' })
    const footprint = rows(menuOf('chartType', ctx).entries).find((entry) => entry.label === 'Footprint')!
    expect(footprint.type).toBe('submenu')
    expect(footprint.keys).toBe('Shift+K')
    expect(footprint.checked).toBe(true)
    const sub = (footprint as Submenu).entries
    expect(
      sub.map((entry) =>
        entry.type === 'separator' ? '——' : `${entry.label}${'keys' in entry && entry.keys ? ` ${entry.keys}` : ''}`,
      ),
    ).toEqual([
      'Volume Alt+V',
      'Trades Alt+T',
      'Bid × Ask Alt+B',
      'Delta Profile Alt+D',
      'Volume and Delta',
      '——',
      'Footprint 设置…',
    ])
    expect(sub.length - 2).toBe(FOOTPRINT_PRESETS.length)
    // 当前内容是 Bid × Ask（默认），显示方式是 Full Row：只有 Bid × Ask 打勾。
    expect(
      rows(sub)
        .filter((entry) => entry.checked)
        .map((entry) => entry.label),
    ).toEqual(['Bid × Ask'])
    // 点子项：切到 Footprint 并改内容；点「Footprint 设置…」打开 Footprint 设置页。
    const volumeDelta = rows(sub).find((entry) => entry.label === 'Volume and Delta') as Item
    volumeDelta.onSelect()
    expect(actions).toEqual([
      { type: 'set', key: 'chartType', value: 'footprint' },
      { type: 'set', key: 'footprintContent', value: 'volumeDelta' },
    ])
    ;(rows(sub).find((entry) => entry.label === 'Footprint 设置…') as Item).onSelect()
    expect(dialogs).toEqual(['settings:footprint'])
    // 点 Footprint 这一行本身：切到 Footprint，内容不动。
    actions.length = 0
    footprint.onSelect!()
    expect(actions).toEqual([{ type: 'set', key: 'chartType', value: 'footprint' }])
  })

  it('不在 Footprint 上时，子菜单里没有项打勾', () => {
    const footprint = rows(menuOf('chartType', fakeCtx({ chartType: 'candles' }).ctx).entries).find(
      (entry) => entry.label === 'Footprint',
    ) as Submenu
    expect(footprint.checked).toBe(false)
    expect(rows(footprint.entries).filter((entry) => entry.checked)).toEqual([])
  })
})

describe('工具条上的收藏图型', () => {
  it('收藏是设置里的一项，默认没有；设置页里不出现（在图型下拉里点星改）', () => {
    expect(resolveSettings(chartSpec, {}).favoriteChartTypes).toEqual([])
    const field = chartSpec.fields.find((item) => item.key === 'favoriteChartTypes')!
    expect(chartSpec.tabs.map(([id]) => id)).not.toContain(field.tab)
  })

  it('没收藏时工具条上不画；⋮ 菜单里置灰说明怎么收藏', () => {
    const { ctx } = fakeCtx()
    expect(tool('quickChartTypes').render(ctx)).toBeNull()
    const entry = tool('quickChartTypes').menu(ctx) as Item
    expect(entry.disabled).toBe(true)
  })

  it('收藏的图型按下拉里的顺序排成按钮（不按点星的先后），当前这个按下；点按钮切过去', () => {
    const { ctx, actions } = fakeCtx({ chartType: 'candles', favoriteChartTypes: ['hidden', 'candles', 'line'] })
    expect(
      resolveSettings(chartSpec, { favoriteChartTypes: ['hidden', 'candles', 'line'] }).favoriteChartTypes,
    ).toEqual(['candles', 'line', 'hidden'])
    const html = renderToStaticMarkup(<>{tool('quickChartTypes').render!(ctx)}</>)
    expect(html).toContain('aria-label="收藏的图表类型"')
    const pressed = [...html.matchAll(/aria-pressed="(true|false)"[^]*?k-seg-text">([^<]*)</g)].map((match) => [
      match[2],
      match[1],
    ])
    expect(pressed).toEqual([
      ['蜡烛', 'true'],
      ['线', 'false'],
      ['隐藏', 'false'],
    ])
    const menu = menuOf('quickChartTypes', ctx)
    expect(rows(menu.entries).map((entry) => [entry.label, entry.checked])).toEqual([
      ['蜡烛', true],
      ['线', false],
      ['隐藏', false],
    ])
    rows(menu.entries)[2].onSelect!()
    expect(actions).toEqual([{ type: 'set', key: 'chartType', value: 'hidden' }])
  })

  it('收藏的图型在工具条上排在图型下拉前面（跟收藏周期、周期下拉一样）', () => {
    const ids = chartSpec.tools!.map((item) => item.id)
    expect(ids.indexOf('quickChartTypes')).toBe(ids.indexOf('chartType') - 1)
  })
})
