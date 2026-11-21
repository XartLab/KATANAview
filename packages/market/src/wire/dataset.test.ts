// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { z } from 'zod'
import { CN_DATASETS } from './cn/datasets.ts'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, CRYPTO_TICKERS } from './crypto.ts'
import { datasetSpecSchema, describeDataset, shapeOfSpec, shapeProblem, type DatasetDefinition } from './dataset.ts'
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

// 决策记录 0058：字段标「可相加」（#2231），矩形树的大小只从这些字段里挑。
describe('字段可相加', () => {
  const STANDARD: readonly DatasetDefinition[] = [
    ...CN_DATASETS,
    ...MACRO_DATASETS,
    CRYPTO_TICKERS,
    CRYPTO_FUNDING,
    CRYPTO_OPEN_INTEREST,
    US_SESSIONS,
  ]
  const PROVIDED = {
    refresh: { kind: 'once' },
    origin: { provider: 'x', official: false, note: '' },
  } as const
  const spec = (fields: DatasetDefinition['fields']) => ({
    ...describeDataset(DEFINITION, PROVIDED),
    fields,
  })

  it('只能写在数值、value 角色的字段上；百分比、价格类的单位（% 与 ratio）不许标', () => {
    const wrong = STANDARD.flatMap((item) =>
      item.fields.flatMap((field) => {
        if (!field.additive) return []
        const ok = field.type === 'number' && field.role === 'value' && field.unit !== '%' && field.unit !== 'ratio'
        return ok ? [] : [`${item.id}.${field.name}`]
      }),
    )
    expect(wrong).toEqual([])
  })

  it('标了哪些写死在这里：加数据集或字段要有意地改这张表（价格、涨跌幅、比率、排名、次数、累计值、有正有负的净额都不标）', () => {
    const marked = Object.fromEntries(
      STANDARD.flatMap((item) => {
        const names = item.fields.filter((field) => field.additive).map((field) => field.name)
        return names.length > 0 ? [[item.id, names]] : []
      }),
    )
    expect(marked).toEqual({
      'cn.limitUp': ['amount', 'floatMarketCap', 'marketCap', 'sealAmount'],
      'cn.broken': ['amount', 'floatMarketCap', 'marketCap'],
      'cn.limitDown': ['amount', 'floatMarketCap', 'marketCap', 'sealAmount'],
      'cn.prevLimitUp': ['amount', 'floatMarketCap', 'marketCap'],
      'cn.limitUpReasons': ['sealAmount'],
      'cn.ladder': ['sealAmount'],
      'cn.dragonTiger': ['buyAmount', 'sellAmount', 'dealAmount', 'amount', 'floatMarketCap'],
      'cn.dragonTigerSeats': ['buyAmount', 'sellAmount'],
      'cn.snapshot': ['amount', 'volume', 'marketCap', 'floatMarketCap'],
      'cn.changes': ['volume', 'amount'],
      'cn.boards': ['marketCap'],
      'cn.breadth': ['amount'],
      'cn.fundFlow': ['inflow', 'outflow'],
      'cn.stockFlow': ['amount'],
      'cn.futures': ['openInterest', 'volume'],
      'cn.futuresOI': ['volume', 'long', 'short'],
      'cn.auction': ['amount', 'volume', 'lateAmount'],
      'crypto.tickers': ['quoteVolume'],
    })
  })

  it('随能力声明推给前端；不写就是没有这个键', () => {
    const base = { name: 'x', label: 'x', type: 'number', role: 'value' } as const
    const parsed = datasetSpecSchema.parse(spec([base, { ...base, name: 'y', additive: true }]))
    expect(parsed.fields[0]).not.toHaveProperty('additive')
    expect(parsed.fields[1].additive).toBe(true)
  })

  it('写在文字、百分比、非 true 的字段上，能力声明过不了校验', () => {
    const base = { name: 'x', label: 'x', type: 'number', role: 'value' } as const
    expect(datasetSpecSchema.safeParse(spec([{ ...base, type: 'text', additive: true }])).success).toBe(false)
    expect(datasetSpecSchema.safeParse(spec([{ ...base, role: 'percent', additive: true }])).success).toBe(false)
    expect(datasetSpecSchema.safeParse(spec([{ ...base, additive: false as unknown as true }])).success).toBe(false)
    expect(datasetSpecSchema.safeParse(spec([{ ...base, additive: true }])).success).toBe(true)
  })
})
