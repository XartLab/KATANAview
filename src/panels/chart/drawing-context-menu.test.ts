// SPDX-License-Identifier: AGPL-3.0-only
import { drawingLayer, parseDrawings, type Drawing } from '@katanaview/chart'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelContext } from '../kit/types'
import { attachDrawingLayer, detachDrawingLayer, liveDrawings, selectedDrawings } from './chart-drawings'
import { contextEntries, type ContextEnv } from './context-menu'
import { drawingEntries, menuGroup } from './drawing-context-menu'
import { chartSpec } from './spec'

// 右键点在绘图上：图表菜单最前面多出画图那一节（照 OpenTrader 的 DrawingContextMenu）。

type Item = Extract<MenuEntry, { type: 'item' }>
const line = (id: string, extra: Record<string, unknown> = {}): Drawing =>
  parseDrawings([
    {
      id,
      kind: 'trend-line',
      points: [
        { time: 1000, price: 100 },
        { time: 2000, price: 110 },
      ],
      style: { color: '#2962ff', lineWidth: 2 },
      ...extra,
    },
  ])[0]

const note = (id: string, extra: Record<string, unknown> = {}): Drawing =>
  parseDrawings([
    {
      id,
      kind: 'text',
      points: [{ time: 1000, price: 100 }],
      style: { color: '#2962ff', lineWidth: 1 },
      text: 'ABC',
      ...extra,
    },
  ])[0]

const outline = (entries: readonly MenuEntry[]): string[] =>
  entries.map((entry) => (entry.type === 'separator' ? '——' : entry.label))
const item = (entries: readonly MenuEntry[], label: string): Item => {
  const found = entries.find((entry): entry is Item => entry.type === 'item' && entry.label === label)
  if (!found) throw new Error(`没有「${label}」：${outline(entries).join(' | ')}`)
  return found
}
const order = (panel: string) => liveDrawings(panel).map((d) => d.id)

beforeAll(() => activateLocale('zh-CN'))

let unmount: (() => void) | null = null
afterEach(() => unmount?.())

function setup(panel: string, list: Drawing[]) {
  const layer = drawingLayer({ onChange: () => {}, onToolDone: () => {}, timeZone: () => 'UTC' })
  layer.setDrawings(list)
  attachDrawingLayer(panel, layer, () => {})
  unmount = () => detachDrawingLayer(panel, layer)
  const dialogs: string[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, {} as never),
    spec: chartSpec,
    instance: {
      id: panel,
      symbol: 'SIM1USDT-PERP.SIM',
      group: null,
      config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
    },
    sync: { interval: false, crosshair: false, time: false },
    templates: { items: {}, defaultName: null },
    dispatch: () => ({ ok: true }),
    openPanelDialog: (name: string) => dialogs.push(name),
    openSettings: () => {},
    clone: null,
  } as unknown as PanelContext
  return { ctx, layer, dialogs }
}

describe('画图那一节', () => {
  it('从上到下：层次 ｜ 克隆 复制 ｜ 锁定 隐藏 删除 ｜ 绘图设置', () => {
    const { ctx } = setup('m1', [line('a')])
    const a = liveDrawings('m1')[0]
    expect(outline(drawingEntries(ctx, { clicked: a, selected: [a] }))).toEqual([
      '层次',
      '——',
      '克隆',
      '复制',
      '——',
      '锁定',
      '隐藏',
      '删除',
      '——',
      '绘图设置…',
    ])
  })

  it('并进图表菜单：最前面是画图那一节，然后一条分隔线，接图表自己的项；不在绘图上时没有这一节', () => {
    const { ctx } = setup('m2', [line('a')])
    const a = liveDrawings('m2')[0]
    const base: ContextEnv = {
      price: 100.5,
      precision: 2,
      time: 1,
      loaded: true,
      rescaled: false,
      trade: [],
      chart: { resetView: () => {} },
      copy: () => {},
      addAlert: () => {},
      ask: () => {},
      exportData: () => {},
    }
    const without = outline(contextEntries(ctx, base))
    const withDrawing = outline(contextEntries(ctx, { ...base, drawing: { clicked: a, selected: [] } }))
    expect(without).not.toContain('克隆')
    expect(withDrawing.slice(0, 1)).toEqual(['层次'])
    expect(withDrawing.filter((label) => label === '对象树…')).toHaveLength(1)
    // 右键落在绘图上只出画图的项，末尾一条分隔线加对象树，不接图表自己的项（照 TradingView）。
    expect(withDrawing.slice(-2)).toEqual(['——', '对象树…'])
    for (const label of ['重置图表视图', '图型', '克隆图表', '导出图表数据', '设置…'])
      expect(withDrawing).not.toContain(label)
    expect(without).toContain('克隆图表')
  })

  it('克隆：多一个绘图，克隆出来的选中；多选时每个都克隆', () => {
    const { ctx, layer } = setup('m3', [line('a'), line('b'), line('c')])
    const [a, , c] = liveDrawings('m3')
    layer.select(['a', 'c'])
    item(drawingEntries(ctx, { clicked: a, selected: [a, c] }), '克隆').onSelect()
    expect(liveDrawings('m3')).toHaveLength(5)
    expect(selectedDrawings('m3')).toHaveLength(2)
  })

  it('锚定到窗格：只对文字、图钉、表格出现，多选里有不可锚定的就没有；已锚定的显示勾选', () => {
    const { ctx } = setup('m3a', [note('t'), note('u', { anchored: { x: 0.2, y: 0.4 } }), line('a')])
    const [t, u, a] = liveDrawings('m3a')
    const labels = (clicked: Drawing, selected: Drawing[]) => outline(drawingEntries(ctx, { clicked, selected }))
    expect(labels(t, [t])).toContain('锚定到窗格')
    expect(labels(a, [a])).not.toContain('锚定到窗格')
    expect(labels(t, [t, a])).not.toContain('锚定到窗格')
    expect(labels(t, [t, u])).toContain('锚定到窗格')
    expect(item(drawingEntries(ctx, { clicked: t, selected: [t] }), '锚定到窗格').checked).toBe(false)
    expect(item(drawingEntries(ctx, { clicked: u, selected: [u] }), '锚定到窗格').checked).toBe(true)
    expect(item(drawingEntries(ctx, { clicked: t, selected: [t, u] }), '锚定到窗格').checked).toBe(false)
  })

  it('点中的不在选中里时只动它自己', () => {
    const [a, b] = [line('a'), line('b')]
    expect(menuGroup(b, [a]).map((d) => d.id)).toEqual(['b'])
    expect(menuGroup(a, [a, b]).map((d) => d.id)).toEqual(['a', 'b'])
  })

  it('锁定、隐藏看点中的那个现在的状态，整组翻；翻回来标签跟着变', () => {
    const { ctx } = setup('m4', [line('a'), line('b', { locked: true })])
    const [a, b] = liveDrawings('m4')
    const entries = drawingEntries(ctx, { clicked: a, selected: [a, b] })
    item(entries, '锁定').onSelect()
    expect(liveDrawings('m4').map((d) => d.locked)).toEqual([true, true])
    const [la] = liveDrawings('m4')
    item(drawingEntries(ctx, { clicked: la, selected: [la] }), '解锁').onSelect()
    expect(liveDrawings('m4')[0].locked).toBe(false)
    const [ha] = liveDrawings('m4')
    item(drawingEntries(ctx, { clicked: ha, selected: [ha] }), '隐藏').onSelect()
    expect(liveDrawings('m4')[0].hidden).toBe(true)
    expect(item(drawingEntries(ctx, { clicked: liveDrawings('m4')[0], selected: [] }), '显示').label).toBe('显示')
  })

  it('删除：锁定的不删，全是锁定的就灰着', () => {
    const { ctx } = setup('m5', [line('a'), line('b', { locked: true })])
    const [a, b] = liveDrawings('m5')
    expect(item(drawingEntries(ctx, { clicked: b, selected: [b] }), '删除').disabled).toBe(true)
    item(drawingEntries(ctx, { clicked: a, selected: [a, b] }), '删除').onSelect()
    expect(order('m5')).toEqual(['b'])
  })

  it('层次：置顶置底挪到头，已经在头上的灰着；多选时彼此的次序不变', () => {
    const { ctx } = setup('m6', [line('a'), line('b'), line('c'), line('d')])
    const sub = (clicked: Drawing, selected: Drawing[]) => {
      const layers = drawingEntries(ctx, { clicked, selected }).find((e) => e.type === 'submenu')
      if (layers?.type !== 'submenu') throw new Error('没有层次')
      return layers.entries
    }
    let [a, b, c, d] = liveDrawings('m6')
    expect(item(sub(d, [d]), '置于顶层').disabled).toBe(true)
    expect(item(sub(a, [a]), '置于底层').disabled).toBe(true)
    item(sub(a, [a]), '置于顶层').onSelect()
    expect(order('m6')).toEqual(['b', 'c', 'd', 'a'])
    ;[b, c, d, a] = liveDrawings('m6')
    item(sub(b, [b, d]), '置于顶层').onSelect()
    expect(order('m6')).toEqual(['c', 'a', 'b', 'd'])
    ;[c, a, b, d] = liveDrawings('m6')
    item(sub(a, [a]), '上移一层').onSelect()
    expect(order('m6')).toEqual(['c', 'b', 'a', 'd'])
    ;[c, b, a, d] = liveDrawings('m6')
    item(sub(d, [d]), '下移一层').onSelect()
    expect(order('m6')).toEqual(['c', 'b', 'd', 'a'])
    expect(item(sub(c, [c]), '置于底层').disabled).toBe(true)
  })

  it('绘图设置…打开这个绘图的设置窗；这一节不再放对象树…（图表菜单自己有）', () => {
    const { ctx, dialogs } = setup('m7', [line('a')])
    const a = liveDrawings('m7')[0]
    const entries = drawingEntries(ctx, { clicked: a, selected: [a] })
    expect(outline(entries)).not.toContain('对象树…')
    expect(item(entries, '绘图设置…').disabled).toBeUndefined()
    item(entries, '绘图设置…').onSelect()
    expect(dialogs).toEqual(['drawingSettings'])
  })
})
