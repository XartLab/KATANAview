// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { MultiSelect } from './MultiSelect'

const OPTIONS = [
  ['name', '名称'],
  ['value', '值'],
  ['line', '线形图'],
] as const
const noop = () => {}
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const trigger = (values: string[]) =>
  renderToStaticMarkup(<MultiSelect values={values} options={OPTIONS} onValues={noop} empty="隐藏" label="商品代码" />)

describe('MultiSelect 的触发器', () => {
  it('写已选项的名字，按选项的顺序，不按选的先后', () => {
    expect(trigger(['line', 'value'])).toContain('值、线形图')
    expect(trigger(['name'])).toContain('名称<')
  })

  it('切到英文：多个已选项用英文逗号隔开', async () => {
    try {
      await activateLocale('en')
      expect(trigger(['line', 'value'])).toContain('值, 线形图')
      expect(trigger(['line', 'value'])).not.toContain('、')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('一个都没选写 empty；名字挂在触发器上', () => {
    const html = trigger([])
    expect(html).toContain('隐藏')
    expect(html).not.toContain('名称')
    expect(html).toContain('aria-label="商品代码"')
  })
})
