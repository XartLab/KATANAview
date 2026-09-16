// chart-settings-dialog.test.tsx —— CERE-341 Chart Settings 七 tab 对话框（jsdom）。
// 视图挂在 lib/chart-appearance-settings.ts 的 store 上：七 tab 切换（点击 / ArrowDown）、各 tab 的分组与字段、预设下拉展开成具体色
// 并同步预览、颜色字段（色块 / hex 文本 / 清除 = 跟随）、Quick Size、Reset 回 RENDERING-SPEC §2 默认、
// localStorage `chart_appearance_settings` 读（打开时取落盘值）写（每次改动落盘）、Save / × / Esc / 背景点击关窗。
// 纯逻辑（normalize / patch / 预设匹配）由 lib/chart-appearance-settings.test.ts 覆盖。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChartSettingsDialog } from './chart-settings-dialog'
import {
  __resetChartAppearanceCache,
  CHART_APPEARANCE_STORAGE_KEY,
  CHART_SETTINGS_TABS,
  chartAppearanceSections,
  defaultChartAppearance,
  getChartAppearance,
  type ChartSettingsTab,
} from '@/lib/chart-appearance-settings'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

// Node ≥ 22 自带一个 undefined 的 localStorage 全局，vitest 的 jsdom 环境不会覆盖它——这里挂一个内存版（与 lib 测试的 memoryStorage 同接口）
const memory = new Map<string, string>()
const fakeStorage: Storage = {
  get length() {
    return memory.size
  },
  key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k),
  clear: () => memory.clear(),
}
Object.defineProperty(window, 'localStorage', { value: fakeStorage, configurable: true })

beforeEach(() => {
  window.localStorage.clear()
  __resetChartAppearanceCache()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function open(initialTab?: ChartSettingsTab) {
  const onClose = vi.fn()
  await act(async () => root.render(<ChartSettingsDialog onClose={onClose} initialTab={initialTab} watermarkText="BTCUSDT · 1m" />))
  return { onClose }
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const tabButton = (tab: ChartSettingsTab) => document.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-panel-${tab}"]`)!
const panel = () => document.querySelector<HTMLElement>('[role="tabpanel"]')!
const fieldRows = () => [...panel().querySelectorAll<HTMLLabelElement>('.settings-field')]
const fieldByLabel = (label: string) => fieldRows().find((row) => row.querySelector('span')?.textContent === label)
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!
const expectedFieldCount = (tab: ChartSettingsTab) => chartAppearanceSections(tab).reduce((n, s) => n + s.fields.length, 0)
const stored = () => JSON.parse(window.localStorage.getItem(CHART_APPEARANCE_STORAGE_KEY) ?? 'null')

async function changeSelect(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function typeInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ChartSettingsDialog', () => {
  it('portal 到 body：七个 tab（图标 + 名），默认 Candles 选中，只渲染 Candles 的字段 + 蜡烛预览；分组 Preset / Body / Wick / Border', async () => {
    await open()
    expect(dialog()).not.toBeNull()
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs.map((t) => t.querySelector('span')?.textContent)).toEqual(['Candles', 'Background', 'Text', 'Crosshair', 'Time Axis', 'Price Axis', 'Positions'])
    expect(tabs.map((t) => t.querySelector('md-icon')?.textContent)).toEqual(['candlestick_chart', 'wallpaper', 'text_fields', 'add', 'schedule', 'straighten', 'account_balance_wallet'])
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false', 'false'])
    expect(document.activeElement).toBe(tabButton('candles'))
    expect(fieldRows().length).toBe(expectedFieldCount('candles'))
    expect([...panel().querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Preset', 'Body', 'Wick', 'Border'])
    expect(panel().querySelector('[aria-label="蜡烛预览"]')).not.toBeNull()
    expect(panel().querySelector('[aria-label="背景预览"]')).toBeNull()
    // 默认 = RENDERING-SPEC §2：预设 Green / Red，body up #089981
    expect(fieldByLabel('Preset')!.querySelector('select')!.value).toBe('green-red')
    expect(fieldByLabel('Body · Up')!.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe('#089981')
    expect(fieldByLabel('Body · Up')!.querySelector<HTMLInputElement>('input[type="color"]')!.value).toBe('#089981')
  })

  it('七 tab 切换：点击 / ArrowDown · ArrowUp 换 tab，tabpanel 内容随之替换；各 tab 关键字段与预览 / 提示', async () => {
    await open()
    for (const tab of CHART_SETTINGS_TABS) {
      await act(async () => tabButton(tab).click())
      expect(tabButton(tab).getAttribute('aria-selected')).toBe('true')
      expect(fieldRows().length, tab).toBe(expectedFieldCount(tab))
    }
    // Positions：字段 + "未接线"提示
    expect(fieldByLabel('Show positions')).toBeDefined()
    expect(panel().querySelector('[role="note"]')?.textContent).toContain('Positions 数据源')
    await act(async () => tabButton('background').click())
    expect([...panel().querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Preset', 'Colors', 'Grid', 'Watermark'])
    expect(panel().querySelector('[aria-label="背景预览"]')).not.toBeNull()
    expect(panel().querySelector('[aria-label="背景预览"] [data-role="watermark"]')?.textContent).toBe('BTCUSDT · 1m')
    for (const label of ['Mode', 'Preset', 'Background', 'Gradient', 'Grid', 'Horizontal lines', 'Vertical lines', 'Watermark（SYMBOL · TF）', 'Opacity %', 'Size %']) {
      expect(fieldByLabel(label), label).toBeDefined()
    }
    await act(async () => tabButton('text').click())
    for (const label of ['Quick Size', 'General', 'Legend', 'Axis', 'Axis text']) expect(fieldByLabel(label), label).toBeDefined()
    await act(async () => tabButton('crosshair').click())
    for (const label of ['Color', 'Style', 'Width px', 'Magnet']) expect(fieldByLabel(label), label).toBeDefined()
    await act(async () => tabButton('timeAxis').click())
    expect(fieldByLabel('Time zone')!.querySelector('select')!.value).toBe('local')
    await act(async () => tabButton('priceAxis').click())
    for (const label of ['Last price line', 'Width px', 'Dash px', 'Gap px', 'Color', 'Session High（SH）', 'Session Low（SL）', 'Previous Day Close（PDC）']) {
      expect(fieldByLabel(label), label).toBeDefined()
    }
    // 键盘：ArrowDown 从 Price Axis 到 Positions，ArrowUp 回 Price Axis，ArrowDown 从 Positions 回绕到 Candles
    await act(async () => tabButton('priceAxis').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(tabButton('positions').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabButton('positions'))
    await act(async () => tabButton('positions').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(tabButton('priceAxis').getAttribute('aria-selected')).toBe('true')
    await act(async () => tabButton('positions').click())
    await act(async () => tabButton('positions').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(tabButton('candles').getAttribute('aria-selected')).toBe('true')
  })

  it('Candles：选预设展开成具体色（预览 / 色块 / hex 同步）；改 hex → Custom；wick 分调 + 清除 = 跟随；delta 着色 select', async () => {
    await open()
    const preview = () => panel().querySelector('[aria-label="蜡烛预览"]')!
    const upBody = () => preview().querySelector('[data-side="up"] [data-role="body"]')!
    const upWick = () => preview().querySelector('[data-side="up"] [data-role="wick"]')!
    expect(upBody().getAttribute('fill')).toBe('#089981')
    await changeSelect(fieldByLabel('Preset')!.querySelector('select')!, 'binance')
    expect(getChartAppearance()).toMatchObject({ candlePreset: 'binance', candleUp: '#0ECB81', candleDown: '#F6465D' })
    expect(upBody().getAttribute('fill')).toBe('#0ECB81')
    expect(upWick().getAttribute('stroke')).toBe('#0ECB81')
    expect(fieldByLabel('Body · Up')!.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe('#0ECB81')
    expect(fieldByLabel('Body · Up')!.querySelector<HTMLInputElement>('input[type="color"]')!.value).toBe('#0ecb81')
    expect(stored()).toMatchObject({ candlePreset: 'binance' })

    // hex 文本：非法中间态不提交，合法即提交并把预设落到 Custom
    const hex = fieldByLabel('Body · Up')!.querySelector<HTMLInputElement>('input[type="text"]')!
    await typeInput(hex, '#12')
    expect(getChartAppearance().candleUp).toBe('#0ECB81')
    await typeInput(hex, '#123456')
    expect(getChartAppearance()).toMatchObject({ candlePreset: 'custom', candleUp: '#123456' })
    expect(fieldByLabel('Preset')!.querySelector('select')!.value).toBe('custom')
    expect(upBody().getAttribute('fill')).toBe('#123456')

    // 色块（input type=color）改动
    const swatch = fieldByLabel('Body · Down')!.querySelector<HTMLInputElement>('input[type="color"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(swatch, '#abcdef')
      swatch.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(getChartAppearance().candleDown).toBe('#ABCDEF')

    // wick 分调：默认"跟随"，填色后出现清除按钮，清除回跟随
    const wickRow = () => fieldByLabel('Wick · Up')!
    expect(wickRow().textContent).toContain('跟随')
    expect(upWick().getAttribute('stroke')).toBe('#123456')
    await typeInput(wickRow().querySelector<HTMLInputElement>('input[type="text"]')!, '#FF00FF')
    expect(getChartAppearance().wickUp).toBe('#FF00FF')
    expect(upWick().getAttribute('stroke')).toBe('#FF00FF')
    await act(async () => wickRow().querySelector<HTMLButtonElement>('[aria-label="清除 Wick · Up"]')!.click())
    expect(getChartAppearance().wickUp).toBe('')
    expect(upWick().getAttribute('stroke')).toBe('#123456')

    await changeSelect(fieldByLabel('Color candles by')!.querySelector('select')!, 'delta')
    expect(getChartAppearance().candleColorMode).toBe('delta')
    expect(stored()).toMatchObject({ candleColorMode: 'delta', candleUp: '#123456', candleDown: '#ABCDEF', wickUp: '' })
  })

  it('Background：Mode 切 Light 选第一套 light 预设；渐变预设开 gradient 并同步预览；网格 / 水印开关落盘', async () => {
    await open('background')
    const preview = () => panel().querySelector<HTMLElement>('[aria-label="背景预览"]')!
    await changeSelect(fieldByLabel('Mode')!.querySelector('select')!, 'light')
    expect(getChartAppearance()).toMatchObject({ backgroundMode: 'light', backgroundPreset: 'pure-light', backgroundColor: '#FFFFFF', textColor: '#131722' })
    expect(fieldByLabel('Preset')!.querySelector('select')!.value).toBe('pure-light')
    await changeSelect(fieldByLabel('Mode')!.querySelector('select')!, 'dark')
    await changeSelect(fieldByLabel('Preset')!.querySelector('select')!, 'ocean')
    expect(getChartAppearance()).toMatchObject({ backgroundPreset: 'ocean', backgroundGradient: true, backgroundGradientTo: '#0F2A3D' })
    expect(preview().getAttribute('data-gradient')).toBe('on')
    expect(fieldByLabel('Gradient')!.querySelector('input')!.checked).toBe(true)
    await act(async () => fieldByLabel('Vertical lines')!.querySelector('input')!.click())
    expect(getChartAppearance().gridVVisible).toBe(false)
    await act(async () => fieldByLabel('Watermark（SYMBOL · TF）')!.querySelector('input')!.click())
    expect(getChartAppearance().watermarkEnabled).toBe(false)
    expect(preview().querySelector('[data-role="watermark"]')).toBeNull()
    await typeInput(fieldByLabel('Opacity %')!.querySelector<HTMLInputElement>('input[type="number"]')!, '20')
    expect(getChartAppearance().watermarkOpacity).toBe(20)
    expect(stored()).toMatchObject({ backgroundPreset: 'ocean', gridVVisible: false, watermarkEnabled: false, watermarkOpacity: 20 })
  })

  it('Text：Quick Size L → 13/13/12；手改 Axis 后 Quick Size 显示"自定义"；数值 input 带 min / max', async () => {
    await open('text')
    expect(fieldByLabel('Quick Size')!.querySelector('select')!.value).toBe('m')
    await changeSelect(fieldByLabel('Quick Size')!.querySelector('select')!, 'l')
    expect(getChartAppearance()).toMatchObject({ fontGeneral: 13, fontLegend: 13, fontAxis: 12 })
    expect(fieldByLabel('Axis')!.querySelector<HTMLInputElement>('input')!.value).toBe('12')
    const axis = fieldByLabel('Axis')!.querySelector<HTMLInputElement>('input[type="number"]')!
    expect(axis.min).toBe('7')
    expect(axis.max).toBe('24')
    await typeInput(axis, '9')
    expect(getChartAppearance().fontAxis).toBe(9)
    expect(fieldByLabel('Quick Size')!.querySelector('select')!.value).toBe('')
    expect([...fieldByLabel('Quick Size')!.querySelectorAll('option')][0].textContent).toBe('— 自定义 —')
  })

  it('Crosshair / Time Axis / Price Axis：select / number / checkbox 改动即时进 store 与 localStorage', async () => {
    await open('crosshair')
    await changeSelect(fieldByLabel('Style')!.querySelector('select')!, 'dotted')
    await changeSelect(fieldByLabel('Magnet')!.querySelector('select')!, 'strong')
    await typeInput(fieldByLabel('Width px')!.querySelector<HTMLInputElement>('input[type="number"]')!, '2')
    await act(async () => tabButton('timeAxis').click())
    await changeSelect(fieldByLabel('Time zone')!.querySelector('select')!, 'Asia/Shanghai')
    await act(async () => tabButton('priceAxis').click())
    await typeInput(fieldByLabel('Gap px')!.querySelector<HTMLInputElement>('input[type="number"]')!, '2')
    await changeSelect(fieldByLabel('Color')!.querySelector('select')!, 'accent')
    await act(async () => fieldByLabel('Session High（SH）')!.querySelector('input')!.click())
    await act(async () => fieldByLabel('Previous Day Close（PDC）')!.querySelector('input')!.click())
    expect(getChartAppearance()).toMatchObject({
      crosshairStyle: 'dotted',
      crosshairMagnet: 'strong',
      crosshairWidth: 2,
      timeZone: 'Asia/Shanghai',
      lastPriceLineGap: 2,
      lastPriceLineColor: 'accent',
      sessionHigh: true,
      sessionLow: false,
      prevDayClose: true,
    })
    expect(stored()).toMatchObject({ crosshairStyle: 'dotted', timeZone: 'Asia/Shanghai', sessionHigh: true })
  })

  it('localStorage 读：打开时取落盘值（非法字段归一）；Reset 回主题默认并落盘，不关窗', async () => {
    window.localStorage.setItem(CHART_APPEARANCE_STORAGE_KEY, JSON.stringify({ candleUp: '#20B26C', candleDown: '#EF454A', crosshairStyle: 'zigzag', fontAxis: 12 }))
    const { onClose } = await open()
    expect(fieldByLabel('Preset')!.querySelector('select')!.value).toBe('bybit')
    await act(async () => tabButton('crosshair').click())
    expect(fieldByLabel('Style')!.querySelector('select')!.value).toBe('dashed')
    await act(async () => tabButton('text').click())
    expect(fieldByLabel('Axis')!.querySelector<HTMLInputElement>('input')!.value).toBe('12')
    await act(async () => button('Reset').click())
    expect(getChartAppearance()).toEqual(defaultChartAppearance())
    expect(stored()).toEqual(defaultChartAppearance())
    expect(fieldByLabel('Axis')!.querySelector<HTMLInputElement>('input')!.value).toBe('10')
    await act(async () => tabButton('candles').click())
    expect(fieldByLabel('Preset')!.querySelector('select')!.value).toBe('green-red')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Save / × / Esc / 背景点击都只关窗；卸载后焦点还给触发按钮', async () => {
    const gear = document.createElement('button')
    document.body.append(gear)
    gear.focus()
    const { onClose } = await open()
    expect(document.activeElement).toBe(tabButton('candles'))
    await act(async () => button('Save').click())
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭图表外观设置"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(2)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(3)
    await act(async () => {
      dialog().parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(4)
    await act(async () => {
      dialog().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(4)
    await act(async () => root.render(null))
    expect(document.activeElement).toBe(gear)
    gear.remove()
  })
})
