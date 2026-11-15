// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { safeSegment, unsafeSegment } from './layout.ts'

describe('品种目录名', () => {
  it('品种里的 ../ 与分隔符进不了路径，编码一一对应、能还原', () => {
    expect(safeSegment('BTCUSDT.P@okx')).toBe('BTCUSDT~2eP~40okx')
    expect(safeSegment('../../etc')).not.toMatch(/[./\\]/)
    expect(safeSegment('a~b')).not.toBe(safeSegment('a~7eb'))
    expect(unsafeSegment(safeSegment('600519.XSHG'))).toBe('600519.XSHG')
    expect(() => safeSegment('')).toThrow()
  })
})
