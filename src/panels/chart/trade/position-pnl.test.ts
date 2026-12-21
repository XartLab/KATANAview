// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { HIDDEN_PNL, NO_PNL, PNL_UNITS, hasPnl, isPnlUnit, nextPnlUnit, pnlText } from './position-pnl'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const base = { qty: '2', avgPrice: '100', price: '102.5', money: { amount: '5', currency: 'USDT' }, tick: '0.5' }

describe('盈亏文字：金额 / 跳数 / 百分比', () => {
  it('金额：台账算的浮盈，带币种，千分位，涨红跌绿的方向给 tone', () => {
    expect(pnlText('money', { ...base, money: { amount: '1234.5', currency: 'USDT' } })).toEqual({
      text: '+1,234.50 USDT',
      tone: 'up',
    })
    expect(pnlText('money', { ...base, money: { amount: '-8.11', currency: 'USDT' } })).toEqual({
      text: '−8.11 USDT',
      tone: 'down',
    })
    expect(pnlText('money', { ...base, money: null })).toEqual(NO_PNL)
    // 一块钱以上写两位（回放价的小数很长，不照单全写）；不到一块钱最多写四位，免得小额写成 0.00
    expect(pnlText('money', { ...base, money: { amount: '66.99186264', currency: 'USDT' } }).text).toBe('+66.99 USDT')
    expect(pnlText('money', { ...base, money: { amount: '-0.0123456', currency: 'USDT' } }).text).toBe('−0.01 USDT')
    // 按币种位数写成零的，不带号（同仓位簿）
    expect(pnlText('money', { ...base, money: { amount: '0.004', currency: 'USDT' } }).text).toBe('0.00 USDT')
  })

  it('跳数：价差 ÷ 最小价位，多头价涨为正；空头价涨为负', () => {
    expect(pnlText('ticks', base)).toEqual({ text: '+5 跳', tone: 'up' })
    expect(pnlText('ticks', { ...base, qty: '-2' })).toEqual({ text: '−5 跳', tone: 'down' })
    expect(pnlText('ticks', { ...base, price: '99' })).toEqual({ text: '−2 跳', tone: 'down' })
  })

  it('百分比：价差 ÷ 开仓均价，两位小数', () => {
    expect(pnlText('percent', base)).toEqual({ text: '+2.50%', tone: 'up' })
    expect(pnlText('percent', { ...base, qty: '-1', price: '99' })).toEqual({ text: '+1.00%', tone: 'up' })
    expect(pnlText('percent', { ...base, price: '100' })).toEqual({ text: '0.00%', tone: null })
  })

  it('隐藏：不写盈亏（空文字），不是「—」；四个单位都认', () => {
    expect(pnlText('hidden', base)).toEqual(HIDDEN_PNL)
    expect(PNL_UNITS.map(([unit]) => unit)).toEqual(['money', 'ticks', 'percent', 'hidden'])
    expect(isPnlUnit('hidden')).toBe(true)
    expect(isPnlUnit('bogus')).toBe(false)
    // 点仓位标签循环切换（#1732 F5）
    expect(['money', 'ticks', 'percent', 'hidden'].map((unit) => nextPnlUnit(unit as never))).toEqual([
      'ticks',
      'percent',
      'hidden',
      'money',
    ])
    expect([HIDDEN_PNL, NO_PNL, null].map(hasPnl)).toEqual([false, false, false])
    expect(hasPnl(pnlText('percent', base))).toBe(true)
  })

  it('算不出就写「—」，不猜：没有现价、没有最小价位（跳数）、没有均价', () => {
    expect(pnlText('ticks', { ...base, tick: null })).toEqual(NO_PNL)
    expect(pnlText('ticks', { ...base, tick: '0' })).toEqual(NO_PNL)
    expect(pnlText('percent', { ...base, price: null })).toEqual(NO_PNL)
    expect(pnlText('percent', { ...base, avgPrice: null })).toEqual(NO_PNL)
    expect(pnlText('percent', { ...base, qty: '0' })).toEqual(NO_PNL)
  })
})
