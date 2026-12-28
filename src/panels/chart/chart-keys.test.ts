// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { PanelAction, PanelContext } from '../kit/types'
import { hotkeyKeys, matchHotkey, type KeyEventLike } from '../../hotkeys/match'
import { chartModeKey, runChartModeKey } from './chart-keys'
import { ALL_DRAWING_TOOLS } from './drawings/drawings'
import { CHART_TYPE_HOTKEYS, FOOTPRINT_PRESETS } from './shared'
import { chartSpec } from './spec'

// 图型与足迹内容的快捷键（#222，照 ATAS X）。按键的判断是纯函数；"按下去真的改了设置"这一步在浏览器测试里再走一遍（e2e/chart-types.spec.ts）。

const press = (combo: string): KeyEventLike => {
  const parts = combo.split('+')
  const letter = parts.at(-1)!
  return {
    key: parts.includes('Shift') ? letter : letter.toLowerCase(),
    code: `Key${letter}`,
    shiftKey: parts.includes('Shift'),
    altKey: parts.includes('Alt'),
    ctrlKey: parts.includes('Ctrl'),
    metaKey: parts.includes('Meta'),
  }
}

function fakeCtx(settings: Record<string, string> = {}) {
  const actions: PanelAction[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}

/** 按一下键，返回面板发出的修改（不是图型 / 足迹内容的键返回 null）。 */
function dispatched(combo: string, settings: Record<string, string> = {}) {
  const key = chartModeKey(press(combo))
  if (!key) return null
  const { ctx, actions } = fakeCtx(settings)
  runChartModeKey(ctx, key)
  return actions
}

describe('图型的快捷键（Shift + 字母，照 ATAS X 的 Mode 子菜单）', () => {
  it.each([
    ['Shift+C', 'candles'],
    ['Shift+K', 'footprint'],
    ['Shift+T', 'hollow'],
    ['Shift+L', 'line'],
    ['Shift+O', 'bars'],
    ['Shift+H', 'hidden'],
    ['Shift+M', 'area'],
  ])('%s 切到 %s', (combo, id) => {
    expect(dispatched(combo)).toEqual([{ type: 'set', key: 'chartType', value: id }])
  })

  it('Shift+C 是蜡烛，不再是比较品种（比较品种从工具条「覆盖层」里开）', () => {
    expect(chartModeKey(press('Shift+C'))).toEqual({ type: 'chartType', id: 'candles' })
  })

  it('切到 TPO 周期换成 30 分钟的规矩照旧（走同一个切图型的入口）', () => {
    const { ctx, actions } = fakeCtx()
    runChartModeKey(ctx, { type: 'chartType', id: 'tpo' })
    expect(actions).toEqual([
      { type: 'set', key: 'chartType', value: 'tpo' },
      { type: 'set', key: 'timeframe', value: 'M30' },
    ])
  })
})

describe('足迹内容的快捷键（Alt + 字母，照 ATAS X 的 Footprint ▸）', () => {
  it.each([
    ['Alt+V', 'footprintContent', 'volume'],
    ['Alt+T', 'footprintContent', 'trades'],
    ['Alt+B', 'footprintContent', 'bidAsk'],
    ['Alt+D', 'footprintMode', 'deltaProfile'],
  ])('%s 切到 Footprint，并把 %s 改成 %s', (combo, key, value) => {
    expect(dispatched(combo)).toEqual([
      { type: 'set', key: 'chartType', value: 'footprint' },
      { type: 'set', key, value },
    ])
  })

  it('已经在 Footprint 上也一样改（内容、显示方式各改各的，不动另一个）', () => {
    const actions = dispatched('Alt+V', { chartType: 'footprint', footprintMode: 'deltaProfile' })!
    expect(actions.map((action) => (action.type === 'set' ? action.key : action.type))).toEqual([
      'chartType',
      'footprintContent',
    ])
  })
})

describe('不是这些键的，不当图型键处理', () => {
  it('其余大写字母仍然是搜品种（不匹配图型键，交给打字搜索）', () => {
    for (const letter of 'ADEFGIJNPQRUVWXYZ') expect(chartModeKey(press(`Shift+${letter}`)), letter).toBeNull()
  })

  it('Shift+B / Shift+S 是左上角的市价买 / 卖（照 TradingView 新版），不是图型键', () => {
    expect(chartModeKey(press('Shift+B'))).toBeNull()
    expect(matchHotkey(press('Shift+B'), ['chart'], 'linux')).toBe('chart.trade.buy')
    expect(matchHotkey(press('Shift+S'), ['chart'], 'linux')).toBe('chart.trade.sell')
  })

  it('小写字母（没按 Shift）、带 Ctrl / Meta 的、Alt+Shift 的都不是', () => {
    expect(chartModeKey(press('C'))).toBeNull()
    expect(chartModeKey(press('L'))).toBeNull()
    expect(chartModeKey(press('Ctrl+Shift+C'))).toBeNull()
    expect(chartModeKey(press('Meta+Shift+L'))).toBeNull()
    expect(chartModeKey(press('Ctrl+Alt+V'))).toBeNull()
    expect(chartModeKey(press('Alt+Shift+H'))).toBeNull()
    expect(chartModeKey(press('Alt+Shift+R'))).toBeNull()
  })

  it('已有的 Alt 键不被抢：重置视图、价格轴、提醒、其余画线键', () => {
    for (const combo of ['Alt+R', 'Alt+P', 'Alt+L', 'Alt+I', 'Alt+A', 'Alt+H', 'Alt+J', 'Alt+C', 'Alt+F', 'Alt+W'])
      expect(chartModeKey(press(combo)), combo).toBeNull()
  })

  it('不是字母键（数字、方向键）不是', () => {
    expect(chartModeKey({ ...press('Shift+C'), key: '1', code: 'Digit1' })).toBeNull()
    expect(chartModeKey({ ...press('Alt+V'), key: 'ArrowLeft', code: 'ArrowLeft' })).toBeNull()
  })
})

describe('键的表自己对得上', () => {
  it('图型的键、足迹的键各不相同，也不和绘图工具的键重复', () => {
    const combos = [
      ...Object.values(CHART_TYPE_HOTKEYS).map((id) => hotkeyKeys(id)!),
      ...FOOTPRINT_PRESETS.flatMap((preset) => (preset.hotkey ? [hotkeyKeys(preset.hotkey)!] : [])),
    ]
    expect(new Set(combos).size).toBe(combos.length)
    const drawing = ALL_DRAWING_TOOLS.flatMap((tool) => (tool.hotkey ? [tool.hotkey] : []))
    expect(combos.filter((combo) => drawing.includes(combo))).toEqual([])
  })

  it('Alt+T、Alt+V 不再是画线工具的键（趋势线、垂直线还在绘图栏里，只是没有键）', () => {
    const find = (id: string) => ALL_DRAWING_TOOLS.find((tool) => tool.id === id)
    expect(find('trend-line')).toBeDefined()
    expect(find('vertical-line')).toBeDefined()
    expect(find('trend-line')?.hotkey).toBeUndefined()
    expect(find('vertical-line')?.hotkey).toBeUndefined()
    expect(ALL_DRAWING_TOOLS.filter((tool) => ['Alt+T', 'Alt+V'].includes(tool.hotkey ?? ''))).toEqual([])
  })

  it('其余画线键不动', () => {
    const hotkeys = Object.fromEntries(
      ALL_DRAWING_TOOLS.flatMap((tool) => (tool.hotkey ? [[tool.id, tool.hotkey]] : [])),
    )
    expect(hotkeys).toEqual({
      'horizontal-line': 'Alt+H',
      'horizontal-ray': 'Alt+J',
      'cross-line': 'Alt+C',
      'fib-retracement': 'Alt+F',
      'anchored-vwap': 'Alt+W',
      rectangle: 'Alt+Shift+R',
    })
  })
})
