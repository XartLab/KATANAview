// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { widgetPageUrl } from './widget-source'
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

describe('部件页地址', () => {
  const listing = {
    pack: 'demo',
    id: 'movers',
    name: 'M',
    entry: 'a.js',
    hash: 'a'.repeat(64),
    network: [],
    version: '1',
  }
  it('子域名是 w-<16 位十六进制>.localhost，端口是服务的端口，路径里带哈希', () => {
    expect(widgetPageUrl('7731', listing, 'w-0123456789abcdef')).toBe(
      `http://w-0123456789abcdef.localhost:7731/p/demo/movers/${'a'.repeat(64)}`,
    )
  })
  it('每个 realm 一个新的子域名', () => {
    expect(widgetPageUrl('1', listing)).not.toBe(widgetPageUrl('1', listing))
    expect(new URL(widgetPageUrl('1', listing)).hostname).toMatch(/^w-[0-9a-f]{16}\.localhost$/)
  })
})
