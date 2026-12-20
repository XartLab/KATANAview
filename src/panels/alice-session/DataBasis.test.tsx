// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import '../../i18n/test-locale'
import type { BasisEntry } from './chat-items'
import { DataBasis } from './DataBasis'

// 数据口径一行（#2773）：结构用 react-dom/server 渲染出来断言；点开「等 N 个」在浏览器里验（e2e/agent-datasets.spec.ts）。
const render = (entries: BasisEntry[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DataBasis entries={entries} />
    </I18nProvider>,
  )
const entry = (dataset: string, extra: Partial<BasisEntry> = {}): BasisEntry => ({
  dataset,
  provider: 'eastmoney',
  asOf: Date.UTC(2026, 10, 27, 7),
  missing: null,
  ...extra,
})

describe('数据口径一行', () => {
  it('没有项就不画', () => {
    expect(render([])).toBe('')
  })

  it('写数据集编号、来源、数据时刻；取不到时刻的写明', () => {
    const html = render([entry('cn.ladder'), entry('cn.boards', { provider: null, asOf: null, missing: 'failed' })])
    expect(html).toContain('数据口径')
    expect(html).toContain('<code>cn.ladder</code>')
    // 来源写界面名（跟看板格子的来源行同一份映射，panels/kit/symbol/provider-name.ts），不写编号
    expect(html).toContain('东方财富')
    expect(html).not.toContain('eastmoney')
    expect(html).toMatch(/2026-11-27 \d\d:00/)
    expect(html).toContain('没取到，无数据时刻')
    expect(html).not.toContain('等 ')
  })

  it('没登记的提供方退回编号；最后一个编号与「（来源，时刻）」连成不断开的一段', () => {
    const html = render([entry('cn.a', { provider: 'acme' }), entry('cn.b', { provider: 'acme' })])
    expect(html).toContain('（acme，')
    expect(html).toMatch(
      /<span class="kc-chat-basis-tail"><code>cn\.b<\/code><span class="kc-chat-basis-meta">（acme，/,
    )
  })

  it('多于 3 个折叠成「等 N 个」，按钮带 aria-expanded', () => {
    const html = render(['a', 'b', 'c', 'd', 'e'].map((id) => entry(`cn.${id}`)))
    expect(html).toContain('<code>cn.c</code>')
    expect(html).not.toContain('<code>cn.d</code>')
    expect(html).toMatch(/aria-expanded="false"[^>]*>等 2 个</)
  })
})
