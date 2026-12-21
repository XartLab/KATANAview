// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { tableData, type TableColumn } from '../table-rows'
import { columnPriorities, DataTable } from './DataTable'

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

// 涨停池的列形状：名称、涨跌幅、现价、连板……后面还有七列。
const columns: TableColumn[] = [
  { key: 'name', label: '名称', format: 'text' },
  { key: 'industry', label: '行业', format: 'text' },
  { key: 'changePercent', label: '涨跌幅', format: 'percent' },
  { key: 'price', label: '现价', format: 'price', signed: false },
  { key: 'streak', label: '连板', format: 'number', digits: 0 },
  { key: 'amount', label: '成交额', format: 'compact' },
  { key: 'turnoverRate', label: '换手', format: 'percent', signed: false },
]
const rows = [
  {
    name: '模拟科创板',
    industry: '模拟',
    changePercent: 0.125,
    price: 66.5,
    streak: 2,
    amount: 3e8,
    turnoverRate: 0.05,
  },
]

describe('分析表的列优先级（#2274，KatanaUI#122）', () => {
  it('名称列 1、主数列（第一个数值列）2，其余按声明顺序接着数；名称与主数同时标 compact', () => {
    expect(columnPriorities(columns)).toEqual([
      { priority: 1, core: true },
      { priority: 3, core: false },
      { priority: 2, core: true },
      { priority: 4, core: false },
      { priority: 5, core: false },
      { priority: 6, core: false },
      { priority: 7, core: false },
    ])
  })

  it('没有数值列时第二列当主数；只有一列时只有名称', () => {
    const text = (key: string): TableColumn => ({ key, label: key, format: 'text' })
    expect(columnPriorities([text('a'), text('b'), text('c')])).toEqual([
      { priority: 1, core: true },
      { priority: 2, core: true },
      { priority: 3, core: false },
    ])
    expect(columnPriorities([text('a')])).toEqual([{ priority: 1, core: true }])
    expect(columnPriorities([])).toEqual([])
  })
  it('标了 pin 的列排在其余列前面（名称与主数之后），写在最后也不先收', () => {
    const text = (key: string, pin?: boolean) => ({ key, label: key, format: 'text' as const, ...(pin ? { pin } : {}) })
    expect(columnPriorities([text('a'), text('b'), text('c'), text('d', true)]).map((rank) => rank.priority)).toEqual([
      1, 2, 4, 3,
    ])
  })

  it('窄格放不下时收低优先级的列，表头写中文的「+N 列」；名称与主数（不是声明顺序的第二列）留着', () => {
    const html = render(<DataTable columns={columns} sections={[{ key: 's', rows }]} containerWidth={240} />)
    expect(html).toMatch(/\+\d+ 列/)
    expect(html).not.toMatch(/\+\d+ cols/)
    expect(html).toContain('名称')
    expect(html).toContain('涨跌幅')
    expect(html).not.toContain('换手')
    expect(html).not.toContain('行业')
  })

  it('放得下就不收，也没有胶囊', () => {
    const html = render(<DataTable columns={columns} sections={[{ key: 's', rows }]} containerWidth={4000} />)
    expect(html).not.toMatch(/\+\d+ 列/)
    expect(html).toContain('换手')
  })

  it('有两节以上带行的表（按日分组、分组列表）不收列：后面的节没有表头，收了会对不齐', () => {
    const html = render(
      <DataTable
        columns={columns}
        sections={[
          { key: 'a', rows },
          { key: 'b', rows },
        ]}
        containerWidth={240}
      />,
    )
    expect(html).not.toMatch(/\+\d+ 列/)
    expect(html).toContain('换手')
  })

  it('标了 hideEmpty 的列整列没有数就不出，有一行有数就照出；没有行时表头照出', () => {
    const state: TableColumn = { key: 'state', label: '大盘', format: 'text', hideEmpty: true }
    const show = (list: Record<string, unknown>[]) =>
      render(<DataTable columns={[...columns, state]} sections={[{ key: 's', rows: list }]} containerWidth={4000} />)
    expect(show(rows.map((row) => ({ ...row, state: null })))).not.toContain('大盘')
    expect(
      show([
        { ...rows[0]!, state: null },
        { ...rows[0]!, state: 'weak' },
      ]),
    ).toContain('大盘')
    expect(show([])).toContain('大盘')
  })

  it('来源写了表不全的原因：写在表上面；没写就没有这一行', () => {
    const table = { dataset: 'cn.mainline', rows, source: { provider: 'tdx', incomplete: '只够出 14 个交易日' } }
    const show = (value: unknown) => {
      const data = tableData(value)
      return render(
        <DataTable columns={columns} sections={[{ key: 's', rows: data.rows }]} incomplete={data.incomplete} />,
      )
    }
    expect(show(table)).toContain('<p class="kc-an-table-partial">只够出 14 个交易日</p>')
    expect(show({ ...table, source: { provider: 'tdx' } })).not.toContain('kc-an-table-partial')
  })
})
