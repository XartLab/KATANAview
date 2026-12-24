// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { boundsOf, rateForm, ratesFrom } from './paper-rates-form'

const META = { commissionRate: '0.00025', commissionMin: '5', stampRate: '0.0005', transferRate: '0.00001' }

describe('模拟盘费率表单（#3044）', () => {
  it('比例按万分之写，滑点按基点；旧账户没有滑点读成 0', () => {
    expect(rateForm(META)).toEqual({
      commissionRate: '2.5',
      commissionMin: '5',
      stampRate: '5',
      transferRate: '0.1',
      slippageBps: '0',
    })
  })

  it('上下限换成表单的单位（照 TSP update_settings）', () => {
    expect(boundsOf('commissionRate')).toEqual({ min: '0', max: '100' })
    expect(boundsOf('stampRate')).toEqual({ min: '0', max: '500' })
    expect(boundsOf('slippageBps')).toEqual({ min: '0', max: '200' })
  })

  it('只交改了的项，换回十进制比例；越界、不是数的点名', () => {
    const base = rateForm({ ...META, slippageBps: '5' })
    expect(ratesFrom({ ...base, commissionRate: '3', slippageBps: '10' }, base)).toEqual({
      ok: true,
      rates: { commissionRate: '0.0003', slippageBps: '10' },
    })
    expect(ratesFrom({ ...base, slippageBps: '250' }, base)).toEqual({ ok: false, field: 'slippageBps' })
    expect(ratesFrom({ ...base, stampRate: '五' }, base)).toEqual({ ok: false, field: 'stampRate' })
    // 开户：空着的用默认
    expect(ratesFrom({ commissionRate: '', slippageBps: '8' })).toEqual({ ok: true, rates: { slippageBps: '8' } })
  })
})
