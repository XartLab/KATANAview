// SPDX-License-Identifier: AGPL-3.0-only
import { parseDrawings } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { resolveSettings } from './kit/config'
import type { MenuEntry, PanelContext, PanelSpec } from './kit/types'
import { CATALOG_ITEMS } from './catalog'
import { contextEntries, type ContextEnv } from './chart/context-menu'
import { drawingEntries } from './chart/drawings/drawing-context-menu'
import { priceAxisEntries, secondaryAxisEntries } from './chart/appearance/price-scale'
import { timeAxisEntries } from './chart/appearance/time-axis-menu'
import { panelMenuEntries, type PanelWindow } from './panel-menu'
import { isBuilt, specFor } from './registry'

// 菜单最多两层的数据层断言（#1832）：scripts/menu-structure.test.ts 只数 JSX 的 SubmenuRoot，看不到 MenuEntries 递归的 entry.entries。
// 这里对数据驱动的菜单项递归数二级菜单的嵌套：弹层本身算第一层（右键菜单、面板的 ⋮），其中的 submenu 是第二层，所以 submenu 里不许再有 submenu。
// 工具条自己的下拉（tool.render）本身是一层，它里面保留一层 submenu 也是两层，不在这里管；这里管的是进 ⋮ 的 tool.menu / tool.menuItems。

beforeAll(() => activateLocale('zh-CN'))

/** 一组菜单项里 submenu 最深嵌了几层（没有 submenu 是 0）。 */
function submenuNesting(entries: readonly MenuEntry[]): number {
  return Math.max(0, ...entries.map((entry) => (entry.type === 'submenu' ? 1 + submenuNesting(entry.entries) : 0)))
}

/** 走到最深的那条 submenu 路径，失败时报出来。 */
function deepestPath(entries: readonly MenuEntry[]): string[] {
  let best: string[] = []
  for (const entry of entries) {
    if (entry.type !== 'submenu') continue
    const path = [entry.label, ...deepestPath(entry.entries)]
    if (path.length > best.length) best = path
  }
  return best
}

const fakeCtx = (spec: PanelSpec): PanelContext =>
  ({
    settings: resolveSettings(spec, {} as never),
    spec,
    instance: {
      id: 'w',
      symbol: 'SIM1USDT-PERP.SIM',
      group: 'A',
      config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
    },
    sync: { interval: false, crosshair: false, time: false },
    templates: { items: {}, defaultName: null },
    dispatch: () => ({ ok: true }),
    openPanelDialog: () => {},
    pane: { fullscreen: false, toggleFullscreen: () => {} },
    openSettings: () => {},
    history: { undo: null, redo: null },
  }) as unknown as PanelContext

describe('submenuNesting 认得出嵌套', () => {
  const item = (label: string): MenuEntry => ({ type: 'item', label, onSelect: () => {} })
  it('没有 / 一层 / 两层', () => {
    expect(submenuNesting([item('a')])).toBe(0)
    expect(submenuNesting([{ type: 'submenu', label: 's', entries: [item('a')] }])).toBe(1)
    expect(
      submenuNesting([
        { type: 'submenu', label: 's', entries: [{ type: 'submenu', label: 't', entries: [item('a')] }] },
      ]),
    ).toBe(2)
  })
})

describe('面板 ⋮ 里的工具项最多一层 submenu', () => {
  const specs = [...new Set(CATALOG_ITEMS.map((item) => item.kind))].filter(isBuilt).map(specFor)
  it('扫得到面板和工具（防止登记表搬走后扫了个空）', () => {
    expect(specs.length).toBeGreaterThan(10)
    expect(specs.flatMap((spec) => spec.tools ?? []).length).toBeGreaterThan(30)
  })
  for (const spec of specs) {
    it(`${spec.kind}`, () => {
      const ctx = fakeCtx(spec)
      const tooDeep: string[] = []
      for (const tool of spec.tools ?? []) {
        const entries = tool.menuItems?.(ctx) ?? (tool.menu ? [tool.menu(ctx)] : [])
        if (submenuNesting(entries) > 1) tooDeep.push(`${tool.id}: ${deepestPath(entries).join(' › ')}`)
      }
      expect(tooDeep).toEqual([])
    })
  }
})

const noop = () => {}
const win: PanelWindow = {
  catalog: [],
  hasPanel: true,
  add: noop,
  maximize: noop,
  maximized: false,
  canMaximize: true,
  rename: noop,
  replace: noop,
  clone: noop,
  canClone: true,
  move: noop,
  canMove: { left: true, right: true, up: true, down: true },
  split: noop,
  canSplit: true,
  merge: noop,
  canMerge: { left: true, right: true, up: true, down: true },
  open: noop,
  canOpen: true,
  close: noop,
  canClose: true,
  closeOthers: noop,
  hasOtherPanes: true,
  closeAll: noop,
}

describe('面板菜单（⋮ 与标题右键共用）最多一层 submenu，五组齐全', () => {
  const specs = [...new Set(CATALOG_ITEMS.map((item) => item.kind))].filter(isBuilt).map(specFor)
  /** 按分隔线切成组，每组只留项的名字。 */
  const groups = (entries: readonly MenuEntry[]) =>
    entries
      .reduce<string[][]>(
        (all, entry) => {
          if (entry.type === 'separator') all.push([])
          else all[all.length - 1].push(entry.label)
          return all
        },
        [[]],
      )
      .filter((group) => group.length)
  for (const spec of specs) {
    it(`${spec.kind}`, () => {
      const entries = panelMenuEntries(fakeCtx(spec), win)
      expect(deepestPath(entries).length).toBeLessThanOrEqual(1)
      const names = groups(entries)
      expect(names).toHaveLength(5)
      expect(names[0][0]).toBe('设置…')
      expect(names[1]).toEqual(['联动组'])
      expect(names[2]).toEqual([
        '重命名…',
        '替换面板',
        '添加面板',
        '克隆面板',
        '移到左边',
        '移到右边',
        '移到上边',
        '移到下边',
        '拆分与合并',
      ])
      expect(names[3]).toEqual(['最大化', '在新窗口中打开', '在新标签页中打开'])
      expect(names[4]).toEqual(['关闭', '关闭其他', '关闭所有'])
      // 有模板的面板第一组里有「模板」，没有的不放
      expect(names[0].includes('模板')).toBe((spec.tools ?? []).some((tool) => tool.id === 'templates'))
    })
  }
  it('点面板菜单只引用这一格的对象；空格和会话自己不发问', () => {
    const picked: string[] = []
    const entries = (ctx: PanelContext | null) =>
      panelMenuEntries(ctx, { ...win, ask: (from) => picked.push(from.instance.id) })
    const ask = (ctx: PanelContext | null) => entries(ctx).find((e) => e.type === 'item' && e.label === '问此面板')
    const action = ask(fakeCtx(specFor('orderBook')))
    if (action?.type === 'item') action.onSelect()
    expect(picked).toEqual(['w'])
    expect(ask(null)).toBeUndefined()
    expect(ask(fakeCtx(specFor('aliceSession')))).toBeUndefined()
  })

  it('不可用的项照窗口的状态置灰', () => {
    const off = panelMenuEntries(fakeCtx(specFor('chart')), {
      ...win,
      canClone: false,
      canOpen: false,
      canClose: false,
      hasOtherPanes: false,
    })
    const disabled = off.flatMap((entry) => (entry.type === 'item' && entry.disabled ? [entry.label] : []))
    expect(disabled).toEqual(['克隆面板', '在新窗口中打开', '在新标签页中打开', '关闭', '关闭其他'])
  })
  it('移到四个方向、拆分与合并 › 里的项照格子在版面里的位置置灰', () => {
    const picked: string[] = []
    const entries = panelMenuEntries(fakeCtx(specFor('chart')), {
      ...win,
      canMove: { left: false, right: true, up: false, down: true },
      canSplit: false,
      canMerge: { left: false, right: false, up: true, down: false },
      merge: (direction) => picked.push(direction),
    })
    const disabled = (list: readonly MenuEntry[]) =>
      list.flatMap((entry) => (entry.type === 'item' && entry.disabled ? [entry.label] : []))
    expect(disabled(entries)).toEqual(['移到左边', '移到上边'])
    const sub = entries.find((entry) => entry.type === 'submenu' && entry.label === '拆分与合并')
    if (sub?.type !== 'submenu') throw new Error('没有「拆分与合并」')
    expect(disabled(sub.entries)).toEqual([
      '向右拆分',
      '向下拆分',
      '跟左边的格子合并',
      '跟右边的格子合并',
      '跟下边的格子合并',
    ])
    const up = sub.entries.find((entry) => entry.type === 'item' && entry.label === '跟上边的格子合并')
    if (up?.type === 'item') up.onSelect()
    expect(picked).toEqual(['up'])
  })
  it('空格子只剩窗口级的三组，重命名置灰', () => {
    const entries = panelMenuEntries(null, { ...win, hasPanel: false, hasOtherPanes: false })
    expect(groups(entries).map((group) => group.length)).toEqual([8, 3, 3])
    const rename = entries.find((entry) => entry.type === 'item' && entry.label === '重命名…')
    expect(rename).toMatchObject({ disabled: true })
  })
})

describe('图表的右键菜单、价格轴、时间轴最多一层 submenu', () => {
  const spec = specFor('chart')
  const ctx = fakeCtx(spec)
  const env: ContextEnv = {
    price: 100.5,
    precision: 2,
    loaded: true,
    rescaled: false,
    trade: [],
    chart: { resetView: () => {} },
    copy: () => {},
    addAlert: () => {},
    ask: () => {},
    exportData: () => {},
  }
  const drawn = parseDrawings([
    {
      id: 'd1',
      kind: 'trend-line',
      points: [
        { time: 1000, price: 100 },
        { time: 2000, price: 110 },
      ],
      style: { color: '#2962ff', lineWidth: 2 },
    },
  ])
  it.each([
    ['图表右键', () => contextEntries(ctx, env)],
    ['图表右键（落在绘图上）', () => contextEntries(ctx, { ...env, drawing: { clicked: drawn[0], selected: drawn } })],
    ['绘图的右键', () => drawingEntries(ctx, { clicked: drawn[0], selected: drawn })],
    ['价格轴', () => priceAxisEntries(ctx, undefined)],
    ['副价格轴', () => secondaryAxisEntries(ctx)],
    ['时间轴', () => timeAxisEntries(ctx, undefined)],
  ])('%s', (_name, make) => {
    const entries = make()
    expect(deepestPath(entries).length).toBeLessThanOrEqual(1)
  })
})
