// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import '../../i18n/test-locale'
import type { ResolvedSymbol } from '../kit/resolve-symbol'
import { publishSequence, retractSequence } from '../kit/symbol-sequence'
import type { PanelContext } from '../kit/types'
import { SymbolDetailsBody } from './SymbolDetailsBody'

// 切到没连接、已下架的品种（空态）时，上一只 / 下一只还在（#2722 审查，Codex P2）：导航只看联动组、当前品种与列表顺序，不看行情解析成没成。
// 空态本身（SymbolState 要宿主、连接）换成一句占位，这里只看导航在不在。
let resolved: ResolvedSymbol = { state: 'idle' }
vi.mock('../kit/resolve-symbol', () => ({ useResolvedSymbol: () => resolved }))
vi.mock('../kit/SymbolState', () => ({ SymbolState: () => <p>空态</p> }))

const ctx = (symbol: string) =>
  ({ instance: { id: 'sd', group: 'A', symbol }, dispatch: () => ({ ok: true }) }) as unknown as PanelContext
const render = (symbol: string) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SymbolDetailsBody ctx={ctx(symbol)} />
    </I18nProvider>,
  )

describe('SymbolDetailsBody 的上一只 / 下一只', () => {
  afterEach(() => retractSequence('wl'))

  it.each(['offline', 'unknown'] as const)('品种是 %s（空态）时导航还在，写第几只，两边都能切', (state) => {
    publishSequence('wl', 'A', '自选', ['A.SIM', 'GONE.SIM', 'C.SIM'])
    resolved = { state, symbol: 'GONE.SIM' }
    const html = render('GONE.SIM')
    expect(html).toContain('空态')
    expect(html).toContain('class="kc-sd-nav"')
    expect(html).toContain('第 2 / 3 只')
    expect(html).toContain('aria-label="上一只"')
    expect(html).not.toMatch(/aria-label="上一只"[^>]*disabled/)
    expect(html).not.toMatch(/aria-label="下一只"[^>]*disabled/)
  })

  it('不在任何列表里：没有导航，只有空态', () => {
    resolved = { state: 'unknown', symbol: 'X.SIM' }
    expect(render('X.SIM')).not.toContain('kc-sd-nav')
  })
})
