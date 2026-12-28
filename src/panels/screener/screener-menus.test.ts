// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { refreshInterval } from './screener-menus'

describe('屏幕的自动刷新间隔（#2926）', () => {
  it('设置里开着：照屏幕自己选的档位（10 秒、1 分钟），选了不刷新就不排', () => {
    expect(refreshInterval('10', true)).toBe(10_000)
    expect(refreshInterval('60', true)).toBe(60_000)
    expect(refreshInterval('off', true)).toBeNull()
    expect(refreshInterval(undefined, true)).toBeNull()
  })

  it('设置里关了：屏幕选哪一档都不排下一次', () => {
    expect(refreshInterval('10', false)).toBeNull()
    expect(refreshInterval('60', false)).toBeNull()
  })
})
