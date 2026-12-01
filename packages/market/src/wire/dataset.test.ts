// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { z } from 'zod'
import { CN_DATASETS } from './cn/datasets.ts'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, CRYPTO_TICKERS } from './crypto.ts'
import { describeDataset, shapeOfSpec, shapeProblem, type DatasetDefinition } from './dataset.ts'
import { MACRO_DATASETS } from './macro.ts'
import { US_SESSIONS } from './us.ts'
import { sourceInfoSchema } from './protocol.ts'
import { sourceInfo } from './test-support.ts'

const DEFINITION: DatasetDefinition = {
  id: 'cn.example',
  name: '例子',
  shape: 'table',
  params: z.object({ date: z.string().describe('交易日'), count: z.number().int().min(1).optional() }).strict(),
  fields: [
    { name: 'code', label: '代码', type: 'text', role: 'key' },
    { name: 'change', label: '涨跌幅', type: 'number', unit: '%', role: 'percent' },
  ],
}
const PROVIDED = {
  refresh: { kind: 'interval', seconds: 60 },
  origin: { provider: '东方财富', official: false, note: '公开接口，不是官方' },
} as const

describe('数据集描述', () => {
  it('参数从 zod 转成 JSON Schema（给界面与 Agent 看），没有 $schema 样板', () => {
    const spec = describeDataset(DEFINITION, PROVIDED)
    expect(spec.params).toEqual({
      type: 'object',
      properties: {
        date: { type: 'string', description: '交易日' },
        // zod 4 的 .int() 就是安全整数，转出来带上界
        count: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      },
      required: ['date'],
      additionalProperties: false,
    })
    expect(spec).toMatchObject({ id: 'cn.example', fields: DEFINITION.fields, ...PROVIDED })
  })

  it('能力声明带着数据集过校验；编号不是点分小驼峰、字段为空的拒收', () => {
    const spec = describeDataset(DEFINITION, PROVIDED)
    expect(sourceInfoSchema.safeParse({ ...sourceInfo(), datasets: [spec] }).success).toBe(true)
    expect(() => describeDataset({ ...DEFINITION, id: 'limitUp' }, PROVIDED)).toThrow()
    expect(() => describeDataset({ ...DEFINITION, id: 'cn.limit-up' }, PROVIDED)).toThrow()
    expect(() => describeDataset({ ...DEFINITION, fields: [] }, PROVIDED)).toThrow()
  })
})

// 决策记录 0058：标准数据集都写形状，形状对得上字段。
describe('数据集的形状', () => {
  const STANDARD: readonly DatasetDefinition[] = [
    ...CN_DATASETS,
    ...MACRO_DATASETS,
    CRYPTO_TICKERS,
    CRYPTO_FUNDING,
    CRYPTO_OPEN_INTEREST,
    US_SESSIONS,
  ]

  it('每个标准数据集的形状都对得上它的字段', () => {
    const wrong = STANDARD.flatMap((item) => {
      const problem = shapeProblem(item.shape, item.fields)
      return problem ? [`${item.id}: ${problem}`] : []
    })
    expect(wrong).toEqual([])
  })

  it('形状随能力声明推给前端', () => {
    const spec = describeDataset(DEFINITION, {
      refresh: { kind: 'once' },
      origin: { provider: 'x', official: false, note: '' },
    })
    expect(spec.shape).toBe('table')
  })

  it('没写形状的当表格', () => {
    expect(shapeOfSpec({})).toBe('table')
    expect(shapeOfSpec({ shape: 'event' })).toBe('event')
  })

  it('形状与字段对不上就拒绝登记', () => {
    expect(shapeProblem('event', DEFINITION.fields)).not.toBeNull()
    expect(() =>
      describeDataset(
        { ...DEFINITION, shape: 'event' },
        { refresh: { kind: 'once' }, origin: { provider: 'x', official: false, note: '' } },
      ),
    ).toThrow(/shape event/)
    expect(shapeProblem('series', [{ name: 'v', label: 'v', type: 'number', role: 'value' }])).not.toBeNull()
    expect(shapeProblem('matrix', DEFINITION.fields)).not.toBeNull()
  })
})
