// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import { DirectoryFailures } from './DirectoryFailures'

// 品种目录没取到的数据源那几行（#717）：每个源一行「名字：品种目录没取到（原因）· 重试」，没有失败时什么都不画。
const render = (failures: Parameters<typeof DirectoryFailures>[0]['failures'], onFix?: () => void) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DirectoryFailures failures={failures} onRetry={() => {}} onFix={onFix} />
    </I18nProvider>,
  )
const BINANCE = { source: 'service:binance', name: '币安', message: 'HTTP 451' }

describe('DirectoryFailures', () => {
  it('没有失败的源：什么都不画', () => {
    expect(render([])).toBe('')
  })

  it('每个没取到的源一行，带原因和只重试它的按钮', () => {
    const html = render([BINANCE, { source: 'service:okx', name: 'OKX', message: '超时' }])
    expect(html.match(/kc-dir-failure"/g)).toHaveLength(2)
    expect(html).toContain('币安：品种目录没取到（HTTP 451）')
    expect(html).toContain('aria-label="重试币安"')
    expect(html).toContain('OKX：品种目录没取到（超时）')
  })

  it('给了 onFix：每行带「去连接修」；没给就没有（#1652）', () => {
    expect(render([BINANCE], () => {})).toContain('aria-label="去连接修币安"')
    expect(render([BINANCE])).not.toContain('去连接修')
  })

  it('服务给了认得的上游原因（币安 451）：原因写排障的那一句，不是服务的原文；认不出的才给原文（#1670）', () => {
    const html = render([
      {
        ...BINANCE,
        message: '币安不允许这个网络所在的地区访问（HTTP 451）',
        upstream: { code: 'http:451', status: 451 },
      },
      { source: 'service:okx', name: 'OKX', message: '原文', upstream: { code: '59999' } },
    ])
    expect(html).toContain('币安：品种目录没取到（币安不允许这个网络所在的地区访问（HTTP 451）：换一个网络')
    // 认不出的上游码：一句通用的话，原文折叠在 details 里，不摊在横幅那一行
    expect(html).toContain('OKX：品种目录没取到（交易所拒绝了这次请求）')
    expect(html).toMatch(/<details class="kc-dir-failure-raw"><summary>交易所的原话<\/summary>原文<\/details>/)
    expect(html).not.toContain('（原文）')
  })

  it('切到英文说英文', async () => {
    try {
      await activateLocale('en')
      const html = render([BINANCE])
      expect(html).toContain('币安: instrument list unavailable (HTTP 451)')
      expect(html).toContain('aria-label="Retry 币安"')
      expect(html).toContain('>Retry<')
      // 带了认得的上游原因：英文界面里整句是英文，不带服务的中文原文
      const hinted = render([
        { ...BINANCE, message: '币安不允许这个网络所在的地区访问（HTTP 451）', upstream: { status: 451 } },
      ])
      expect(hinted).toContain('Binance does not allow access from this network')
      expect(hinted).not.toContain('地区访问')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
