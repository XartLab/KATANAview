// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { providerChoices } from '../../connections/connect/connection-list'
import type { Detected } from '../../connections/sources/detected'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ProviderPicker, type PickKind } from './ProviderPicker'

beforeAll(() => activateLocale('zh-CN'))

const FOUND: Detected[] = [
  { provider: 'qmt', summary: '资金账号 880001', fields: { command: 'C:/tools/qmtcli.exe' } },
  { provider: 'engine', summary: 'D:/ai-sig', fields: { path: 'D:/ai-sig' } },
  { provider: 'tdx-local', summary: 'C:/new_tdx/vipdoc', fields: { path: 'C:/new_tdx/vipdoc' } },
]
const page = (kind: PickKind) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ProviderPicker
        kind={kind}
        providers={providerChoices([
          { id: 'okx', name: 'OKX' },
          { id: 'binance', name: '币安' },
          { id: 'engine', name: '策略引擎' },
          { id: 'ashare', name: 'A 股公开数据' },
          { id: 'tdx-local', name: '本地通达信' },
        ])}
        custom
        found={FOUND}
        onPick={() => {}}
        onFound={() => {}}
      />
    </I18nProvider>,
  )

// 用户 2026-12-30 定：A 股只有列表里「A 股数据」一行，不拆成几家给人选，也不按日 K、分钟这些种类选来源。
it('添加行情数据：没有 A 股的几家可挑，自定义 API 收在「其他」里', () => {
  const html = page('market')
  expect(html).toContain('币安')
  expect(html).not.toMatch(/A 股|通达信|分钟|五档|QMT/)
  expect(html.indexOf('自定义 API')).toBeGreaterThan(html.indexOf('<details'))
})

it('添加交易账户：只列能下单的；这台电脑上找到的 QMT 摆在最前面', () => {
  const html = page('account')
  expect(html).toContain('资金账号 880001')
  expect(html).toContain('本机模拟')
  expect(html).toContain('币安')
  expect(html).not.toMatch(/通达信|自定义 API/)
  expect(html.indexOf('在这台电脑上找到了')).toBeLessThan(html.indexOf('OKX'))
  // 用户定：引擎不放在显眼处
  expect(html.indexOf('D:/ai-sig')).toBeGreaterThan(html.indexOf('<details'))
})
