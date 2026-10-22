// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HISTORY_CACHE_MAX_BYTES, HISTORY_CACHE_MIN_BYTES } from '@katanaview/market/wire'
import { bytesText, capToGb, CAP_MAX_GB, CAP_MIN_GB, gbToCap } from './history-cache-view'

describe('历史缓存的数字', () => {
  it('占用按 B / KB / MB / GB 写', () => {
    expect(bytesText(0)).toBe('0 B')
    expect(bytesText(1536)).toBe('1.5 KB')
    expect(bytesText(5 * 1024 ** 2)).toBe('5.0 MB')
    expect(bytesText(2.25 * 1024 ** 3)).toBe('2.3 GB')
  })
  it('上限按整 GB，落在服务能收的范围里', () => {
    expect(capToGb(2 * 1024 ** 3)).toBe(2)
    expect(capToGb(256 * 1024 ** 2)).toBe(1)
    expect(gbToCap(0)).toBe(1024 ** 3)
    expect(gbToCap(5000)).toBe(1024 ** 4)
    expect(gbToCap(CAP_MIN_GB)).toBeGreaterThanOrEqual(HISTORY_CACHE_MIN_BYTES)
    expect(gbToCap(CAP_MAX_GB)).toBeLessThanOrEqual(HISTORY_CACHE_MAX_BYTES)
  })
})
