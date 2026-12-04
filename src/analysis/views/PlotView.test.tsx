// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PlotView } from './PlotView'

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

beforeAll(() => activateLocale('zh-CN'))

const SPEC = { data: { name: 'rows' }, mark: 'bar', encoding: { x: { field: 'tier' }, y: { field: 'count' } } }

describe('PlotView 的空数据（#2646 浏览器走查：梯队总览筛空后剩一块灰框）', () => {
  it('每张表都是空的：写「没有可画的数据」，不画图', () => {
    const html = render(
      <PlotView spec={SPEC} state={{ kind: 'ready', tables: { rows: [] } }} params={{}} label="梯队总览" />,
    )
    expect(html).toContain('没有可画的数据')
    expect(html).not.toContain('kc-an-plot"')
  })
  it('有数据照常画', () => {
    const html = render(
      <PlotView
        spec={SPEC}
        state={{ kind: 'ready', tables: { rows: [{ tier: 1, count: 2 }] } }}
        params={{}}
        label="梯队总览"
      />,
    )
    expect(html).not.toContain('没有可画的数据')
    expect(html).toContain('kc-an-plot"')
  })
})
