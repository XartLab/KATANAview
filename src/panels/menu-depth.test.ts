// SPDX-License-Identifier: AGPL-3.0-only
import { parseDrawings } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { resolveSettings } from './kit/config'
import type { MenuEntry, PanelContext, PanelSpec } from './kit/types'
import { CATALOG_ITEMS } from './catalog'
import { contextEntries, type ContextEnv } from './chart/context-menu'
import { drawingEntries } from './chart/drawing-context-menu'
import { priceAxisEntries, secondaryAxisEntries } from './chart/price-scale'
import { timeAxisEntries } from './chart/time-axis-menu'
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
    openSettings: () => {},
    history: { undo: null, redo: null },
    clone: () => {},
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
