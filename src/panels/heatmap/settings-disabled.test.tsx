// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { settingsObjects } from '../kit/settings/settings-model'
import { SettingsContent } from '../kit/settings/SettingsContent'
import type { PanelContext } from '../kit/types'
import { heatmapSpec } from './spec'

// 热力图设置里用不上的项灰掉（#2819 审查 P3-10）：成交量场下灰成交量显示、气泡的大小按与填色，挂单下灰 K 线周期。都是下拉。

vi.mock('../kit/symbol/resolve-symbol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../kit/symbol/resolve-symbol')>()),
  usePanelSource: () => null,
}))

function render(source: 'book' | 'volumeField', tabId: string) {
  const config = { settings: {}, layers: [] }
  const defaults = Object.fromEntries(heatmapSpec.fields.map((field) => [field.key, field.default]))
  const ctx = {
    spec: heatmapSpec,
    settings: { ...defaults, source },
    instance: { id: 'h1', symbol: 'SIM1USDT-PERP.SIM', config },
    dispatch: () => ({ ok: true }),
  } as unknown as PanelContext
  const [panel] = settingsObjects(heatmapSpec, config as never, () => '')
  const tab = panel.tabs.find((item) => item.id === tabId)!
  const store = createStore({ prefs: { connections: [] } })
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={{ store } as unknown as PanelHost}>
        <SettingsContent ctx={ctx} object={panel} tab={tab} onTarget={() => {}} />
      </PanelHostContext>
    </I18nProvider>,
  )
}

const disabled = (html: string, label: string) =>
  /data-disabled/.test(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? '')

beforeAll(() => activateLocale('zh-CN'))

describe('热力图设置的灰掉', () => {
  it('成交量场：成交量显示、气泡的大小按与填色灰掉，K 线周期可选', () => {
    expect(disabled(render('volumeField', 'overlays'), '成交量显示（Volume mode）')).toBe(true)
    expect(disabled(render('volumeField', 'bubbles'), '大小按（Calc）')).toBe(true)
    expect(disabled(render('volumeField', 'bubbles'), '填色（Fill）')).toBe(true)
    expect(disabled(render('volumeField', 'heat'), 'K 线周期')).toBe(false)
  })

  it('挂单：K 线周期灰掉，成交量显示与气泡的两项可选', () => {
    expect(disabled(render('book', 'heat'), 'K 线周期')).toBe(true)
    expect(disabled(render('book', 'overlays'), '成交量显示（Volume mode）')).toBe(false)
    expect(disabled(render('book', 'bubbles'), '大小按（Calc）')).toBe(false)
    expect(disabled(render('book', 'bubbles'), '填色（Fill）')).toBe(false)
  })
})
it('只有二维盘口能打开点击下单', () => {
  const field = heatmapSpec.fields.find((f) => f.key === 'heatmapTrading')!
  expect(field.default).toBe(false)
  for (const source of ['orders', 'volumeField', 'book'])
    for (const mode of ['2d', '3d'])
      expect(field.disabledWhen?.({ source, mode })).toBe(source !== 'book' || mode !== '2d')
})
