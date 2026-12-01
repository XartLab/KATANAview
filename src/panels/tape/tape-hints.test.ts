// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tapeColumnName } from './tape-hints'

const symbols = { base: 'SIM1', quote: 'USDT' }

describe('Smart Tape 列头的单位（#1663）', () => {
  it('$ 模式：数量列是成交额 (USDT)，挂单量列仍是挂单量 (SIM1)，两列的单位一眼分得开', () => {
    expect(tapeColumnName('size', 'usd', symbols, '数量')).toBe('成交额 (USDT)')
    expect(tapeColumnName('sizes', 'usd', symbols, '挂单量')).toBe('挂单量 (SIM1)')
  })

  it('币模式：数量列是成交量 (SIM1)，挂单量列不变', () => {
    expect(tapeColumnName('size', 'base', symbols, '数量')).toBe('成交量 (SIM1)')
    expect(tapeColumnName('sizes', 'base', symbols, '挂单量')).toBe('挂单量 (SIM1)')
  })

  it('取不到基础币时挂单量只写「挂单量」；没有单位的列用设置里的列名', () => {
    expect(tapeColumnName('sizes', 'usd', { base: '', quote: 'USDT' }, '挂单量')).toBe('挂单量')
    expect(tapeColumnName('price', 'usd', symbols, '价格')).toBe('价格')
    expect(tapeColumnName('bar', 'usd', symbols, undefined)).toBeUndefined()
  })
})
