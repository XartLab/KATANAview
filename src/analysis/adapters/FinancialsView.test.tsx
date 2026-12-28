// SPDX-License-Identifier: AGPL-3.0-only
// 财务分析件（#2756）：用模拟源的报表（市场包 sim/cn-financials.ts）渲染成字符串，查用户看得到的：哪一期、按哪天对齐、
// 公告当天看不到、空值写原因、行内单位统一、同比的颜色类、还没生效的期写出来（不悄悄少）。
import { I18nProvider } from '@lingui/react'
import { simFinancialRows } from '@katanaview/market/sim'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { compareRow, COMPARE_LINES, financialsAt, numberText, scaleOf, toneOfShown } from '../financials-model'
import { FinancialsView, type FinancialsViewProps } from './FinancialsView'

beforeAll(() => activateLocale('zh-CN'))

const render = (props: FinancialsViewProps) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <FinancialsView {...props} />
    </I18nProvider>,
  )

// 表里有到 10-27（含当天公告的 2026 三季报）。
const rows = simFinancialRows('605990.XSHG', '2026-10-27')

describe('财务分析件', () => {
  it('公告当天看不到那一期：报头是上一期，写出「还没到生效日」', () => {
    const html = render({ rows, date: '2026-10-27' })
    expect(html).toContain('2026 中报')
    expect(html).not.toContain('data-period="2026-09-30"')
    expect(html).toContain('另有 1 期已在表里、还没到生效日')
    expect(html).toContain('截至 2026-10-27')
  })

  it('第二天看得到；表头每期标公告日；金额按行用亿元', () => {
    const html = render({ rows, date: '2026-10-28' })
    expect(html).toContain('data-period="2026-09-30"')
    expect(html).toContain('10-27 公告')
    expect(html).toMatch(/营业总收入<\/span><small>亿元<\/small>/)
    expect(html).not.toMatch(/\d(M|B)</)
  })

  it('取不到写原因，还在取写正在取，没有报告写原因', () => {
    expect(render({ rows: null, reason: '没有连接提供财务报表', date: null })).toContain('没有连接提供财务报表')
    expect(render({ rows: null, date: null })).toContain('正在取财务报表')
    expect(render({ rows, date: '2000-01-01' })).toContain('还没有已公布的报告')
  })

  it('一直亏损的：同比与净现比写「基数为负」，不写 0', () => {
    const html = render({ rows: simFinancialRows('689990.XSHG', '2026-12-06'), date: '2026-12-06' })
    expect(html).toContain('— 基数为负，不算')
  })

  it('更正版生效后表头挂「更正」', () => {
    const html = render({ rows: simFinancialRows('605990.XSHG', '2026-05-01'), date: '2026-05-01' })
    expect(html).toContain('更正')
  })
})

describe('视图模型', () => {
  it('单位按行挑：亿、万、元；股本写股', () => {
    expect(scaleOf('money', [3e9, 1e7]).unit).toBe('亿元')
    expect(scaleOf('money', [3e5, null]).unit).toBe('万元')
    expect(scaleOf('money', [null]).unit).toBe('元')
    expect(scaleOf('shares', [2.4e9]).unit).toBe('亿股')
    expect(numberText(-123456789, { divisor: 1e8, unit: '亿元' })).toBe('−1.23')
    expect(numberText(0.3456, { divisor: 1, unit: '元' }, { kind: 'perShare' })).toBe('0.346')
  })

  it('写出来是 0 的不上色（浮点零头不染色）', () => {
    expect(toneOfShown(1e-9, '+0.00')).toBeNull()
    expect(toneOfShown(0.02, '+2.00%')).toBe('up')
  })

  it('对比：最新对最早的差额与变化率；比率行不算变化率', () => {
    const { cumulative } = financialsAt(simFinancialRows('605990.XSHG', '2026-12-06'), '2026-12-06')
    const picked = [cumulative[0], cumulative[4]]
    const revenue = compareRow(cumulative, picked, COMPARE_LINES[0])
    expect(revenue.diff).toBeCloseTo((revenue.values[0] ?? 0) - (revenue.values[1] ?? 0), 6)
    expect(revenue.rate?.value).toBeGreaterThan(0)
    expect(compareRow(cumulative, picked, COMPARE_LINES.at(-1)!).rate).toBeNull()
  })
})
