// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { coverageOf, matchesQuery, reminderParams, reminderSections } from './reminder-model'
import type { TableRow } from './table-rows'

// 「今日重要提醒」件的纯逻辑（#2745）：搜索、类别筛、时间次序、分组、截行与「另有 N 条」、表头覆盖范围的校验。

const row = (id: number, type: string, time: number | null, extra: Partial<TableRow> = {}): TableRow => ({
  id: String(id),
  type,
  time,
  symbol: '605990.XSHG',
  name: '模拟沪主板',
  title: `公告 ${id}`,
  ...extra,
})
const ids = (rows: readonly TableRow[]) => rows.map((item) => item.id)
const params = reminderParams({})

describe('搜索', () => {
  const target = row(1, 'abnormal', 1, {
    symbol: '004997.XSHE',
    name: '*ST模拟主板',
    title: '关于公司股票被叠加实施退市风险警示的提示性公告',
  })
  it.each([
    ['', true],
    ['0049', true],
    ['004997.xshe', true],
    ['*st', true],
    ['退市 风险', true],
    ['退市 复牌', false],
    ['００４９', true],
    ['600519', false],
  ])('「%s」→ %s', (query, expected) => {
    expect(matchesQuery(target, query)).toBe(expected)
  })
})

describe('筛、排、分组', () => {
  const rows = [
    row(1, 'holdings', 300),
    row(2, 'other', 400),
    row(3, 'severeAbnormal', 100),
    row(4, 'regulatory', 300),
    row(5, 'holdings', null),
    row(6, 'abnormal', 200, { title: '股票交易异常波动公告' }),
  ]

  it('other 不进；新的在前，同一刻按原次序，没时刻的排最后', () => {
    expect(ids(reminderSections(rows, params, 90).sections[0].rows)).toEqual(['1', '4', '6', '3', '5'])
  })

  it('早的在前：没时刻的照样排最后', () => {
    expect(ids(reminderSections(rows, { ...params, order: 'asc' }, 90).sections[0].rows)).toEqual([
      '3',
      '6',
      '1',
      '4',
      '5',
    ])
  })

  it('按类别分组：照类别的固定次序，一类一节，空的类不出节', () => {
    const { sections } = reminderSections(rows, { ...params, grouped: true }, 90)
    expect(sections.map((section) => [section.type, ids(section.rows)])).toEqual([
      ['severeAbnormal', ['3']],
      ['abnormal', ['6']],
      ['regulatory', ['4']],
      ['holdings', ['1', '5']],
    ])
  })

  it('选了类别、写了搜索词：都要对得上', () => {
    const picked = reminderSections(rows, { ...params, kinds: ['holdings', 'abnormal'], q: '异常' }, 90)
    expect(ids(picked.sections[0].rows)).toEqual(['6'])
    expect(picked.matched).toBe(1)
  })

  it('超过上限：截掉的条数写在 hidden；分组时各节合计截，节上留这一类的总数', () => {
    const many = Array.from({ length: 5 }, (_, i) => row(i, i < 3 ? 'holdings' : 'regulatory', 100 - i))
    const flat = reminderSections(many, params, 2)
    expect(ids(flat.sections[0].rows)).toEqual(['0', '1'])
    expect(flat.hidden).toBe(3)
    const grouped = reminderSections(many, { ...params, grouped: true }, 4)
    expect(grouped.sections.map((section) => [section.type, section.rows.length, section.total])).toEqual([
      ['regulatory', 2, 2],
      ['holdings', 2, 3],
    ])
    expect(grouped.hidden).toBe(1)
  })
})

describe('参数与表头', () => {
  it('参数缺的、类型不对的取默认', () => {
    expect(reminderParams({ kinds: ['holdings', 3], q: 7, order: 'up', grouped: 'yes' })).toEqual({
      kinds: ['holdings'],
      q: '',
      order: 'desc',
      grouped: false,
    })
  })

  it('覆盖范围按 schema 校验，对不上当没有；读取时刻是 availableAt', () => {
    const coverage = { from: 1, to: 3, reached: 2, complete: false }
    expect(coverageOf({ coverage, availableAt: 5 })).toEqual({ coverage, readAt: 5 })
    expect(coverageOf({ coverage: { ...coverage, complete: 'no' }, availableAt: 'x' })).toEqual({
      coverage: null,
      readAt: null,
    })
    expect(coverageOf(null)).toEqual({ coverage: null, readAt: null })
  })
})
