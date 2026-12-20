// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { rememberedQty, rememberQty } from './last-qty'

describe('每个品种上次用的数量', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('没用过是 null；用过的按品种各记各的，空的不记', () => {
    expect(rememberedQty('BTCUSDT-PERP.OKX')).toBeNull()
    rememberQty('BTCUSDT-PERP.OKX', '0.02')
    rememberQty('ETHUSDT-PERP.OKX', ' 0.5 ')
    rememberQty('BTCUSDT.OKX', '  ')
    expect(rememberedQty('BTCUSDT-PERP.OKX')).toBe('0.02')
    expect(rememberedQty('ETHUSDT-PERP.OKX')).toBe('0.5')
    expect(rememberedQty('BTCUSDT.OKX')).toBeNull()
    rememberQty('BTCUSDT-PERP.OKX', '0.03')
    expect(rememberedQty('BTCUSDT-PERP.OKX')).toBe('0.03')
  })

  it('存储坏了或不可用：当作没记过，不抛错', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{坏的',
      setItem: () => {
        throw new Error('quota')
      },
    })
    expect(rememberedQty('X')).toBeNull()
    expect(() => rememberQty('X', '1')).not.toThrow()
  })
})
