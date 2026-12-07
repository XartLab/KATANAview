// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import {
  applyUserPageAction,
  checkPageFields,
  checkPageShape,
  decodeUserPages,
  dimensionFields,
  exportPage,
  filterOpsFor,
  isPageKey,
  metricFields,
  pageIdOf,
  pageKey,
  parsePageFile,
  startingPage,
  type UserPage,
} from './user-page'
import type { PageDefinition } from './user-page-rows'

const fields: DatasetField[] = [
  { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
  { name: 'name', label: 'Name', type: 'text', role: 'label' },
  { name: 'board', label: 'Board', type: 'text', role: 'category' },
  { name: 'last', label: 'Last', type: 'number', unit: 'CNY', role: 'value' },
  { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
  { name: 'time', label: 'Time', type: 'time', role: 'time' },
]

const ranking: PageDefinition = {
  name: '涨幅榜',
  template: 'ranking',
  dataset: 'cn.snapshot',
  rankBy: 'changePercent',
  columns: ['symbol', 'name'],
  filters: [],
}
const ids = () => {
  let n = 0
  return () => `id${(n += 1).toString().padStart(4, '0')}`
}
const paths = (issues: readonly { path: string }[]) => issues.map((issue) => issue.path)

describe('自建分析页的候选字段', () => {
  it('分组只给文字的类别与名称，指标只给数值', () => {
    expect(dimensionFields(fields).map((field) => field.name)).toEqual(['name', 'board'])
    expect(metricFields(fields).map((field) => field.name)).toEqual(['last', 'changePercent'])
  })

  it('筛选的比较方式跟着字段类型', () => {
    expect(filterOpsFor(fields[3]!)).toContain('gte')
    expect(filterOpsFor(fields[1]!)).toContain('contains')
    expect(filterOpsFor(fields[1]!)).not.toContain('gt')
    expect(filterOpsFor(fields[5]!)).toEqual(['present', 'missing'])
  })

  it('新建的起点按字段角色挑：热度榜按类别分组、算平均涨跌；排名榜按百分比字段排', () => {
    expect(startingPage('dimension', 'cn.snapshot', fields)).toMatchObject({
      dimension: 'board',
      metrics: [{ field: 'changePercent', op: 'avg' }],
    })
    expect(startingPage('ranking', 'cn.snapshot', fields)).toMatchObject({
      rankBy: 'changePercent',
      columns: ['symbol', 'name'],
    })
    expect(startingPage('table', 'cn.snapshot', fields).columns).toHaveLength(6)
  })
})

describe('自建分析页的校验（逐项指到字段）', () => {
  it('合规的过', () => {
    const check = checkPageShape(ranking)
    expect(check.ok).toBe(true)
    expect(checkPageFields(ranking, fields)).toEqual([])
  })

  it('形状不对：名字空、模板不认得、数据集没选、列重复、筛选没值', () => {
    const check = checkPageShape({
      name: ' ',
      template: 'url',
      dataset: '',
      columns: ['name', 'name'],
      filters: [{ field: 'last', op: 'gt' }],
    })
    expect(check.ok).toBe(false)
    if (!check.ok) expect(paths(check.issues)).toEqual(['name', 'template', 'dataset', 'columns.1', 'filters.0.value'])
  })

  it('字段对不上：没有这个字段、分组选了数值、排名选了文字、筛选值类型不对', () => {
    const issues = checkPageFields(
      {
        name: 'x',
        template: 'dimension',
        dataset: 'cn.snapshot',
        dimension: 'last',
        metrics: [{ field: 'name', op: 'avg' }],
        columns: ['nope'],
        filters: [
          { field: 'last', op: 'gt', value: 'abc' },
          { field: 'name', op: 'gt', value: 1 },
        ],
        sort: { field: 'last', descending: true },
      },
      fields,
    )
    expect(paths(issues)).toEqual([
      'columns.0',
      'dimension',
      'metrics.0.field',
      'filters.0.value',
      'filters.1.op',
      'sort.field',
    ])
    expect(paths(checkPageFields({ ...ranking, rankBy: 'name' }, fields))).toEqual(['rankBy'])
    expect(paths(checkPageFields({ ...ranking, rankBy: undefined }, fields))).toEqual(['rankBy'])
    expect(paths(checkPageFields({ ...ranking, template: 'table', columns: [] }, fields))).toEqual(['columns'])
  })
})

describe('自建分析页的清单', () => {
  it('建、改、删；重名不收', () => {
    const newId = ids()
    const created = applyUserPageAction([], { type: 'create', definition: ranking }, newId)
    expect(created.result).toEqual({ ok: true, id: 'pg-id0001' })
    const list = created.list
    expect(applyUserPageAction(list, { type: 'create', definition: ranking }, newId).result.ok).toBe(false)
    const updated = applyUserPageAction(
      list,
      { type: 'update', id: 'pg-id0001', definition: { ...ranking, name: '新名' } },
      newId,
    )
    expect(updated.list[0]!.definition.name).toBe('新名')
    expect(applyUserPageAction(updated.list, { type: 'delete', id: 'pg-id0001' }, newId).list).toEqual([])
  })

  it('停用写原因与时刻，启用清掉；装载失败自动停用，改好定义后重新启用', () => {
    const newId = ids()
    const { list } = applyUserPageAction([], { type: 'create', definition: ranking }, newId)
    const off = applyUserPageAction(list, { type: 'enable', id: 'pg-id0001', enabled: false, at: 5 }, newId).list
    expect(off[0]).toMatchObject({ enabled: false, off: { by: 'user', at: 5 } })
    const on = applyUserPageAction(off, { type: 'enable', id: 'pg-id0001', enabled: true, at: 6 }, newId).list
    expect(on[0]).toEqual({ id: 'pg-id0001', enabled: true, definition: ranking })
    const failed = applyUserPageAction(on, { type: 'fail', id: 'pg-id0001', reason: '没有字段 x', at: 7 }, newId).list
    expect(failed[0]).toMatchObject({ enabled: false, off: { by: 'load', reason: '没有字段 x' } })
    const fixed = applyUserPageAction(failed, { type: 'update', id: 'pg-id0001', definition: ranking }, newId).list
    expect(fixed[0]!.enabled).toBe(true)
    // 人手动停的，改定义不会顺手启用
    const userOff = applyUserPageAction(fixed, { type: 'enable', id: 'pg-id0001', enabled: false, at: 8 }, newId).list
    expect(
      applyUserPageAction(userOff, { type: 'update', id: 'pg-id0001', definition: ranking }, newId).list[0]!.enabled,
    ).toBe(false)
  })

  it('解码存档：坏的整项丢掉，停用原因留着', () => {
    const stored: unknown[] = [
      { id: 'pg-good1', enabled: false, off: { by: 'user', at: 1 }, definition: ranking },
      { id: 'bad', enabled: true, definition: ranking },
      { id: 'pg-good2', enabled: true, definition: { ...ranking, template: 'nope' } },
    ]
    expect(decodeUserPages(stored)).toEqual([
      { id: 'pg-good1', enabled: false, off: { by: 'user', at: 1 }, definition: ranking },
    ] satisfies UserPage[])
  })

  it('导出再导入是同一份定义；不是页面文件、版本不对、形状不对都说清', () => {
    const text = exportPage({ definition: ranking })
    expect(text).not.toMatch(/token|secret|key/i)
    expect(parsePageFile(text)).toEqual({ ok: true, definition: ranking })
    const imported = applyUserPageAction([], { type: 'import', text }, ids())
    expect(imported.list[0]!.definition).toEqual(ranking)
    expect(parsePageFile('{').ok).toBe(false)
    expect(parsePageFile('{"format":"katana.workspace"}').ok).toBe(false)
    expect(parsePageFile('{"format":"katana.page","version":9,"page":{}}').ok).toBe(false)
    const broken = parsePageFile(JSON.stringify({ format: 'katana.page', version: 1, page: { ...ranking, name: '' } }))
    expect(broken.ok ? [] : paths(broken.issues)).toEqual(['name'])
  })

  it('面板设置里的工具值', () => {
    expect(pageKey('pg-abcd')).toBe('page:pg-abcd')
    expect(isPageKey('page:pg-abcd')).toBe(true)
    expect(isPageKey('page:../x')).toBe(false)
    expect(pageIdOf('page:pg-abcd')).toBe('pg-abcd')
  })
})
