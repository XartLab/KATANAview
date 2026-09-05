// orderflow-settings-dialog.test.tsx —— CERE-340 Footprint Settings 四 tab 对话框（jsdom）。
// 受控组件：设置值归宿主（PanelInstance.config），本文件只验证 React 接线——四 tab 切换、字段改动即时回调（只带改动键）、
// Reset 回出厂默认、Save / Esc / 背景点击 / × 关窗、焦点进出、Cluster Search 增删行。tab 归属 / 分组的纯逻辑由
// lib/orderflow-chart-settings.test.ts 覆盖。
// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrderflowSettingsDialog } from './orderflow-settings-dialog'
import {
  CLUSTER_SEARCH_SLOTS,
  csKey,
  defaultOrderflowChartSettings,
  ORDERFLOW_CHART_FIELD_SPECS,
  SETTINGS_TABS,
  settingsTabSections,
  type SettingsTab,
} from '@/lib/orderflow-chart-settings'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

type Values = Record<string, boolean | string | number>

function baseValues(patch: Values = {}): Values {
  return { ...(defaultOrderflowChartSettings() as unknown as Values), ...patch }
}

async function open(values: Values = baseValues(), initialTab?: SettingsTab) {
  const onChange = vi.fn()
  const onClose = vi.fn()
  await act(async () =>
    root.render(
      <OrderflowSettingsDialog schema={ORDERFLOW_CHART_FIELD_SPECS} values={values} onChange={onChange} onClose={onClose} initialTab={initialTab} />,
    ),
  )
  return { onChange, onClose }
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const tabButton = (tab: SettingsTab) => document.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-panel-${tab}"]`)!
const panel = () => document.querySelector<HTMLElement>('[role="tabpanel"]')!
const fieldRows = () => [...panel().querySelectorAll<HTMLLabelElement>('.settings-field')]
const fieldByLabel = (label: string) => fieldRows().find((row) => row.querySelector('span')?.textContent?.startsWith(label))
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!
const expectedFieldCount = (tab: SettingsTab) => settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, tab).sections.reduce((n, s) => n + s.fields.length, 0)

async function changeSelect(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

describe('OrderflowSettingsDialog', () => {
  it('portal 到 body：role=dialog + 四个 tab，默认 General 选中且只渲染 General 的字段', async () => {
    await open()
    expect(dialog()).not.toBeNull()
    expect(host.querySelector('[role="dialog"]')).toBeNull() // 逃离面板 overflow:hidden
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs.map((t) => t.querySelector('span')?.textContent)).toEqual(['General', 'Detection', 'Display', 'Signals'])
    expect(tabs.map((t) => t.querySelector('md-icon')?.textContent)).toEqual(['tune', 'radar', 'visibility', 'flag'])
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false'])
    expect(fieldRows().length).toBe(expectedFieldCount('general'))
    expect(fieldByLabel('Cell Shape')).toBeDefined()
    expect(fieldByLabel('Mode')).toBeUndefined() // Detection 的 Imbalance · Mode 不在 General
    // 分组标题 = 去掉 "General · " 前缀后按 Footprint / Colors / Text / Volume Unit / Tooltip 分组
    expect([...panel().querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Footprint', 'Colors', 'Text', 'Volume Unit', 'Tooltip'])
  })

  it('四 tab 切换：点击 / ArrowDown 换 tab，tabpanel 内容随之替换，Signals 只有六个开关 + Cluster Search 子表单', async () => {
    await open()
    for (const tab of SETTINGS_TABS) {
      await act(async () => tabButton(tab).click())
      expect(tabButton(tab).getAttribute('aria-selected')).toBe('true')
      expect(fieldRows().length).toBe(expectedFieldCount(tab))
    }
    expect(fieldByLabel('ABS 吸收')).toBeDefined()
    expect(panel().querySelector('[aria-label="Cluster Search"]')).not.toBeNull()
    // Detection 只含堆叠失衡检测项
    await act(async () => tabButton('detection').click())
    expect(fieldByLabel('Mode')).toBeDefined()
    expect(fieldByLabel('Cell Highlights')).toBeUndefined()
    // Display 含失衡视觉层 / POC / Side profile / Delta strip / Statistic / 信号总开关
    await act(async () => tabButton('display').click())
    for (const label of ['Cell Highlights', 'Marker', 'Show profile', 'Show delta strip', '底部统计行', '信号标记总开关']) {
      expect(fieldByLabel(label), label).toBeDefined()
    }
    // 键盘：ArrowDown 从 Display 到 Signals，ArrowUp 回 Display
    await act(async () => tabButton('display').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
    expect(tabButton('signals').getAttribute('aria-selected')).toBe('true')
    await act(async () => tabButton('signals').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(tabButton('display').getAttribute('aria-selected')).toBe('true')
  })

  it('改动即时回调：select / checkbox / number 改动各自只带改动键，不关窗', async () => {
    const { onChange, onClose } = await open()
    await changeSelect(fieldByLabel('Cell Shape')!.querySelector('select')!, 'basic')
    expect(onChange).toHaveBeenLastCalledWith({ cellShape: 'basic' })
    await act(async () => tabButton('detection').click())
    await act(async () => fieldByLabel('Stacked Imbalances')!.querySelector('input')!.click())
    expect(onChange).toHaveBeenLastCalledWith({ showImbalance: false })
    const ratio = fieldByLabel('Ratio %')!.querySelector<HTMLInputElement>('input[type="number"]')!
    await act(async () => {
      // React 受控 number 输入：改原生 value setter 再冒泡 input 事件
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(ratio, '500')
      ratio.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(onChange).toHaveBeenLastCalledWith({ imbalanceRatio: 500 })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Reset：所有 schema 键回 FieldSpec.default（一次回调），不关窗', async () => {
    const { onChange, onClose } = await open(baseValues({ cellShape: 'basic', imbalanceRatio: 800, signalAbs: false }))
    await act(async () => button('Reset').click())
    expect(onChange).toHaveBeenCalledTimes(1)
    const patch = onChange.mock.calls[0][0] as Values
    expect(Object.keys(patch)).toEqual(ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key))
    for (const f of ORDERFLOW_CHART_FIELD_SPECS) expect(patch[f.key], f.key).toBe(f.default)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Save / × / Esc / 背景点击都只关窗，不回调 onChange', async () => {
    const { onChange, onClose } = await open()
    await act(async () => button('Save').click())
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭设置"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(2)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(3)
    await act(async () => {
      dialog().parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(4)
    // 对话框内部的 mousedown 不算背景点击
    await act(async () => {
      dialog().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(4)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('焦点：打开时落在当前 tab 按钮，卸载后还给之前的元素（齿轮按钮）', async () => {
    const gear = document.createElement('button')
    document.body.append(gear)
    gear.focus()
    expect(document.activeElement).toBe(gear)
    await open()
    expect(document.activeElement).toBe(tabButton('general'))
    await act(async () => root.render(null))
    expect(document.activeElement).toBe(gear)
    gear.remove()
  })

  it('Cluster Search：无规则时提示 + 添加启用第一个空槽；有规则时按槽渲染行，删除 = 该槽十键回默认；五槽满则添加禁用', async () => {
    const { onChange } = await open(baseValues(), 'signals')
    const add = () => document.querySelector<HTMLButtonElement>('[aria-label="添加 Cluster Search 规则"]')!
    expect(panel().querySelectorAll('fieldset').length).toBe(0)
    expect(add().disabled).toBe(false)
    await act(async () => add().click())
    expect(onChange).toHaveBeenLastCalledWith({ clusterSearch1Enabled: true })

    // 槽 2 启用（槽 1 空着）：只渲染 #2；添加 → 启用槽 1（第一个空槽，槽号不重排）
    await act(async () => root.render(null))
    const withSlot2 = baseValues({ clusterSearch2Enabled: true, clusterSearch2VolumeGte: 500 })
    const second = await open(withSlot2, 'signals')
    expect([...panel().querySelectorAll('fieldset')].map((f) => f.getAttribute('aria-label'))).toEqual(['Cluster Search #2'])
    const rule = panel().querySelector<HTMLFieldSetElement>('fieldset')!
    expect(rule.querySelectorAll('.settings-field').length).toBe(9) // 7 条件 + 色 + 样式（启用键不再单独出现）
    await changeSelect(rule.querySelector('select')!, '#F23645')
    expect(second.onChange).toHaveBeenLastCalledWith({ clusterSearch2Color: '#F23645' })
    await act(async () => add().click())
    expect(second.onChange).toHaveBeenLastCalledWith({ clusterSearch1Enabled: true })
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="删除 Cluster Search 规则 #2"]')!.click())
    const patch = second.onChange.mock.calls.at(-1)![0] as Values
    expect(Object.keys(patch).sort()).toEqual(
      ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key).filter((k) => k.startsWith('clusterSearch2')).sort(),
    )
    expect(patch.clusterSearch2Enabled).toBe(false)
    expect(patch.clusterSearch2VolumeGte).toBe(0)
    expect(patch.clusterSearch2Style).toBe('fill')

    // 五槽全启用：添加禁用
    await act(async () => root.render(null))
    const full = baseValues(Object.fromEntries(CLUSTER_SEARCH_SLOTS.map((s) => [csKey(s, 'Enabled'), true])))
    await open(full, 'signals')
    expect(panel().querySelectorAll('fieldset').length).toBe(5)
    expect(add().disabled).toBe(true)
  })
})
