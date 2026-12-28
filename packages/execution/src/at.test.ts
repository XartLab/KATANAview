// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { at, splitPair } from './at.ts'

describe('at / splitPair：越界与拆不出来是 bug，要抛出来', () => {
  it('范围内取到值，越界抛 RangeError', () => {
    expect(at(['a', 'b'], 1)).toBe('b')
    expect(() => at(['a'], 1)).toThrow(RangeError)
    expect(() => at([], 0)).toThrow(RangeError)
  })

  it('拆键：两段取到，缺一段抛 RangeError', () => {
    expect(splitPair('acc|BTC', '|')).toEqual(['acc', 'BTC'])
    expect(() => splitPair('acc', '|')).toThrow(RangeError)
  })
})
