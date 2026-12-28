// SPDX-License-Identifier: AGPL-3.0-only
import { activateLocale, i18n } from '../../i18n/i18n'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { AccountPnl } from './AccountPnl'
import { EnginePnl } from './EnginePnl'

beforeAll(() => activateLocale('zh-CN'))

const html = (node: ReactNode) => renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

describe('引擎报的浮盈', () => {
  it('"0" 写 0，null 写没有价格', () => {
    expect(html(<EnginePnl value="0" priceTs={null} now={Date.now()} />)).toContain('>0</span>')
    const missing = html(<EnginePnl value={null} priceTs={null} now={Date.now()} />)
    expect(missing).toContain('没有价格')
    expect(missing).not.toContain('>0<')
  })

  it('不是当天的价带日期', () => {
    expect(html(<EnginePnl value="1" priceTs={Date.now() - 3 * 86_400_000} now={Date.now()} />)).toMatch(
      /\d{4}-\d{2}-\d{2} \d{2}:/,
    )
    expect(html(<EnginePnl value="1" priceTs={Date.now()} now={Date.now()} />)).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it('账户：旧引擎不画，空数组写没有持仓，有值写合计和手工部分', () => {
    const account = { accountId: 'a', balances: [] }
    expect(html(<AccountPnl account={account} now={0} />)).toBe('')
    expect(html(<AccountPnl account={{ ...account, pnl: [] }} now={0} />)).toContain('没有持仓')
    const row = { currency: 'USDT', unrealized: '12.5', priceTs: 0 }
    const out = html(
      <AccountPnl account={{ ...account, pnl: [row], unattributed: [{ ...row, unrealized: null }] }} now={0} />,
    )
    expect(out).toContain('浮动盈亏合计')
    expect(out).toContain('12.5')
    expect(out).toContain('不归任何实例')
    expect(out).toContain('没有价格')
  })
})
