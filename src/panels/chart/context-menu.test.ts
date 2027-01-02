// SPDX-License-Identifier: AGPL-3.0-only
import { isValidElement } from 'react'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { resolveSettings } from '../kit/config'
import type { Layer, MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { COMPARE_REF } from './appearance/compare'
import { contextEntries, goToDateEntry, removeDrawingsAndIndicators, type ContextEnv } from './context-menu'
import { foldTools, overflowEntries } from '../kit/toolbar/toolbar-fit'
import { valuesTooltipEntry } from './shared'
import { chartSpec } from './spec'

// 图上右键菜单（#224）：菜单项的顺序与分组、各项的动作、没有的项不出现。

beforeAll(() => activateLocale('zh-CN'))

type Item = Extract<MenuEntry, { type: 'item' }>
const trade: MenuEntry[] = [
  { type: 'item', label: '买入 1 @ 100.5 限价', disabled: true, hint: '没有账户', onSelect: () => {} },
  { type: 'item', label: '卖出 1 @ 100.5 止损', disabled: true, hint: '没有账户', onSelect: () => {} },
  { type: 'item', label: '在 100.5 下单…', disabled: true, hint: '没有账户', onSelect: () => {} },
]
const indicator = (id: string): Layer => ({ id, ref: 'rsi', hidden: false })
const compare: Layer = { id: 'cmp', ref: COMPARE_REF, hidden: false, params: { symbol: 'SIM2USDT-PERP.SIM' } }

function setup(
  options: {
    layers?: Layer[]
    settings?: Record<string, unknown>
    group?: 'A' | null
    crosshair?: boolean
    symbol?: string | null
  } = {},
) {
  const actions: PanelAction[] = []
  const dialogs: string[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, (options.settings ?? {}) as never),
    spec: chartSpec,
    instance: {
      id: 'w',
      symbol: options.symbol === undefined ? 'SIM1USDT-PERP.SIM' : options.symbol,
      group: options.group ?? null,
      config: {
        settings: {},
        columns: [],
        toolbar: { hidden: [], order: [] },
        layers: options.layers ?? [],
        template: null,
      },
    },
    sync: { interval: false, crosshair: options.crosshair ?? false, time: false },
    templates: { items: {}, defaultName: null },
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openPanelDialog: (name: string) => dialogs.push(name),
    openSettings: () => {},
    history: { undo: null, redo: null },
  } as unknown as PanelContext
  return { ctx, actions, dialogs }
}

const env = (over: Partial<ContextEnv> = {}): ContextEnv => ({
  price: 100.5,
  precision: 2,
  loaded: true,
  rescaled: false,
  trade,
  chart: { resetView: () => {} },
  copy: () => {},
  addAlert: () => {},
  ask: () => {},
  exportData: () => {},
  ...over,
})

/** 菜单从上到下的一行行字，分隔线写「——」。 */
const outline = (entries: readonly MenuEntry[]): string[] =>
  entries.map((entry) => (entry.type === 'separator' ? '——' : entry.label))
const find = (entries: readonly MenuEntry[], label: string): Item => {
  const found = entries.find((entry): entry is Item => entry.type === 'item' && entry.label === label)
  if (!found) throw new Error(`没有「${label}」：${outline(entries).join(' | ')}`)
  return found
}
beforeAll(() => activateLocale('zh-CN'))

describe('菜单的顺序与分组', () => {
  it('从上到下：重置 ｜ 复制价格 ｜ 提醒与交易 ｜ 问 Agent ｜ 锁定纵向光标 ｜ 对象树 模板 导出图表数据 ｜ 删除 ｜ 设置（#1832）', () => {
    const { ctx } = setup({ layers: [indicator('a'), indicator('b'), compare] })
    expect(outline(contextEntries(ctx, env()))).toEqual([
      '重置图表视图',
      '——',
      '复制价格 100.5',
      '——',
      '在 100.5 添加提醒…',
      '买入 1 @ 100.5 限价',
      '卖出 1 @ 100.5 止损',
      '在 100.5 下单…',
      '——',
      '问 Agent',
      '——',
      '锁定纵向光标',
      '——',
      '对象树…',
      '模板',
      '导出图表数据',
      '——',
      '删除 2 个指标',
      '——',
      '设置…',
    ])
  })

  it('没有指标时没有「删除」，也不留空的一组（不出现连着两条分隔线）', () => {
    for (const layers of [[], [compare]]) {
      const labels = outline(contextEntries(setup({ layers }).ctx, env()))
      expect(labels.some((label) => label.startsWith('删除'))).toBe(false)
      expect(labels.join('|')).not.toContain('——|——')
      expect(labels.indexOf('导出图表数据') + 1).toBe(labels.indexOf('——', labels.indexOf('导出图表数据')))
    }
  })

  it('移出右键的项不再出现（#1832）：它们在工具条、⋮、图例和格子标题右键里各有入口', () => {
    const labels = outline(contextEntries(setup({ layers: [indicator('a')] }).ctx, env()))
    for (const gone of [
      '图型',
      '鼠标',
      '转到日期…',
      '存成回放模板…',
      '品种信息…',
      '克隆图表',
      '添加指标…',
      '数据窗口',
      '隐藏',
      '比例',
      '交易',
      '删除',
    ])
      expect(labels).not.toContain(gone)
  })

  it('右键菜单最多一层二级菜单：二级菜单里不再有二级菜单', () => {
    const entries = contextEntries(setup({ layers: [indicator('a')] }).ctx, env())
    for (const entry of entries)
      if (entry.type === 'submenu') expect(entry.entries.some((inner) => inner.type === 'submenu')).toBe(false)
  })

  it('「问 Agent」（#786）：点了调用 ask，键是表里的 Ctrl/Cmd+I；没有图表数据时照样在', () => {
    let asked = 0
    const entries = contextEntries(setup().ctx, env({ ask: () => (asked += 1), loaded: false, price: null }))
    const item = find(entries, '问 Agent')
    expect(item.keys).toBe('Mod+I')
    expect(item.disabled).toBeUndefined()
    item.onSelect()
    expect(asked).toBe(1)
  })

  it('快捷键照表标在项上', () => {
    const entries = contextEntries(setup().ctx, env())
    expect(find(entries, '重置图表视图').keys).toBe('Alt+R')
    expect(find(entries, '在 100.5 添加提醒…').keys).toBe('Alt+A')
    expect(find(entries, '对象树…').keys).toBe('Alt+Shift+O')
    expect(find(entries, '设置…').keys).toBe('?')
  })
})

describe('复制价格', () => {
  it('价格 ≥ 1000：菜单上带千分位，进剪贴板的不带', () => {
    const { ctx } = setup()
    const copied: string[] = []
    const entries = contextEntries(ctx, env({ price: 105560.6, precision: 1, copy: (text) => copied.push(text) }))
    const copy = find(entries, '复制价格 105,560.6')
    expect(find(entries, '在 105,560.6 添加提醒…')).toBeDefined()
    copy.onSelect()
    expect(copied).toEqual(['105560.6'])
  })

  it('复制指针那一价，按品种精度补足位数', () => {
    const copied: string[] = []
    const entries = contextEntries(setup().ctx, env({ price: 100.5, precision: 2, copy: (text) => copied.push(text) }))
    find(entries, '复制价格 100.5').onSelect()
    expect(copied).toEqual(['100.50'])
  })

  it('指针不在价格上：灰着，写没有图表数据，提醒写成不带价', () => {
    const copied: string[] = []
    const entries = contextEntries(setup().ctx, env({ price: null, copy: (text) => copied.push(text) }))
    const copy = find(entries, '复制价格')
    expect(copy).toMatchObject({ disabled: true, hint: '没有图表数据' })
    copy.onSelect()
    expect(find(entries, '添加提醒…')).toBeTruthy()
  })
})

describe('提醒与交易', () => {
  it('提醒带指针那一价；没选品种灰着', () => {
    const prices: (number | null)[] = []
    const entries = contextEntries(setup().ctx, env({ addAlert: (price) => prices.push(price) }))
    find(entries, '在 100.5 添加提醒…').onSelect()
    expect(prices).toEqual([100.5])
    const none = contextEntries(setup({ symbol: null }).ctx, env())
    expect(find(none, '在 100.5 添加提醒…').disabled).toBe(true)
  })

  it('后复权（图上的价乘了复权因子）：在指针价加提醒灰着，写原因（#460）', () => {
    expect(find(contextEntries(setup().ctx, env()), '在 100.5 添加提醒…')).toMatchObject({ disabled: false })
    expect(find(contextEntries(setup().ctx, env({ rescaled: true })), '在 100.5 添加提醒…')).toMatchObject({
      disabled: true,
      hint: '后复权时图上的价不是成交价，切回不复权或前复权再下单',
    })
  })

  it('买卖项原样放在提醒后面（它们的写法与动作在 trade-menu.ts）', () => {
    const labels = outline(contextEntries(setup().ctx, env()))
    expect(labels.slice(labels.indexOf('在 100.5 添加提醒…'), labels.indexOf('在 100.5 添加提醒…') + 4)).toEqual([
      '在 100.5 添加提醒…',
      '买入 1 @ 100.5 限价',
      '卖出 1 @ 100.5 止损',
      '在 100.5 下单…',
    ])
  })
})

describe('转到日期与光标菜单（右键里没有了，绘图栏仍用）', () => {
  it('转到日期打开转到日期窗；没选品种灰着', () => {
    const { ctx, dialogs } = setup()
    const entry = find([goToDateEntry(ctx, '转到日期…')], '转到日期…')
    entry.onSelect()
    expect(dialogs).toEqual(['goToDate'])
    expect(entry.keys).toBe('Alt+G')
    expect(goToDateEntry(setup({ symbol: null }).ctx)).toMatchObject({ disabled: true, hint: '没有图表数据' })
  })

  it('长按显示数值浮窗：没设过算开着，选了关掉；关着时选了打开', () => {
    const on = setup()
    expect(find([valuesTooltipEntry(on.ctx)], '长按显示数值浮窗').checked).toBe(true)
    find([valuesTooltipEntry(on.ctx)], '长按显示数值浮窗').onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'valuesTooltip', value: false }])
    const off = setup({ settings: { valuesTooltip: false } })
    expect(find([valuesTooltipEntry(off.ctx)], '长按显示数值浮窗').checked).toBe(false)
    find([valuesTooltipEntry(off.ctx)], '长按显示数值浮窗').onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'valuesTooltip', value: true }])
  })
})

describe('删除、导出、重置', () => {
  it('删除 N 个指标：只删指标，比较的品种留着', () => {
    const { ctx, actions } = setup({ layers: [indicator('a'), compare, indicator('b')] })
    find(contextEntries(ctx, env()), '删除 2 个指标').onSelect()
    expect(actions).toEqual([
      { type: 'layer', id: 'a', remove: true },
      { type: 'layer', id: 'b', remove: true },
    ])
  })

  it('删除全部绘图和指标：只删指标，比较的品种留着（#2021 审查）', () => {
    const { ctx, actions } = setup({ layers: [indicator('a'), compare, indicator('b')] })
    removeDrawingsAndIndicators(ctx)
    expect(actions).toEqual([
      { type: 'layer', id: 'a', remove: true },
      { type: 'layer', id: 'b', remove: true },
    ])
  })

  it('导出图表数据：没载入柱时灰着', () => {
    let exported = 0
    const entries = contextEntries(setup().ctx, env({ exportData: () => (exported += 1) }))
    find(entries, '导出图表数据').onSelect()
    expect(exported).toBe(1)
    expect(find(contextEntries(setup().ctx, env({ loaded: false })), '导出图表数据')).toMatchObject({
      disabled: true,
      hint: '没有图表数据',
    })
  })

  it('重置图表视图：图没连上时灰着', () => {
    let reset = 0
    find(contextEntries(setup().ctx, env({ chart: { resetView: () => (reset += 1) } })), '重置图表视图').onSelect()
    expect(reset).toBe(1)
    expect(find(contextEntries(setup().ctx, env({ chart: null })), '重置图表视图').disabled).toBe(true)
  })
})

describe('图表工具条（#4055）', () => {
  it('带字的按钮连着排、各带图标：中间不夹纯图标，免得被认成字的图标', () => {
    const ids = (chartSpec.tools ?? []).map((tool) => tool.id)
    const at = ids.indexOf('indicators')
    expect(ids.slice(at, at + 3)).toEqual(['indicators', 'strategies', 'overlays'])
  })
})

describe('菜单最多两层（#1832）', () => {
  // 一层二级菜单 = 深度 1：二级菜单里不许再有二级菜单。
  const depth = (entries: readonly MenuEntry[]): number =>
    Math.max(0, ...entries.map((entry) => (entry.type === 'submenu' ? 1 + depth(entry.entries) : 0)))

  it('工具条上的热力开关与覆盖层共用设置，工具条收起后只留一份菜单项', () => {
    const { ctx, actions } = setup({ settings: { heatmapLayer: true } })
    const tools = chartSpec.tools ?? []
    const button = tools.find((tool) => tool.id === 'heatmapLayer')!.render(ctx)
    if (!isValidElement<{ pressed: boolean; onClick(): void; hotkey: string }>(button)) throw new Error('缺少热力开关')
    expect(button.props).toMatchObject({ pressed: true, hotkey: 'chart.heatmapLayer' })
    button.props.onClick()
    const entries = overflowEntries(
      ctx,
      tools.filter((tool) => ['heatmapLayer', 'overlays'].includes(tool.id)),
    )
    expect(outline(entries)).toEqual(['叠加品种…', '订单簿热力'])
    find(entries, '订单簿热力').onSelect()
    expect(actions).toEqual(Array(2).fill({ type: 'set', key: 'heatmapLayer', value: false }))
  })

  it('双图工具栏只能多放一个图标时，优先保留回放，热力仍可从覆盖层打开', () => {
    const tools = (chartSpec.tools ?? []).filter((tool) => ['heatmapLayer', 'replay'].includes(tool.id))
    expect(foldTools(tools, () => 1, 1)).toEqual(new Set(['heatmapLayer']))
  })

  it('图上右键最多一层二级菜单；⋮ 里的撤销 / 重做、覆盖层是平铺的项，不再是二级菜单', () => {
    const { ctx } = setup({ layers: [indicator('a')] })
    expect(depth(contextEntries(ctx, env()))).toBeLessThanOrEqual(1)
    const flat = overflowEntries(
      ctx,
      chartSpec.tools?.filter((tool) => tool.id === 'undoRedo' || tool.id === 'overlays') ?? [],
    )
    expect(outline(flat)).toEqual(['叠加品种…', '订单簿热力', '——', '撤销', '重做'])
    expect(depth(flat)).toBe(0)
  })
})
