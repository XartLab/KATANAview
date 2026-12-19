// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkParams, parseParamsSchema, type ParamsSchema } from './engine-params.ts'

const RAW = {
  type: 'object',
  title: 'Trend',
  properties: {
    risk: { type: 'string', title: 'Risk', unit: 'USDT', default: '30' },
    entry_period: { type: 'integer', minimum: 2, maximum: 200, default: 20 },
    ratio: { type: 'number', minimum: 0, maximum: 1 },
    mode: { type: 'string', enum: ['fast', 'slow'] },
    flip: { type: 'boolean', description: 'Flip the side' },
  },
}

function schema(): ParamsSchema {
  const parsed = parseParamsSchema(RAW)
  if (!parsed.ok) throw new Error(parsed.errors.join('; '))
  return parsed.schema
}

describe('parseParamsSchema', () => {
  it('认的写法全收，整理成同样的形状', () => {
    expect(schema()).toEqual(RAW)
  })

  it('顶层要是 object 且带 properties', () => {
    expect(parseParamsSchema({ type: 'array', properties: {} })).toEqual({
      ok: false,
      errors: ['type: must be "object"'],
    })
    expect(parseParamsSchema({ type: 'object' })).toEqual({ ok: false, errors: ['properties: must be an object'] })
    expect(parseParamsSchema(null)).toEqual({ ok: false, errors: ['schema: must be an object'] })
  })

  it('别的写法整份拒收，错误写明是哪个键', () => {
    expect(parseParamsSchema({ ...RAW, required: ['risk'] })).toEqual({
      ok: false,
      errors: ['schema: unsupported key "required"'],
    })
    const bad = parseParamsSchema({ type: 'object', properties: { risk: { type: 'string', pattern: '^[0-9]+$' } } })
    expect(bad).toEqual({ ok: false, errors: ['properties.risk: unsupported key "pattern"'] })
    const type = parseParamsSchema({ type: 'object', properties: { risk: { type: 'array' } } })
    expect(type).toEqual({
      ok: false,
      errors: ['properties.risk.type: must be one of number, integer, string, boolean'],
    })
  })

  it('minimum / maximum 只给数，enum 和 default 要对得上类型与范围', () => {
    const one = (property: Record<string, unknown>) =>
      parseParamsSchema({ type: 'object', properties: { p: property } })
    expect(one({ type: 'string', minimum: 1 })).toMatchObject({
      ok: false,
      errors: ['properties.p.minimum: only allowed on number or integer'],
    })
    expect(one({ type: 'integer', minimum: 5, maximum: 1 })).toMatchObject({ ok: false })
    expect(one({ type: 'integer', enum: [1, 2.5] })).toMatchObject({
      ok: false,
      errors: ['properties.p.enum[1]: must be an integer'],
    })
    expect(one({ type: 'integer', maximum: 10, default: 11 })).toMatchObject({
      ok: false,
      errors: ['properties.p.default: must be <= 10'],
    })
    expect(one({ type: 'string', enum: [] })).toMatchObject({ ok: false })
  })
})

describe('checkParams', () => {
  it('合法：只写一部分也行，原样带回', () => {
    expect(checkParams(schema(), { entry_period: 30, mode: 'fast', flip: true })).toEqual({
      ok: true,
      params: { entry_period: 30, mode: 'fast', flip: true },
    })
    expect(checkParams(schema(), {})).toEqual({ ok: true, params: {} })
  })

  it('越界：低于 minimum、高于 maximum、不在 enum 里', () => {
    expect(checkParams(schema(), { entry_period: 1, ratio: 1.5, mode: 'medium' })).toEqual({
      ok: false,
      errors: ['entry_period: must be >= 2', 'ratio: must be <= 1', 'mode: must be one of ["fast","slow"]'],
    })
  })

  it('错类型：整数收不了小数，数字收不了字符串、NaN', () => {
    expect(checkParams(schema(), { entry_period: 20.5, ratio: '0.5', flip: 1, risk: 30 })).toEqual({
      ok: false,
      errors: [
        'entry_period: must be an integer',
        'ratio: must be a finite number',
        'flip: must be a boolean',
        'risk: must be a string',
      ],
    })
    expect(checkParams(schema(), { ratio: Number.NaN }).ok).toBe(false)
    expect(checkParams(schema(), 'x')).toEqual({ ok: false, errors: ['params: must be an object'] })
  })

  it('不认识的键拒收（包括 __proto__ 这类）', () => {
    expect(checkParams(schema(), { leverage: 3 })).toEqual({ ok: false, errors: ['leverage: unknown parameter'] })
    expect(checkParams(schema(), JSON.parse('{"__proto__": 1}')).ok).toBe(false)
    expect(checkParams(schema(), { toString: 'x' }).ok).toBe(false)
  })
})
