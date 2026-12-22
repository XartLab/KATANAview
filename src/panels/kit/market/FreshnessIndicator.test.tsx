// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { FreshSource } from '../../../connections/sources/freshness'
import { i18n } from '../../../i18n/i18n'
import '../../../i18n/test-locale'
import { FreshnessBadge } from '../../../ui/FreshnessBadge'
import { FreshnessIndicator } from './FreshnessIndicator'

// 新鲜度徽标（#2720）：灯色与读数跟着新鲜度走；收盘数据写「收盘数据」不写几秒前；能重取的是可点的按钮，aria-label 说清点了做什么。
const NOW = Date.parse('2026-09-30T10:00:00+08:00')
const source = (patch: Partial<FreshSource> = {}): FreshSource => ({
  name: '涨停池',
  source: '模拟行情',
  periodMs: 60_000,
  lastSuccessAt: NOW - 3_000,
  lastErrorAt: null,
  lastError: null,
  since: NOW - 10_000,
  session: 'always',
  ...patch,
})
const render = (sources: readonly FreshSource[], onReload?: () => void) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FreshnessIndicator sources={sources} onReload={onReload} />
    </I18nProvider>,
  )

describe('FreshnessIndicator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('实时：绿灯 + 「3 秒前」，按钮的名字带状态与「点一下重新取数」', () => {
    const html = render([source()], () => {})
    expect(html).toContain('data-tone="ok"')
    expect(html).toContain('<span class="kc-fresh-text">3 秒前</span>')
    expect(html).toContain('aria-label="实时：3 秒前，点一下重新取数"')
    expect(html).not.toContain('aria-disabled')
  })

  it('延迟（超过 2 个周期）黄灯，停更（超过 5 个周期）红灯', () => {
    expect(render([source({ lastSuccessAt: NOW - 150_000 })])).toContain('data-tone="warn"')
    expect(render([source({ lastSuccessAt: NOW - 150_000 })])).toContain('2 分钟前')
    expect(render([source({ lastSuccessAt: NOW - 301_000 })])).toContain('data-tone="danger"')
  })

  it('几个数据集写最不新鲜的那个：一个实时、一个停更，徽标是停更', () => {
    const html = render([source(), source({ name: '情绪', lastSuccessAt: NOW - 400_000 })])
    expect(html).toContain('data-tone="danger"')
    expect(html).toContain('6 分钟前')
  })

  it('收盘数据（只取一次、或 A 股不在盘中）：不亮灯，写「收盘数据」不写几秒前', () => {
    const once = render([source({ periodMs: null })])
    expect(once).toContain('data-tone="off"')
    expect(once).toContain('<span class="kc-fresh-text">收盘数据</span>')
    // 2026-09-30 12:00 是午休：A 股的数据集算不在盘中。
    vi.setSystemTime(Date.parse('2026-09-30T12:00:00+08:00'))
    const lunch = render([source({ session: 'cn', lastSuccessAt: Date.parse('2026-09-30T11:30:00+08:00') })])
    expect(lunch).toContain('<span class="kc-fresh-text">收盘数据</span>')
  })

  it('还没取到：写「等待数据」；没有可重取的路就标 aria-disabled', () => {
    const html = render([source({ lastSuccessAt: null })])
    expect(html).toContain('<span class="kc-fresh-text">等待数据</span>')
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-label="等待数据"')
  })

  it('没有数据：不画', () => {
    expect(render([])).toBe('')
  })
})

describe('FreshnessBadge', () => {
  it('只画传进来的：灯、读数、可点的按钮；悬停卡默认隐藏', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <FreshnessBadge
          tone="warn"
          status="延迟"
          reading="2 分钟前"
          details={[{ label: '来源', value: '模拟行情' }]}
          onReload={() => {}}
        />
      </I18nProvider>,
    )
    expect(html).toContain('<button type="button"')
    expect(html).toContain('class="kc-fresh" data-tone="warn"')
    expect(html).toContain('aria-label="延迟"')
    expect(html).toContain('2 分钟前')
    const card = html.match(/<div [^>]*\bkc-fresh-card"[^>]*>/)?.[0]
    expect(card).toContain('role="tooltip"')
    expect(card).toContain('hidden=""')
    expect(card).toContain('data-state="closed"')
    expect(html).toContain('<dt>来源</dt><dd>模拟行情</dd>')
  })
})
