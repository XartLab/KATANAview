// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseQtyInput, tradeButtonText } from './trade-qty'

describe('买卖条数量框的输入', () => {
  it('正数照存，输入中间态（"0."、"1."）放行', () => {
    expect(parseQtyInput('5')).toBe(5)
    expect(parseQtyInput('0.25')).toBe(0.25)
    expect(parseQtyInput('0.')).toBe(0)
    expect(parseQtyInput('1.')).toBe(1)
  })

  it('清空与只敲了小数点存 0：下单时用品种的默认数量，不再是红框报错', () => {
    expect(parseQtyInput('')).toBe(0)
    expect(parseQtyInput('.')).toBe(0)
  })

  it('不是非负小数、超过上限的这次输入不收', () => {
    for (const text of ['abc', '-1', '1e3', '1.2.3', ' 1']) expect(parseQtyInput(text), text).toBeNull()
    expect(parseQtyInput('1000000')).toBe(1_000_000)
    expect(parseQtyInput('1000001')).toBeNull()
  })
})

describe('买卖按钮上的字', () => {
  it('有价写价，没有价只写「卖」「买」，不放「—」占位', () => {
    expect(tradeButtonText('卖', '107,738.5')).toBe('卖 107,738.5')
    expect(tradeButtonText('买', '107,738.5')).toBe('买 107,738.5')
    expect(tradeButtonText('卖', null)).toBe('卖')
    expect(tradeButtonText('买', null)).toBe('买')
  })
})
