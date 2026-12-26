// SPDX-License-Identifier: AGPL-3.0-only
// 添加连接的卡片：QMT 的环境只是标签，模拟盘那张不能写「不用真钱」。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ProviderCards } from './ProviderCards'

beforeAll(() => activateLocale('zh-CN'))

const cards = (id: string, name: string) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ProviderCards providers={[{ id, name }]} custom={false} onPick={() => {}} onCancel={() => {}} />
    </I18nProvider>,
  )

describe('ProviderCards', () => {
  it('QMT 模拟盘卡片写按实际登录的账户选和选错的后果，不写「不用真钱」；OKX 照旧', () => {
    const qmt = cards('qmt', 'QMT')
    expect(qmt).not.toContain('不用真钱')
    expect(qmt).toContain('登着实盘却选模拟盘，会下真单')
    expect(cards('okx', 'OKX')).toContain('不用真钱')
  })
})
