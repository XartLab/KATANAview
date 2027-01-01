// SPDX-License-Identifier: AGPL-3.0-only
// 公式选股空数据时不出现「扫描 — 只」半句话（RC-10）。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { TableData } from '../table-rows'
import { FormulaScreenView } from './FormulaScreenView'

beforeAll(() => activateLocale('zh-CN'))

const tableData = (rows: Record<string, unknown>[]): TableData => ({
  rows,
  fields: null,
  reason: null,
  stale: null,
  exchangeZone: null,
  cn: false,
})

const render = (counts: Record<string, unknown>[]) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FormulaScreenView
        hits={tableData([])}
        counts={tableData(counts)}
        hidden={[]}
        watch={[]}
        focus={null}
        settings={{}}
        view="table"
        sort="hits"
        date=""
        onLink={() => {}}
      />
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('公式选股扫描计数（RC-10）', () => {
  it('空数据没有扫描只数时不渲染「扫描 — 只」半句话', () => {
    const text = render([])
    expect(text).not.toMatch(/扫描\s*—\s*只/)
    expect(text).not.toMatch(/—\s*只/)
  })

  it('有扫描只数时正常显示「扫描 N 只」', () => {
    const text = render([{ id: 'first_board', hits: 0, scanned: 5120, elapsedMs: 120 }])
    expect(text).toContain('扫描 5120 只')
  })
})
