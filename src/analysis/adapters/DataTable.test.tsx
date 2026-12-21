// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { TableColumn } from '../table-rows'
import { columnPriorities, DataTable, sortItems } from './DataTable'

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
})

it('标了 lead 的列当主列：窄格里跟名称一起留到最后', () => {
  const ranks = columnPriorities([
    { key: 'name', label: '名称' },
    { key: 'signals', label: '信号', item: 'signals', lead: true },
    { key: 'changePercent', label: '涨跌幅', format: 'percent' },
  ])
  expect(ranks.map((rank) => rank.core)).toEqual([true, true, false])
})

describe('表头排序', () => {
  type Row = { id: string; value?: number; name: string }
  const rows: Row[] = [
    { id: 'a', value: -2, name: '乙' },
    { id: 'b', name: '' },
    { id: 'c', value: 10, name: '甲' },
    { id: 'd', value: 9, name: '丙' },
    { id: 'e', value: 9, name: '丁' },
  ]
  const ids = (sorted: readonly Row[]) => sorted.map((row) => row.id).join('')

  it('数按大小排不按字排，没有值的不管方向都在最后，同值保持原来的次序', () => {
    const column = { id: 'value', type: 'number' as const, text: () => '', sort: (row: Row) => row.value }
    expect(ids(sortItems(rows, column, true))).toBe('cdeab')
    expect(ids(sortItems(rows, column, false))).toBe('adecb')
  })

  it('没有排序值的列按字排，空的在最后', () => {
    expect(ids(sortItems(rows, { id: 'name', type: 'custom', text: (row) => row.name }, false)).at(-1)).toBe('b')
  })

  it('点的是带条的数值列：表里从高到低就是数从高到低', () => {
    const html = render(
      <DataTable
        columns={[
          { key: 'name', label: '名称' },
          { key: 'change', label: '涨跌幅', format: 'percent', item: 'centerBar' },
        ]}
        sections={[
          {
            key: 'all',
            rows: [
              { name: '小', change: 0.02 },
              { name: '负', change: -0.3 },
              { name: '大', change: 0.1 },
            ],
          },
        ]}
        reason={null}
        stale={null}
        sort={{ id: 'change', desc: true }}
        onSortChange={() => {}}
      />,
    )
    const at = ['大', '小', '负'].map((name) => html.indexOf(`>${name}<`))
    expect(at.every((index) => index > 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})
