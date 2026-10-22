// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { histogram } from '../calc'
import { formatValue } from '../format'
import { HistogramView } from './HistogramView'
import { ReadoutView } from './ReadoutView'
import { SparklineView } from './SparklineView'
import { TableView } from './TableView'

describe('分析组件的画法', () => {
  it('读数：百分比按正负上色，没有值写「—」', () => {
    expect(renderToStaticMarkup(<ReadoutView label="24h" value={formatValue(-0.031, 'percent')} />)).toContain(
      'kc-an-readout-value is-down">−3.10%',
    )
    expect(
      renderToStaticMarkup(<ReadoutView label="最新价" value={formatValue(undefined, 'price')} size="lg" />),
    ).toContain('is-lg')
  })

  it('迷你线：按头尾涨跌上色，没数据只留「—」并在读屏里说清', () => {
    expect(renderToStaticMarkup(<SparklineView values={[1, 3, 2]} label="收盘" />)).toContain('kc-an-spark is-up')
    const empty = renderToStaticMarkup(<SparklineView values={[]} label="收盘" />)
    expect(empty).not.toContain('<svg')
    expect(empty).toContain('aria-label="收盘：没有数据"')
  })

  it('分布：signed 时按正负上色、在 0 处画线', () => {
    const html = renderToStaticMarkup(
      <HistogramView bins={histogram([-0.02, -0.01, 0, 0.01, 0.03], 4)} signed format="percent" />,
    )
    expect(html).toContain('class="is-down"')
    expect(html).toContain('class="is-up"')
    expect(html).toContain('kc-an-hist-zero')
    expect(renderToStaticMarkup(<HistogramView bins={histogram([1, 2, 3], 4)} signed />)).not.toContain(
      'kc-an-hist-zero',
    )
  })

  it('表格：给了 onRow 的行能点、能用键盘，数按格式写', () => {
    const rows = [{ symbol: 'SIM1USDT.P@sim', change: 0.012 }]
    const columns = [
      { key: 'symbol', label: '品种' },
      { key: 'change', label: '涨跌', format: 'percent' as const },
    ]
    const html = renderToStaticMarkup(
      <TableView columns={columns} rows={rows} onRow={() => {}} rowLabel={(row) => `换到 ${String(row.symbol)}`} />,
    )
    expect(html).toContain('class="is-link" tabindex="0" aria-label="换到 SIM1USDT.P@sim"')
    expect(html).toContain('is-num is-up">+1.20%')
    expect(renderToStaticMarkup(<TableView columns={columns} rows={rows} />)).not.toContain('is-link')
    expect(renderToStaticMarkup(<TableView columns={columns} rows={[]} />)).toContain('class="is-empty"')
  })
})
