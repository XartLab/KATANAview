// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { DataSource } from '../../connections/sources'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { settingsObjects } from '../kit/settings-model'
import { SettingsContent } from '../kit/SettingsContent'
import type { Layer, PanelContext } from '../kit/types'
import { chartSpec } from './spec'

// 设置 › 来源里的「复权」（#460）：只在图上品种的数据源声明能复权时出现，跟底栏的 ADJ 开关同一个条件。

let source: Pick<DataSource, 'adjust' | 'feed'> | null = null
vi.mock('../kit/resolve-symbol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../kit/resolve-symbol')>()),
  usePanelSource: () => source,
}))

function sourceTab(adjust: boolean | undefined, settings: Record<string, unknown> = {}, layers: Layer[] = []) {
  source =
    adjust === undefined ? null : { adjust, feed: () => ({ getBars: async () => [], subscribeBars: () => () => {} }) }
  const config = { settings: {}, layers }
  const ctx = {
    spec: chartSpec,
    settings: { barType: 'time', chartType: 'candles', timeframe: 'D', adjust: 'forward', ...settings },
    instance: { id: 'c1', symbol: '004998.XSHE', config },
    dispatch: () => ({ ok: true }),
  } as unknown as PanelContext
  const [panel] = settingsObjects(chartSpec, config as never, () => '')
  const tab = panel.tabs.find((item) => item.id === 'source')!
  const store = createStore({ prefs: { connections: [] } })
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={{ store } as unknown as PanelHost}>
        <SettingsContent ctx={ctx} object={panel} tab={tab} onTarget={() => {}} />
      </PanelHostContext>
    </I18nProvider>,
  )
}

beforeAll(() => activateLocale('zh-CN'))

describe('设置 › 来源的「复权」', () => {
  it('数据源声明了复权才有这一项', () => {
    expect(sourceTab(true)).toContain('>复权<')
    expect(sourceTab(true)).toContain('前复权')
    expect(sourceTab(false)).not.toContain('>复权<')
    expect(sourceTab(undefined)).not.toContain('>复权<')
    // 同一页的别的项照常在。
    expect(sourceTab(false)).toContain('价格精度')
  })

  it('柱从逐笔建时这一项灰着，名称下面写原因（#460 审查）', () => {
    const select = (html: string) => /<button[^>]*aria-label="复权"[^>]*>/.exec(html)?.[0] ?? ''
    expect(select(sourceTab(true))).not.toContain('data-disabled')
    const footprint = sourceTab(true, { chartType: 'footprint', timeframe: 'M5' })
    expect(select(footprint)).toContain('data-disabled')
    expect(footprint).toContain('这张图的柱从逐笔建，没有复权')
    expect(sourceTab(true)).not.toContain('这张图的柱从逐笔建')
  })

  it('只有普通 K 线的数据源加了 OHLC 增强仍可复权', () => {
    const html = sourceTab(true, { timeframe: 'M5' }, [{ id: 'ohlc', ref: 'ohlc-plus', hidden: false }])
    expect(html).toContain('前复权')
    expect(html).not.toContain('这张图的柱从逐笔建')
  })
})
