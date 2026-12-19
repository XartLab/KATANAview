// SPDX-License-Identifier: AGPL-3.0-only
// 看板「财务分析」格从 query 结果取属性（#2759 评审第 2 条）：定时重取失败时 query 留着上一次的表并带 stale，
// 格照样画上一次的行，另把停住的说明传给件，顶上写「停在 几点 · 原因」。
import { I18nProvider } from '@lingui/react'
import { simFinancialRows } from '@katanaview/market/sim'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { FinancialsView } from './adapters/FinancialsView'
import { financialsProps } from './financials-catalog'

beforeAll(() => activateLocale('zh-CN'))

const rows = simFinancialRows('605990.XSHG', '2026-12-06')
const at = Date.parse('2026-12-06T10:00:00+08:00')
const stale = { at: Date.parse('2026-12-06T09:00:00+08:00'), reason: { id: 'x', message: '上游超时' } }

describe('财务分析格的属性', () => {
  it('停住的表：行照旧给（上一次的），stale 传下去，件顶上写停在几点与原因', () => {
    const props = financialsProps({ dataset: 'cn.financials', asOf: at, availableAt: at, rows, fields: [], stale })
    expect(props.rows).toHaveLength(rows.length)
    expect(props.reason).toBeNull()
    expect(props.stale).toEqual(stale)
    expect(props.date).toBe('2026-12-06')
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <FinancialsView {...props} />
      </I18nProvider>,
    )
    expect(html).toContain('上游超时')
    expect(html).toContain('停在')
    expect(html).toContain('data-state="ready"')
  })

  it('没停住的表没有停住的说明', () => {
    expect(financialsProps({ dataset: 'cn.financials', asOf: at, availableAt: at, rows, fields: [] }).stale).toBeNull()
  })
})
