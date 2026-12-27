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

describe('加密模拟盘的四档费率（#3255）', () => {
  const crypto = { ...META, market: 'crypto' as const, commissionRate: '0.001' }

  it('没分档的老账户四档都写成那一个费率；改一档就整张交，别的档照旧', () => {
    const base = rateForm(crypto)
    expect(base).toMatchObject({ spotMaker: '10', spotTaker: '10', perpMaker: '10', perpTaker: '10' })
    expect(ratesFrom({ ...base }, base)).toEqual({ ok: true, rates: {} })
    expect(ratesFrom({ ...base, perpTaker: '5' }, base)).toEqual({
      ok: true,
      rates: { fees: { spot: { maker: '0.001', taker: '0.001' }, perp: { maker: '0.001', taker: '0.0005' } } },
    })
  })

  it('开户没填的档用 OKX 普通用户的数；越界点名那一档', () => {
    expect(ratesFrom({ perpMaker: '1' })).toEqual({
      ok: true,
      rates: { fees: { spot: { maker: '0.0008', taker: '0.001' }, perp: { maker: '0.0001', taker: '0.0005' } } },
    })
    expect(ratesFrom({})).toEqual({ ok: true, rates: {} })
    expect(ratesFrom({ perpMaker: '101' })).toEqual({ ok: false, field: 'perpMaker' })
  })
})
