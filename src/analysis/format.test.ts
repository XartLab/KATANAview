// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { formatValue, plainText, unavailable } from './format'

describe('分析组件里数字的写法', () => {
  it('没有值写「—」，不写 0', () => {
    expect(formatValue(undefined).text).toBe('—')
    expect(formatValue(null, 'percent').text).toBe('—')
    expect(formatValue(Number.NaN, 'price').text).toBe('—')
  })

  it('百分比：小数乘 100，带正负号与颜色', () => {
    expect(formatValue(0.0123, 'percent')).toEqual({ text: '+1.23%', tone: 'up' })
    expect(formatValue(-0.2, 'percent')).toEqual({ text: '−20.00%', tone: 'down' })
    expect(formatValue(0, 'percent')).toEqual({ text: '0.00%', tone: undefined })
    expect(formatValue(0.5, 'percent', { digits: 0 }).text).toBe('+50%')
  })

  it('价格照大小给位数', () => {
    expect(formatValue(60123.456, 'price').text).toBe('60,123.46')
    expect(formatValue(150.12345, 'price').text).toBe('150.1235')
    expect(formatValue(0.000123456789, 'price').text).toBe('0.000123457')
    expect(formatValue(3000, 'price', { digits: 1 }).text).toBe('3,000.0')
  })

  it('紧凑写法与一般数字', () => {
    expect(formatValue(2_500_000, 'compact').text).toBe('2.5M')
    expect(formatValue(-1200, 'compact').text).toBe('−1.2K')
    expect(formatValue(0.7746, 'number').text).toBe('0.77')
    expect(formatValue(-0.5, 'number', { signed: true })).toEqual({ text: '−0.50', tone: 'down' })
  })
})

describe('A 股金额的万亿档', () => {
  it('1e12 起写万亿，两位小数；以下仍是亿', () => {
    expect(formatValue(1.1e12, 'cnAmount').text).toBe('1.10万亿')
    expect(formatValue(1e12, 'cnAmount').text).toBe('1.00万亿')
    expect(formatValue(9.99e11, 'cnAmount').text).toBe('9,990.00亿')
    expect(formatValue(-1.25e12, 'cnAmount').text).toBe('−1.25万亿')
    expect(formatValue(1.1e12, 'compact', { cn: true, signed: true }).text).toBe('+1.10万亿')
  })
})

describe('时刻按哪个时区写', () => {
  // 北京时间 2026-09-30 09:30:15（01:30:15 UTC）：A 股首封的钟点。测试进程的时区是 UTC，「本地」就是 UTC。
  const sealed = Date.parse('2026-09-30T09:30:15+08:00')

  it('不给 zone 跟全局显示时区；给了 zone 按它写，三种时刻格式都一样', () => {
    expect(formatValue(sealed, 'clock').text).toBe('01:30')
    expect(formatValue(sealed, 'clock', { zone: 'Asia/Shanghai' }).text).toBe('09:30')
    expect(formatValue(sealed, 'time', { zone: 'Asia/Shanghai' }).text).toBe('09:30:15')
    expect(formatValue(sealed, 'datetime', { zone: 'Asia/Shanghai' }).text).toBe('09-30 09:30')
    expect(
      formatValue({ stale: { at: 0, reason: { code: 'x' } as never }, value: sealed }, 'clock', {
        zone: 'Asia/Shanghai',
      }).text,
    ).toBe('09:30')
  })
})

describe('当文字写', () => {
  it('字符串原样，数与布尔转成字，对象写成 JSON，没有值是空串', () => {
    expect(plainText('BTC')).toBe('BTC')
    expect(plainText(0.5)).toBe('0.5')
    expect(plainText(false)).toBe('false')
    expect(plainText({ symbol: 'BTC' })).toBe('{"symbol":"BTC"}')
    expect(plainText([1, 2])).toBe('[1,2]')
    expect(plainText(null)).toBe('')
    expect(plainText(undefined)).toBe('')
  })
})

describe('给用户看的原因随界面语言变', () => {
  it('取不到数的原因（msg 描述符）英文界面写英文，切回中文写中文', async () => {
    const symbol = 'XAU'
    const reason = unavailable(msg`没有连接提供 ${symbol} 的行情`)
    expect(plainText(reason)).toBe('没有连接提供 XAU 的行情')
    try {
      await activateLocale('en')
      expect(plainText(reason)).toBe('No feed for XAU')
    } finally {
      await activateLocale('zh-CN')
    }
    expect(plainText(reason)).toBe('没有连接提供 XAU 的行情')
  })
})
