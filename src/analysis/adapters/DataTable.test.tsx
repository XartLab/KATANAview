// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { TableColumn } from '../table-rows'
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
})

// 到阈值的进度（threshold 列，#2659 设计评审）：数不带正负号、方向写箭头；阈值处一道刻度；过了阈值的那截加深，超出满格加溢出标、不截掉。
describe('threshold 列', () => {
  const gauge: TableColumn[] = [
    { key: 'name', label: '名称', format: 'text' },
    { key: 'shown', label: '接近度', format: 'percent', item: 'threshold' },
  ]
  const html = (shown: number) =>
    render(<DataTable columns={gauge} sections={[{ key: 's', rows: [{ name: 'A', shown }] }]} containerWidth={4000} />)

  it('向上 0.6：「↑60%」，涨色，没有加深的那截', () => {
    const out = html(0.6)
    expect(out).toContain('↑60%')
    expect(out).toContain('kc-an-cell-bars is-gauge is-up')
    expect(out).toContain('kc-an-gauge-tick')
    expect(out).not.toContain('kc-an-gauge-over')
  })

  it('向下 1.04：「↓104%」，跌色，过了刻度的那截加深', () => {
    const out = html(-1.04)
    expect(out).toContain('↓104%')
    expect(out).not.toContain('−104%')
    expect(out).toContain('kc-an-cell-bars is-gauge is-down')
    expect(out).toContain('kc-an-gauge-over')
    expect(out).not.toContain('kc-an-gauge-clip')
  })

  it('超出满格（1.25 倍阈值）：画满加溢出标，数照写', () => {
    const out = html(1.6)
    expect(out).toContain('↑160%')
    expect(out).toContain('kc-an-gauge-clip')
  })
})
