// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { FloatingDataWindow } from './FloatingDataWindow'
import { dataWindowModel } from './data-window'
import type { LegendValues } from '../LiveChart'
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

const render = (values: LegendValues | null, live = true) => {
  const model = dataWindowModel({
    values,
    live,
    layers: [{ id: 'r1', ref: 'rsi', hidden: false, params: {} }],
    showVolume: true,
    hideIndicators: false,
    compares: { colors: new Map(), notes: new Map() },
  })
  return renderToStaticMarkup(<FloatingDataWindow model={model} code="ETHUSDT" />)
}

describe('长按浮窗的画法', () => {
  it('K 线读数、指标一节和品种都在；指标的值带线色', () => {
    const html = render(values())
    for (const text of [
      'ETHUSDT',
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
    expect(html).not.toContain('关闭数据窗口')
    expect(html).not.toContain('最新')
  })

  it('没有数据时只有「—」，不写样本数', () => {
    const html = render(null, false)
    expect(html).not.toMatch(/\d\d\.\d\d/)
    expect(html.match(/—/g)?.length).toBeGreaterThanOrEqual(7)
  })
})
