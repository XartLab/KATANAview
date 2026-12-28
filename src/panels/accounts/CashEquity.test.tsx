// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CashEquity } from './CashEquity'

beforeAll(() => activateLocale('zh-CN'))

describe('A 股现金账户的权益读数（#3044）', () => {
  it('写总权益、现金、持仓市值、可用（扣挂单）、未实现盈亏，不渲染保证金的项', () => {
    const out = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <CashEquity
          values={{
            equity: 1000224.97,
            cash: 899968.97,
            marketValue: 100352,
            available: 899968.97,
            unrealizedPnl: 256,
            currency: 'CNY',
          }}
          formatAmount={(value) => value.toFixed(2)}
        />
      </I18nProvider>,
    )
    for (const label of ['总权益', '现金', '持仓市值', '可用（扣挂单）', '未实现盈亏']) expect(out).toContain(label)
    expect(out).toContain('+256.00')
    expect(out).not.toContain('保证金')
    expect(out).not.toContain('account-risk')
  })
})
