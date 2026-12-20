// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { textOf } from '../../../i18n/text'
import type { MenuEntry, PanelAction, PanelContext } from '../../kit/types'
import { DataWindow } from './DataWindow'
import type { LegendValues } from '../LiveChart'
import { chartSpec } from '../spec'
import { activateLocale, i18n } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const values = (patch: Partial<LegendValues> = {}): LegendValues => ({
  bar: { time: 0, open: 100, high: 112.5, low: 98.25, close: 105.5, volume: 25_000 },
  barTime: { date: '周二 2026-10-06', clock: '14:35' },
  previousClose: 100,
  dayClose: 102,
  precision: 2,
  studies: [
    {
      id: 'r1',
      pane: 'r1',
      missing: null,
      hud: null,
      note: null,
      values: [{ key: 'rsi', title: 'RSI', color: '#9a6fe0', text: '55.12' }],
    },
  ],
  compares: {},
  latest: false,
  ...patch,
})

function context(settings: Record<string, unknown> = {}) {
  const actions: PanelAction[] = []
  const ctx = {
    settings: { showVolume: true, hideIndicators: false, ...settings },
    instance: { config: { layers: [{ id: 'r1', ref: 'rsi', hidden: false }] } },
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  return { ctx, actions }
}

const compares = { colors: new Map<string, string>(), notes: new Map<string, string>() }
const render = (ctx: PanelContext, input: LegendValues | null, live = true) =>
  renderToStaticMarkup(<DataWindow ctx={ctx} values={input} live={live} compares={compares} />)

describe('数据窗口的画法', () => {
  it('K 线读数、指标一节和关闭按钮都在；指标的值带线色', () => {
    const html = render(context().ctx, values())
    for (const text of [
      '数据窗口',
      '开盘',
      '100.00',
      '112.50',
      '+5.50 (+5.50%)',
      '25.00K',
      '日期',
      '周二 2026-10-06',
      '时间',
      '14:35',
    ])
      expect(html).toContain(text)
    expect(html).toContain('aria-label="RSI 14 收盘"')
    expect(html).toContain('style="color:#9a6fe0"')
    expect(html).toContain('aria-label="关闭数据窗口"')
    expect(html).not.toContain('最新')
  })

  it('跟着最新一根时标题旁写「最新」', () => {
    expect(render(context().ctx, values({ latest: true }))).toContain('最新')
  })

  it('没有数据时只有「—」，不写样本数', () => {
    const html = render(context().ctx, null, false)
    expect(html).not.toMatch(/\d\d\.\d\d/)
    expect(html.match(/—/g)?.length).toBeGreaterThanOrEqual(7)
  })
})

describe('数据窗口的设置与入口', () => {
  it('设置项是图表的布尔设置，默认关着', () => {
    expect(chartSpec.fields.find((field) => field.key === 'showDataWindow')).toMatchObject({
      type: 'bool',
      default: false,
      tab: 'pane',
    })
  })

  it('工具条按钮的 ⋮ 菜单项跟着设置打勾，点一下发 set 动作切换', () => {
    const tool = chartSpec.tools!.find((item) => item.id === 'dataWindow')!
    expect(textOf(tool.label)).toBe('数据窗口')
    const off = context({ showDataWindow: false })
    const entry = tool.menu!(off.ctx) as Extract<MenuEntry, { type: 'item' }>
    expect(entry).toMatchObject({ label: '数据窗口', checked: false })
    entry.onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'showDataWindow', value: true }])
    const on = context({ showDataWindow: true })
    const checked = tool.menu!(on.ctx) as Extract<MenuEntry, { type: 'item' }>
    expect(checked.checked).toBe(true)
    checked.onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'showDataWindow', value: false }])
  })
})
