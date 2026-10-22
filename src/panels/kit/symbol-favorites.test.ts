// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { MAX_SYMBOL_FAVORITES, applySymbolFavoriteAction, decodeSymbolFavorites } from './symbol-favorites'

describe('品种收藏', () => {
  it('toggle 收藏再取消；set 重复收藏不变，原样返回同一个数组', () => {
    const one = applySymbolFavoriteAction([], { type: 'toggle', base: 'BTC' })
    expect(one).toEqual({ favorites: ['BTC'], result: { ok: true, message: '已收藏 BTC' } })
    const again = applySymbolFavoriteAction(one.favorites, { type: 'set', base: 'BTC', on: true })
    expect(again.favorites).toBe(one.favorites)
    expect(applySymbolFavoriteAction(one.favorites, { type: 'toggle', base: 'BTC' }).favorites).toEqual([])
    expect(applySymbolFavoriteAction([], { type: 'set', base: 'ETH', on: false }).result).toEqual({ ok: true })
  })

  it('空代码、过长的代码拒绝；满了不能再收藏，但能取消', () => {
    expect(applySymbolFavoriteAction([], { type: 'toggle', base: '' }).result.ok).toBe(false)
    expect(applySymbolFavoriteAction([], { type: 'toggle', base: 'X'.repeat(33) }).result.ok).toBe(false)
    const full = Array.from({ length: MAX_SYMBOL_FAVORITES }, (_, index) => `A${index}`)
    expect(applySymbolFavoriteAction(full, { type: 'toggle', base: 'NEW' }).result.ok).toBe(false)
    expect(applySymbolFavoriteAction(full, { type: 'toggle', base: 'A0' }).favorites).toHaveLength(199)
  })

  it('clear 清空；本来就空时原样返回', () => {
    expect(applySymbolFavoriteAction(['BTC', 'ETH'], { type: 'clear' }).favorites).toEqual([])
    const empty: string[] = []
    expect(applySymbolFavoriteAction(empty, { type: 'clear' }).favorites).toBe(empty)
  })

  it('读存档：丢掉不是字符串的、空的、重复的，超出上限的部分丢掉', () => {
    expect(decodeSymbolFavorites(['BTC', 3, '', 'BTC', null, 'ETH'])).toEqual(['BTC', 'ETH'])
    expect(decodeSymbolFavorites('BTC')).toEqual([])
    const many = Array.from({ length: MAX_SYMBOL_FAVORITES + 20 }, (_, index) => `A${index}`)
    expect(decodeSymbolFavorites(many)).toHaveLength(MAX_SYMBOL_FAVORITES)
  })
})
