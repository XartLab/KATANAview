// SPDX-License-Identifier: AGPL-3.0-only
// 行里的迷你线（spark 列，#2463）：有数画 KatanaUI 的 Sparkline，没有写「—」；列宽固定，不按那串数量。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { I18nProvider } from '@lingui/react'
import { i18n } from '../../i18n/i18n'
import { columnWidths, DataTable } from './DataTable'

const columns = [
  { key: 'name', label: 'Name', format: 'text' as const },
  { key: 'spark', label: 'Intraday', item: 'spark' as const },
]
const rows = [
  { name: 'Up', spark: '[0,2,5,10]' },
  { name: 'Down', spark: '[0,-1,-4]' },
  { name: 'None', spark: null },
]

describe('spark 列', () => {
  it('有数的行画迷你线、线色按头尾涨跌，没有的写「—」', () => {
    i18n.loadAndActivate({ locale: 'en', messages: {} })
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <DataTable columns={columns} sections={[{ key: 'all', rows }]} />
      </I18nProvider>,
    )
    expect(html.match(/k-spark kc-an-spark/g)).toHaveLength(2)
    expect(html).toContain('kc-an-spark is-up')
    expect(html).toContain('kc-an-spark is-down')
  })

  it('列宽固定 72px 加内距，不按复制用的那串数撑宽', () => {
    const items = [
      { index: 0, row: { name: 'A', spark: JSON.stringify(Array.from({ length: 240 }, (_, at) => at)) }, muted: false },
    ]
    const short = [{ index: 0, row: { name: 'A', spark: '[0,1]' }, muted: false }]
    const grid = [
      { id: 'name', type: 'text' as const, text: () => 'A' },
      { id: 'spark', type: 'custom' as const, text: () => 'x'.repeat(900) },
    ]
    const wide = columnWidths(columns, grid as never, items, 'compact')[1]
    expect(wide).toBe(columnWidths(columns, grid as never, short, 'compact')[1])
    expect(wide).toBeLessThan(120)
  })
})
