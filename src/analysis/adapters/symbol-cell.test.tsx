// SPDX-License-Identifier: AGPL-3.0-only
// 品种圆标加名称（symbol 列，#2477）：每行一个圆标加名称；没有徽标来源时圆标是名称首字；没有名称写「—」；复制只写名称。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { I18nProvider } from '@lingui/react'
import { i18n } from '../../i18n/i18n'
import { DataTable } from './DataTable'

const columns = [
  { key: 'name', label: 'Name', item: 'symbol' as const },
  { key: 'changePct', label: 'Change', format: 'percent' as const },
]
const rows = [
  { symbol: '603259.SH', name: '药明康德', changePct: 0.1 },
  { symbol: '300750.SZ', name: '宁德时代', changePct: -0.02 },
  { symbol: '000001.SZ', name: null, changePct: 0 },
]

describe('symbol 列', () => {
  it('有名称的行画圆标加名称，没有徽标来源时圆标是名称首字；没有名称的写「—」', () => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <DataTable columns={columns} sections={[{ key: 'all', rows }]} />
      </I18nProvider>,
    )
    expect(html.match(/class="kc-an-symbol"/g)).toHaveLength(2)
    // 名称带悬停提示：名称列设了最宽时长名省略号，悬停看全名（#2678）。
    expect(html).toContain('<span class="kc-an-symbol-name" title="药明康德">药明康德</span>')
    // 代码的交易所后缀（SH、SZ）不当成品种的字母。
    expect(html.match(/data-kind="letters"/g)).toHaveLength(2)
    expect(html).toContain('<span aria-hidden="true">药</span>')
    expect(html).toContain('<span aria-hidden="true">宁</span>')
    expect(html).not.toContain('>SH<')
  })
})
