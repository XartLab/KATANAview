// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createWidgetRegistry } from './widget-registry'
import { MAX_PARAMS_CHARS, mergeParams, parseParams } from './widget-params'

describe('部件参数', () => {
  it('不是 JSON 对象就当空', () => {
    expect(parseParams('')).toEqual({})
    expect(parseParams('[1]')).toEqual({})
    expect(parseParams('{坏')).toEqual({})
    expect(parseParams('{"a":1}')).toEqual({ a: 1 })
  })

  it('合并：null 删键，全空存空串，太长拒', () => {
    expect(mergeParams({ a: 1, b: 2 }, { b: null, c: 'x' })).toBe('{"a":1,"c":"x"}')
    expect(mergeParams({ a: 1 }, { a: null })).toBe('')
    expect(() => mergeParams({}, { big: 'x'.repeat(MAX_PARAMS_CHARS) })).toThrow()
  })
})

describe('登记表', () => {
  it('撤销只撤自己登记的那一条', () => {
    const registry = createWidgetRegistry()
    const first = { extension: 'e', version: '1', id: 'w', name: 'W', entry: 'w.js', network: [] }
    const undoFirst = registry.add(first)
    const second = { ...first, version: '2' }
    registry.add(second)
    undoFirst()
    expect(registry.find('e', 'w')).toBe(second)
  })
})
