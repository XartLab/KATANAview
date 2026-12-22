// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bytesText } from './history-cache-view'

describe('本地历史占用的数字', () => {
  it('占用按 B / KB / MB / GB 写', () => {
    expect(bytesText(0)).toBe('0 B')
    expect(bytesText(1536)).toBe('1.5 KB')
    expect(bytesText(5 * 1024 ** 2)).toBe('5.0 MB')
    expect(bytesText(2.25 * 1024 ** 3)).toBe('2.3 GB')
  })
})
