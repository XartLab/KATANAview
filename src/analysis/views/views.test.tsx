// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { setDisplayZone } from '../../time/current'
import { histogram } from '../calc'
import { formatValue, unavailable } from '../format'
import { autoColumns, tableData } from '../table-rows'
import { HistogramView } from './HistogramView'
import { ReadoutView } from './ReadoutView'
import { SparklineView } from './SparklineView'
import { TableView } from './TableView'

// 停住的说明（StaleNote）要翻文案，得有 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 显示时区是全局的，shared project 里各文件共用一个环境：用完要还原，否则带红后面读「全局显示时区」的测试（#1388）。
afterEach(() => setDisplayZone('local'))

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

  it('取不到时读数与表格写原因，不写「—」（#442）', () => {
    const reason = unavailable('上游超时，60 秒后重试')
    const readout = renderToStaticMarkup(<ReadoutView label="涨停数" value={formatValue(reason, 'number')} />)
    expect(readout).toContain('kc-an-readout-value is-unavailable">上游超时，60 秒后重试')
    const fields = [{ name: 'symbol', label: 'Symbol', type: 'text' as const, role: 'key' as const }]
    const data = tableData(unavailable('非交易日', fields))
    const table = renderToStaticMarkup(
      <TableView columns={autoColumns(data.fields ?? [])} rows={data.rows} reason={data.reason} />,
    )
    expect(table).toContain('<th scope="col">Symbol</th>')
    expect(table).toContain('非交易日')
    expect(table).not.toContain('>—<')
    // 连字段说明都没有：只写原因。
    expect(renderToStaticMarkup(<TableView columns={[]} rows={[]} reason="没有连接" />)).toContain(
      'kc-an-table-reason">没有连接',
    )
  })

  it('停住的表与读数：数是最后一次的，上面或下面写停在什么时候和原因，别的读数不受影响（决策记录 0037）', () => {
    setDisplayZone('utc')
    const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: '上游格式变了，5 秒后重试' }
    const data = tableData({ fields: [], rows: [{ symbol: 'A' }], stale })
    expect(data.stale).toEqual(stale)
    expect(data.reason).toBeNull()
    const table = renderToStaticMarkup(
      <TableView columns={[{ key: 'symbol', label: 'Symbol', format: 'text' }]} rows={data.rows} stale={data.stale} />,
    )
    expect(table).toContain('停在 14:32 · 上游格式变了，5 秒后重试')
    expect(table).toContain('<td>A</td>')
    const held = renderToStaticMarkup(
      <ReadoutView label="涨幅" value={formatValue({ stale, value: 0.0312 }, 'percent')} />,
    )
    expect(held).toContain('+3.12%')
    expect(held).toContain('停在 14:32 · 上游格式变了')
    const fresh = renderToStaticMarkup(<ReadoutView label="最新价" value={formatValue(12.5, 'price')} />)
    expect(fresh).toContain('>12.5<')
    expect(fresh).not.toContain('停在')
  })

  it('不写列：按字段说明出列（标签、单位、百分比、时间）', () => {
    const fields = [
      { name: 'symbol', label: 'Symbol', type: 'text' as const, role: 'key' as const },
      { name: 'price', label: 'Price', type: 'number' as const, role: 'value' as const, unit: 'CNY' },
      { name: 'changePercent', label: 'Change', type: 'number' as const, role: 'percent' as const, unit: 'ratio' },
      {
        name: 'turnoverRate',
        label: 'Turnover rate',
        type: 'number' as const,
        role: 'percent' as const,
        unit: 'ratio',
      },
      { name: 'firstSealedAt', label: 'First sealed', type: 'time' as const, role: 'time' as const },
    ]
    const columns = autoColumns(fields)
    expect(columns.map((column) => column.label)).toEqual([
      'Symbol',
      'Price (CNY)',
      'Change',
      'Turnover rate',
      'First sealed',
    ])
    const data = tableData({
      fields,
      rows: [{ symbol: '600519@sse', price: 1500.5, changePercent: 0.1, turnoverRate: 0.035, firstSealedAt: 0 }],
    })
    const html = renderToStaticMarkup(<TableView columns={columns} rows={data.rows} />)
    expect(html).toContain('<td>600519@sse</td>')
    expect(html).toContain('is-num">1,500.50')
    expect(html).toContain('is-num is-up">+10.00%')
    expect(html).toContain('is-num">3.50%')
    expect(html).toMatch(/is-num">\d\d:\d\d:\d\d</)
  })
})
