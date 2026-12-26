// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createFetchRegistry, type FetchOutcome } from '../../analysis/fetching'
import { i18n } from '../../i18n/i18n'
import '../../i18n/test-locale'
import type { PanelContext } from '../kit/types'
import { FreshnessTool } from './FreshnessTool'
import * as panelFetch from './panel-fetch'

// 单放的分析面板：徽标不出的时候也要有地方重新取数。
const ctx = { instance: { id: 'p1' } } as PanelContext
const missing: FetchOutcome = { rows: 0, error: { id: 'x', message: '没有存这一天' }, absent: true }
const summaryOf = (outcomes: readonly FetchOutcome[]) => {
  const registry = createFetchRegistry()
  outcomes.forEach((outcome, index) =>
    registry.begin({ name: `数据 ${index}`, source: null }, { key: {}, dataset: `crypto.d${index}` })(outcome),
  )
  return registry.summary()
}
const show = (outcomes: readonly FetchOutcome[], retry = () => {}) => {
  // 静态渲染读的是服务端快照（恒为 null），换成读当前那份。
  vi.spyOn(panelFetch, 'usePanelFetch').mockImplementation(panelFetch.panelFetch)
  panelFetch.setPanelFetch('p1', { summary: summaryOf(outcomes), retry })
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FreshnessTool ctx={ctx} />
    </I18nProvider>,
  )
}

describe('FreshnessTool', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    panelFetch.setPanelFetch('p1', { summary: null, retry: () => {} })
  })

  it('全是「本来就没有」：没有徽标，换成「重新取数」的钮', () => {
    const html = show([missing, missing])
    expect(html).toContain('aria-label="重新取数"')
    expect(html).not.toContain('k-led')
  })

  it('有一路取到了：照旧是徽标，不多一个钮', () => {
    const html = show([missing, { rows: 3 }])
    expect(html).toContain('k-led')
    expect(html).not.toContain('aria-label="重新取数"')
  })

  it('收进 ⋮ 时有一项「重新取数」，点了走正文的重取；没有取数的工具两处都不出', () => {
    const retry = vi.fn()
    show([missing], retry)
    const [entry] = panelFetch.freshnessEntries(ctx)
    expect(entry).toMatchObject({ type: 'item', label: '重新取数' })
    if (entry?.type === 'item') entry.onSelect()
    expect(retry).toHaveBeenCalledTimes(1)
    expect(show([])).toBe('')
    expect(panelFetch.freshnessEntries(ctx)).toEqual([])
  })
})
