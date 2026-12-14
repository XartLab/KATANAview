// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { WEB_SANDBOX, WebPageFrame } from './WebPageFrame'

beforeAll(() => activateLocale('zh-CN'))

const render = (zoom = 100) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <WebPageFrame url="https://a.example/600519" host="a.example" zoom={zoom} reloads={0} onRetry={() => {}} />
    </I18nProvider>,
  )

describe('网页格的画面（#2746）', () => {
  it('sandbox 不给顶层跳转与弹框，不带 referrer，懒加载，不剥对方的头', () => {
    const tokens = WEB_SANDBOX.split(' ')
    expect(tokens).not.toContain('allow-top-navigation')
    expect(tokens).not.toContain('allow-top-navigation-by-user-activation')
    expect(tokens).not.toContain('allow-modals')
    expect(tokens).not.toContain('allow-downloads')
    const html = render()
    expect(html).toContain(`sandbox="${WEB_SANDBOX}"`)
    expect(html).toContain('referrerPolicy="no-referrer"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('src="https://a.example/600519"')
    expect(html).toContain('title="网页：a.example"')
  })

  it('一开始是载入中（细条），缩放按比例放大排版再缩回', () => {
    expect(render()).toContain('data-state="loading"')
    expect(render()).toContain('role="progressbar"')
    expect(render(50)).toContain('width:200%;height:200%;transform:scale(0.5)')
  })
})
