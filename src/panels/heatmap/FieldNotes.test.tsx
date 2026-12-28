// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { FieldNotes } from './HeatmapBody'
import type { HeatmapStatus } from './heatmap-view'

// 成交量场画着时左上角的两条提示：K 线重取失败、有根没画全（#2819）。

const STATUS: HeatmapStatus = {
  ready: true,
  live: true,
  following: true,
  span: 120_000,
  pxPerLevel: 4,
  history: 'ready',
  gpuError: null,
  notice: null,
  legend: null,
  summary: null,
  step: 10,
  clipped: 0,
}

const render = (status: Partial<HeatmapStatus>) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FieldNotes status={{ ...STATUS, ...status }} />
    </I18nProvider>,
  )

describe('成交量场的提示行', () => {
  beforeAll(async () => {
    await activateLocale('zh-CN')
  })

  it('都没有时不画', () => {
    expect(render({})).toBe('')
  })

  it('重取失败：写画的是之前取到的，实时照常更新', () => {
    const html = render({ history: 'error' })
    expect(html).toContain('role="status"')
    expect(html).toContain('K 线重取失败')
    expect(html).not.toContain('没画全')
  })

  it('有根没画全：写根数，不论是哪种原因', () => {
    const html = render({ clipped: 37 })
    expect(html).toContain('有 37 根没画全')
    expect(html).not.toContain('重取失败')
  })

  it('两条同时有：并成一行，用 · 隔开', () => {
    const html = render({ history: 'error', clipped: 2 })
    expect(html).toMatch(/重取失败[^<]*·[^<]*有 2 根没画全/)
  })

  it('英文也写根数', async () => {
    await activateLocale('en')
    try {
      expect(render({ clipped: 5 })).toContain('5 bars are not fully drawn')
      expect(render({ history: 'error' })).toContain('Reloading bars failed')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
