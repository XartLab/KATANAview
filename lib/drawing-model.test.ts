// drawing-model.test.ts —— Phase 4.1 绘图纯数据模型的确定性单测。
// 覆盖：JSON round-trip、非法输入拒绝、schema version 探测、锚点数量约束。
// 纯函数，无 DOM/React/canvas——node 环境即可跑。

import { describe, expect, it } from 'vitest'
import {
  DRAWINGS_SCHEMA_VERSION,
  createDrawing,
  parseDrawings,
  readDrawingsFromString,
  serializeDrawings,
  validateDrawings,
  type Drawing,
} from './drawing-model'

const SAMPLE: Drawing[] = [
  {
    id: 'a',
    type: 'trendline',
    anchors: [
      { time: 1_700_000_000, price: 100.25 },
      { time: 1_700_000_600, price: 101.5 },
    ],
    createdAt: 1_700_000_000,
  },
  {
    id: 'b',
    type: 'horizontal',
    anchors: [{ time: 1_700_000_000, price: 99.0 }],
    label: '支撑',
    createdAt: 1_700_000_100,
  },
  {
    id: 'c',
    type: 'marker',
    anchors: [{ time: 1_700_000_300, price: 100.75 }],
    createdAt: 1_700_000_200,
  },
  {
    id: 'd',
    type: 'executionArrow',
    anchors: [{ time: 1_700_000_400, price: 102.0 }],
    createdAt: 1_700_000_300,
  },
]

describe('serializeDrawings / parseDrawings round-trip', () => {
  it('往返后数据逐字段相等', () => {
    const json = serializeDrawings(SAMPLE)
    const back = parseDrawings(json)
    expect(back).toEqual(SAMPLE)
  })

  it('序列化产物带当前 schema version', () => {
    const json = serializeDrawings(SAMPLE)
    const parsed = JSON.parse(json) as { schemaVersion: number; drawings: unknown[] }
    expect(parsed.schemaVersion).toBe(DRAWINGS_SCHEMA_VERSION)
    expect(parsed.drawings).toHaveLength(4)
  })

  it('空数组也可 round-trip', () => {
    expect(parseDrawings(serializeDrawings([]))).toEqual([])
  })
})

describe('schema version 探测拒绝', () => {
  it('拒绝未来版本（不静默读错位数据）', () => {
    const json = JSON.stringify({ schemaVersion: DRAWINGS_SCHEMA_VERSION + 1, drawings: [] })
    expect(() => parseDrawings(json)).toThrow(/schema 版本/)
  })

  it('拒绝缺 schemaVersion 的载荷', () => {
    const json = JSON.stringify({ drawings: [] })
    expect(() => parseDrawings(json)).toThrow()
  })
})

describe('非法输入拒绝', () => {
  it('非 JSON 字符串抛错', () => {
    expect(() => parseDrawings('{ not json')).toThrow(/非法 JSON/)
  })

  it('缺 drawings 字段抛错', () => {
    expect(() => parseDrawings(JSON.stringify({ schemaVersion: 1 }))).toThrow(/drawings/)
  })

  it('非数组 drawings 抛错', () => {
    expect(() => parseDrawings(JSON.stringify({ schemaVersion: 1, drawings: { a: 1 } }))).toThrow(/结构不合法/)
  })

  it('未知 type 拒绝', () => {
    const bad = [{ id: 'x', type: 'fibonacci', anchors: [{ time: 1, price: 2 }], createdAt: 1 }]
    expect(validateDrawings(bad)).toBe(false)
    expect(() => parseDrawings(JSON.stringify({ schemaVersion: 1, drawings: bad }))).toThrow(/结构不合法/)
  })

  it('trendline 锚点数量必须为 2', () => {
    const bad = [{ id: 'x', type: 'trendline', anchors: [{ time: 1, price: 2 }], createdAt: 1 }]
    expect(validateDrawings(bad)).toBe(false)
  })

  it('marker 锚点数量必须为 1', () => {
    const bad = [
      { id: 'x', type: 'marker', anchors: [{ time: 1, price: 2 }, { time: 3, price: 4 }], createdAt: 1 },
    ]
    expect(validateDrawings(bad)).toBe(false)
  })

  it('非有限/非法价格锚点拒绝', () => {
    const bad = [{ id: 'x', type: 'marker', anchors: [{ time: 1, price: -5 }], createdAt: 1 }]
    expect(validateDrawings(bad)).toBe(false)
  })

  it('非有限时间锚点拒绝', () => {
    const bad = [{ id: 'x', type: 'marker', anchors: [{ time: Number.NaN, price: 5 }], createdAt: 1 }]
    expect(validateDrawings(bad)).toBe(false)
  })

  it('缺 id / 空 id 拒绝', () => {
    expect(validateDrawings([{ type: 'marker', anchors: [{ time: 1, price: 5 }], createdAt: 1 }])).toBe(false)
    expect(validateDrawings([{ id: '', type: 'marker', anchors: [{ time: 1, price: 5 }], createdAt: 1 }])).toBe(false)
  })

  it('serializeDrawings 拒绝非法数据', () => {
    // 'nope' 故意不是合法 DrawingType——字面量直写会触发 TS2352，所以整体 cast unknown，
    // 运行时的 validateDrawings 才是真校验（拒绝发生在运行时，不是编译期）。
    expect(() =>
      serializeDrawings([{ id: 'x', type: 'nope', anchors: [], createdAt: 1 } as unknown as Drawing]),
    ).toThrow(/不合法/)
  })
})

describe('createDrawing', () => {
  it('生成合法对象并透传 id/时间戳', () => {
    const d = createDrawing(
      'trendline',
      [
        { time: 1_700_000_000, price: 100 },
        { time: 1_700_000_060, price: 101 },
      ],
      undefined,
      'fixed-id',
    )
    expect(d.id).toBe('fixed-id')
    expect(d.type).toBe('trendline')
    expect(d.anchors).toHaveLength(2)
    expect(validateDrawings([d])).toBe(true)
    expect(d.createdAt).toBeGreaterThan(0)
  })

  it('锚点数量不匹配抛错', () => {
    expect(() => createDrawing('marker', [
      { time: 1, price: 2 },
      { time: 3, price: 4 },
    ])).toThrow(/锚点/)
  })

  it('非法价格抛错', () => {
    expect(() => createDrawing('marker', [{ time: 1, price: -2 }])).toThrow(/非法/)
  })
})

describe('readDrawingsFromString（持久化读取，静默回落）', () => {
  it('合法字符串 → 解析结果', () => {
    const json = serializeDrawings(SAMPLE)
    expect(readDrawingsFromString(json)).toEqual(SAMPLE)
  })

  it('非法字符串 → 空数组（不抛）', () => {
    expect(readDrawingsFromString('garbage')).toEqual([])
    expect(readDrawingsFromString(42)).toEqual([])
    expect(readDrawingsFromString(undefined)).toEqual([])
    expect(readDrawingsFromString('')).toEqual([])
  })

  it('版本不匹配 → 空数组（不抛）', () => {
    const future = JSON.stringify({ schemaVersion: 999, drawings: [] })
    expect(readDrawingsFromString(future)).toEqual([])
  })
})
