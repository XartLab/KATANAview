// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { PanelTrading } from '../ledger-tables/use-panel-trading'
import { DomFooter } from './DomFooter'

const render = (cancelCounts: PanelTrading['cancelCounts']) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DomFooter
        trading={{ account: { id: 'a' }, ready: true, cancelCounts } as PanelTrading}
        bidTotal="1"
        askTotal="1"
        follow
        onLock={() => {}}
      />
    </I18nProvider>,
  )

describe('盘口底栏的 ×', () => {
  it('名称写清这一侧要撤几张，没有挂单的一侧置灰', () => {
    const html = render({ buy: 3, sell: 0 })
    expect(html).toContain('aria-label="撤全部买单（3 张）"')
    expect(html).toContain('aria-label="撤全部卖单"')
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(1)
  })
})
