// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import vectors from '../transform.vectors.json'
import { runTransform } from './run-transform'

type Case = {
  name: string
  steps: unknown[]
  params: Record<string, unknown> | null
  project?: string[]
  expected: Record<string, unknown>[]
}

const pick = (rows: Record<string, unknown>[], project?: string[]) =>
  project ? rows.map((row) => Object.fromEntries(project.map((key) => [key, row[key] ?? null]))) : rows

function expectRows(actual: Record<string, unknown>[], expected: Record<string, unknown>[]) {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((row, i) => {
    expect(Object.keys(actual[i]).sort()).toEqual(Object.keys(row).sort())
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'number') expect(actual[i][key] as number).toBeCloseTo(value, 6)
      else expect(actual[i][key] ?? null).toEqual(value)
    }
  })
}

describe('transform 的金样例（期望值由 pandas 算，见 transform.vectors.json）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  for (const item of vectors.cases as Case[]) {
    it(`${item.name}：与 pandas 的结果一致`, async () => {
      const table = await runTransform(vectors.input, item.steps, item.params ?? undefined)
      expectRows(pick(table.rows, item.project), pick(item.expected, item.project))
    })
  }

  it('表达式不用 eval：全局 Function 换成会抛错的，八种步骤照样跑通', async () => {
    const forbidden = function () {
      throw new Error('不许用 Function 构造器')
    }
    vi.stubGlobal('Function', forbidden)
    for (const item of vectors.cases as Case[]) {
      const table = await runTransform(vectors.input, item.steps, item.params ?? undefined)
      expectRows(pick(table.rows, item.project), pick(item.expected, item.project))
    }
  })

  it('字段说明跟着列走，列名就是表头', async () => {
    const table = await runTransform([{ a: 1, s: 'x' }], [{ calculate: 'datum.a + 1', as: 'b' }])
    expect(table.fields.map((field) => [field.name, field.type])).toEqual([
      ['a', 'number'],
      ['s', 'text'],
      ['b', 'number'],
    ])
  })

  it('表达式里用了没声明的名字、白名单外的函数：报错，不悄悄给空', async () => {
    await expect(runTransform([{ a: 1 }], [{ calculate: 'datum.a * missing', as: 'b' }])).rejects.toThrow()
    await expect(runTransform([{ a: 1 }], [{ calculate: 'datum.a.toFixed(2)', as: 'b' }])).rejects.toThrow(/callee/i)
  })

  it('参数可以是数、文字、布尔的数组：按在不在清单里筛（#2461 的自选筛选）；空清单筛完是空表', async () => {
    const rows = [{ symbol: 'A' }, { symbol: 'B' }, { symbol: 'C' }]
    const steps = [{ filter: 'indexof(list, datum.symbol) >= 0' }]
    expect((await runTransform(rows, steps, { list: ['C', 'A'] })).rows).toEqual([{ symbol: 'A' }, { symbol: 'C' }])
    expect((await runTransform(rows, steps, { list: [] })).rows).toEqual([])
    // 数组里混了对象的不认，同别的不认的参数：表达式里用到就报错，不悄悄给空。
    await expect(runTransform(rows, steps, { list: [{ symbol: 'A' }] })).rejects.toThrow()
  })

  it('没有步骤：原样返回', async () => {
    expect((await runTransform([{ a: 1 }], [])).rows).toEqual([{ a: 1 }])
  })
})
