// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AccountModeTag } from './AccountModeTag'

beforeAll(() => activateLocale('zh-CN'))
const html = (source: 'replay' | 'paper' | 'sim' | 'live') =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AccountModeTag source={source} />
    </I18nProvider>,
  )

describe('下单面板的模式牌', () => {
  it('模拟盘账户写「模拟」，标题说清是本机撮合，不写 DEMO', () => {
    const out = html('paper')
    expect(out).toContain('>模拟<')
    expect(out).toContain('用实时行情在本机撮合')
    expect(out).not.toContain('DEMO')
  })
  it('实盘标识不能落到交易所模拟盘的 DEMO 牌', () => {
    const out = html('live')
    expect(out).toContain('>实盘<')
    expect(out).not.toContain('DEMO')
  })
  it('回放账户写 REPLAY；交易所的模拟盘写 DEMO', () => {
    expect(html('replay')).toContain('>REPLAY<')
    expect(html('sim')).toContain('>DEMO<')
  })
})
