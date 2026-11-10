// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { resolveSettings } from '../kit/config'
import type { Layer, MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { chartTypeEntries } from './chart-type-menu'
import { COMPARE_REF } from './compare'
import { contextEntries, goToDateEntry, mouseEntries, type ContextEnv } from './context-menu'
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
    clone?: (() => void) | null
    group?: 'A' | null
    crosshair?: boolean
    symbol?: string | null
  } = {},
) {
  const actions: PanelAction[] = []
  const dialogs: string[] = []
  let cloned = 0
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
    clone:
      options.clone === undefined
        ? () => {
            cloned += 1
          }
        : options.clone,
  } as unknown as PanelContext
  return { ctx, actions, dialogs, cloned: () => cloned }
}

const env = (over: Partial<ContextEnv> = {}): ContextEnv => ({
  price: 100.5,
  precision: 2,
  time: 1_700_000_000_000,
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
const sub = (entries: readonly MenuEntry[], label: string): MenuEntry[] => {
  const found = entries.find((entry) => entry.type === 'submenu' && entry.label === label)
  if (found?.type !== 'submenu') throw new Error(`没有子菜单「${label}」`)
  return found.entries
}

beforeAll(() => activateLocale('zh-CN'))

describe('菜单的顺序与分组', () => {
  it('从上到下：重置 ｜ 复制价格 ｜ 提醒与交易 ｜ 问 Agent ｜ 锁定纵向光标 ｜ 图型 鼠标 转到日期 ｜ 品种信息 对象树 模板 ｜ 删除 ｜ 克隆 导出 ｜ 设置', () => {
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
      '图型',
      '鼠标',
      '转到日期…',
      '存成回放模板…',
      '——',
      '品种信息…',
      '对象树…',
      '模板',
      '——',
      '删除 2 个指标',
      '——',
      '克隆图表',
      '导出图表数据',
      '——',
      '设置…',
    ])
  })

  it('没有指标时没有「删除」，也不留空的一组（不出现连着两条分隔线）', () => {
    for (const layers of [[], [compare]]) {
      const labels = outline(contextEntries(setup({ layers }).ctx, env()))
      expect(labels.some((label) => label.startsWith('删除'))).toBe(false)
      expect(labels.join('|')).not.toContain('——|——')
      expect(labels.indexOf('模板') + 1).toBe(labels.indexOf('——', labels.indexOf('模板')))
    }
  })

  it('TradingView 菜单里没有的四项不再出现：添加指标、数据窗口、隐藏、比例', () => {
    const labels = outline(contextEntries(setup({ layers: [indicator('a')] }).ctx, env()))
    for (const gone of ['添加指标…', '数据窗口', '隐藏', '比例', '交易', '删除']) expect(labels).not.toContain(gone)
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
    expect(find(entries, '转到日期…').keys).toBe('Alt+G')
    expect(find(entries, '对象树…').keys).toBe('Alt+Shift+O')
    expect(find(entries, '设置…').keys).toBe('?')
  })
})

describe('品种信息', () => {
  it('打开品种信息窗；没选品种时灰掉', () => {
    const { ctx, dialogs } = setup()
    find(contextEntries(ctx, env()), '品种信息…').onSelect()
    expect(dialogs).toEqual(['symbolInfo'])
    expect(find(contextEntries(setup({ symbol: null }).ctx, env()), '品种信息…').disabled).toBe(true)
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

describe('图型、鼠标、转到日期', () => {
  it('图型 ▸ 是工具条图型下拉的同一份项（含 Shift 键）', () => {
    const { ctx } = setup()
    const menu = sub(contextEntries(ctx, env()), '图型')
    expect(outline(menu)).toEqual(outline(chartTypeEntries(ctx)))
    expect(find(menu, '线').keys).toBe('Shift+L')
    find(menu, '线').onSelect()
  })

  it('图型 ▸ 里选「线」：设置里的图型换成线', () => {
    const { ctx, actions } = setup()
    find(sub(contextEntries(ctx, env()), '图型'), '线').onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'chartType', value: 'line' }])
  })

  it('转到日期… 打开转到日期窗，跟工具条同一项；没选品种灰着', () => {
    const { ctx, dialogs } = setup()
    const entry = find(contextEntries(ctx, env()), '转到日期…')
    entry.onSelect()
    expect(dialogs).toEqual(['goToDate'])
    expect({ ...goToDateEntry(ctx, '转到日期…'), onSelect: undefined }).toEqual({ ...entry, onSelect: undefined })
    expect(find([goToDateEntry(ctx)], '转到日期')).toBeTruthy()
    expect(find(contextEntries(setup({ symbol: null }).ctx, env()), '转到日期…')).toMatchObject({
      disabled: true,
      hint: '没有图表数据',
    })
  })

  it('鼠标 ▸：指针三项、同步十字线、长按数值浮窗，分隔线，滚轮只有缩放', () => {
    const { ctx, actions } = setup({ settings: { cursor: 'dot' } })
    const menu = sub(contextEntries(ctx, env()), '鼠标')
    expect(outline(menu)).toEqual(['十字线', '圆点', '箭头', '同步十字线', '长按显示数值浮窗', '——', '滚轮缩放'])
    expect(find(menu, '圆点').checked).toBe(true)
    expect(find(menu, '十字线').checked).toBe(false)
    find(menu, '箭头').onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'cursor', value: 'arrow' }])
    expect(find(menu, '滚轮缩放').checked).toBe(true)
  })

  it('长按显示数值浮窗：没设过算开着，选了关掉；关着时选了打开', () => {
    const on = setup()
    expect(find(mouseEntries(on.ctx), '长按显示数值浮窗').checked).toBe(true)
    find(mouseEntries(on.ctx), '长按显示数值浮窗').onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'valuesTooltip', value: false }])
    const off = setup({ settings: { valuesTooltip: false } })
    expect(find(mouseEntries(off.ctx), '长按显示数值浮窗').checked).toBe(false)
    find(mouseEntries(off.ctx), '长按显示数值浮窗').onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'valuesTooltip', value: true }])
  })

  it('同步十字线对到联动组的同步开关：照开关打勾，选了切换；不在联动组写原因', () => {
    const off = setup()
    const offMenu = mouseEntries(off.ctx)
    expect(find(offMenu, '同步十字线')).toMatchObject({ checked: false, hint: '要先加入联动组' })
    find(offMenu, '同步十字线').onSelect()
    expect(off.actions).toEqual([{ type: 'sync', flag: 'crosshair', value: true }])
    const on = setup({ group: 'A', crosshair: true })
    const entry = find(mouseEntries(on.ctx), '同步十字线')
    expect(entry).toMatchObject({ checked: true, hint: undefined })
    entry.onSelect()
    expect(on.actions).toEqual([{ type: 'sync', flag: 'crosshair', value: false }])
  })
})

describe('删除、克隆、导出', () => {
  it('删除 N 个指标：只删指标，比较的品种留着', () => {
    const { ctx, actions } = setup({ layers: [indicator('a'), compare, indicator('b')] })
    find(contextEntries(ctx, env()), '删除 2 个指标').onSelect()
    expect(actions).toEqual([
      { type: 'layer', id: 'a', remove: true },
      { type: 'layer', id: 'b', remove: true },
    ])
  })

  it('克隆图表走面板的克隆动作；格子满了灰着', () => {
    const { ctx, cloned } = setup()
    find(contextEntries(ctx, env()), '克隆图表').onSelect()
    expect(cloned()).toBe(1)
    const full = setup({ clone: null })
    const entry = find(contextEntries(full.ctx, env()), '克隆图表')
    expect(entry).toMatchObject({ disabled: true, hint: '格子已满' })
    entry.onSelect()
    expect(full.cloned()).toBe(0)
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
