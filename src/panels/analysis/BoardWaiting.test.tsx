// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, activateLocale } from '../../i18n/i18n'
import { BoardWaiting } from './BoardWaiting'

beforeAll(() => activateLocale('zh-CN'))

const render = (tools: string[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <BoardWaiting tools={tools} />
    </I18nProvider>,
  )

describe('看板底下的「还没接上」', () => {
  it('每个没接上的块一个可点的名字，前面一个标签；点开的缺口写在弹层里（cn-pending.ts）', () => {
    const html = render(['cn-us-themes', 'cn-bull-history'])
    expect(html).toContain('还没接上')
    expect(html).toContain('data-waiting="cn-us-themes"')
    expect(html).toContain('美股主题')
    expect(html).toContain('data-waiting="cn-bull-history"')
    expect(html).toContain('历史牛股')
    expect(html).toContain('<button')
  })

  it('没有没接上的块就什么都不画；不认的编号不画', () => {
    expect(render([])).toBe('')
    expect(render(['cn-rps'])).toBe('')
  })
})
