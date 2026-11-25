// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { restingHeader, sameUnitHint, unitName, volumeHeader, withPlus } from './volume-unit'

const symbols = { base: 'SIM1', quote: 'USDT' }

describe('成交量列头跟着 $ / 币 变（#1663）', () => {
  it('币模式写成交量与基础币，$ 模式写成交额与计价币', () => {
    expect(volumeHeader('base', symbols)).toBe('成交量 (SIM1)')
    expect(volumeHeader('usd', symbols)).toBe('成交额 (USDT)')
  })

  it('品种里取不到币种名就只写成交量、成交额，不编', () => {
    expect(volumeHeader('base', { base: '', quote: '' })).toBe('成交量')
    expect(volumeHeader('usd', { base: ' ', quote: '' })).toBe('成交额')
  })

  it('挂单量列头一直按币', () => {
    expect(restingHeader(symbols)).toBe('挂单量 (SIM1)')
    expect(restingHeader({ base: '', quote: 'USDT' })).toBe('挂单量')
  })

  it('其他量列的提示指回成交量列的单位', () => {
    expect(unitName('usd', symbols)).toBe('$ (USDT)')
    expect(unitName('base', symbols)).toBe('币 (SIM1)')
    expect(sameUnitHint('usd', symbols)).toBe('单位同成交量列（当前：$ (USDT)）')
    expect(sameUnitHint('base', symbols)).toBe('单位同成交量列（当前：币 (SIM1)）')
  })
})

describe('Delta 的符号（#1673、#1646）', () => {
  it('正数前面加 +，负数与 0 不加', () => {
    expect(withPlus('3.00', 3)).toBe('+3.00')
    expect(withPlus('-6.00', -6)).toBe('-6.00')
    expect(withPlus('0', 0)).toBe('0')
  })

  it('正数但写出来是 0（四舍五入掉了）不加 +', () => {
    expect(withPlus('0.00', 0.001)).toBe('0.00')
  })
})
