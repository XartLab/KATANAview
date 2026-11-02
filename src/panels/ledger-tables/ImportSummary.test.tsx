// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ImportSummary } from './ImportSummary'

// 导入预览的摘要句：数字各只出现一次（英文不能「5 … 5 trades」）。「功能不在就会失败」：把 ImportSummary 的 plural 换回把数字写进 msgstr 的写法，下面的英文断言红。

// 去掉标签，只留读出来的字（<b> 只是强调，不影响字）。
const text = (rows: number, instruments: number) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ImportSummary rows={rows} instruments={instruments} />
    </I18nProvider>,
  ).replace(/<[^>]+>/g, '')

afterEach(async () => {
  await activateLocale('zh-CN')
})

describe('导入预览的摘要句', () => {
  it('英文：每个数字只出现一次，名词单复数跟着数走', async () => {
    await activateLocale('en')
    expect(text(5, 2)).toBe('Parsed 5 trades, covering 2 instruments.')
    expect(text(1, 1)).toBe('Parsed 1 trade, covering 1 instrument.')
  })

  it('中文：源文不变', async () => {
    await activateLocale('zh-CN')
    expect(text(5, 2)).toBe('解析出 5 笔成交，涉及 2 个品种。')
  })
})
