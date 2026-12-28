// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { cnName, isAshareRef, symbolCode, symbolTip, symbolTitle } from './symbol-identity'
import { watchRow } from './watchlist-model'

describe('品种的身分（#1645）', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('永续带 .P，现货不带，没有场所的原样', () => {
    expect(symbolCode('SIM1USDT-PERP.SIM')).toBe('SIM1USDT.P')
    expect(symbolCode('SIM1USDT.SIM')).toBe('SIM1USDT')
    expect(symbolCode('605990.XSHG')).toBe('605990')
    expect(symbolCode('BTC')).toBe('BTC')
  })

  it('目录里每个品种的显示代码、自选行的名字都是同一个（三处不会各写各的）', () => {
    expect(SIM_INSTRUMENTS.length).toBeGreaterThan(0)
    for (const instrument of SIM_INSTRUMENTS) {
      expect(symbolCode(instrument.ref), instrument.ref).toBe(instrument.code)
      expect(watchRow(instrument.ref, instrument, null).code, instrument.ref).toBe(instrument.code)
      // 目录没连上时只有品种 id，名字也不变。
      expect(watchRow(instrument.ref, undefined, null).code, instrument.ref).toBe(instrument.code)
    }
    expect(SIM_INSTRUMENTS.some((instrument) => instrument.code.endsWith('.P'))).toBe(true)
  })

  it('悬停说明：永续写「永续合约」与 .P，带交易所与计价币；现货不写 .P', () => {
    const perp = SIM_INSTRUMENTS.find((instrument) => instrument.product === 'perp')!
    const tip = symbolTip(perp.ref, perp)
    expect(tip).toContain(perp.code)
    expect(tip).toContain('永续合约（.P）')
    expect(tip).toContain('模拟')
    expect(tip).toContain(`计价 ${perp.quote}`)
    const spot = SIM_INSTRUMENTS.find((instrument) => instrument.product === 'spot')
    if (spot) expect(symbolTip(spot.ref, spot)).not.toContain('永续')
  })

  it('目录没连上：只写名字与交易所，永续靠 id 认，不猜别的', () => {
    expect(symbolTip('SIM1USDT-PERP.SIM')).toBe('SIM1USDT.P · 永续合约（.P） · 模拟')
    expect(symbolTip('SIM1USDT.SIM')).toBe('SIM1USDT · 模拟')
  })

  it('A 股的标题写「名字 代码」，别的市场只有代码；没有名字（目录没到、指数没简称）也只有代码', () => {
    const stock = { venue: 'XSHE', name: '广东鸿图' }
    expect(cnName(stock)).toBe('广东鸿图')
    expect(symbolTitle('002101', stock)).toBe('广东鸿图 002101')
    expect(symbolTitle('002101', { venue: 'XSHE' })).toBe('002101')
    expect(isAshareRef('002101.XSHE')).toBe(true)
    expect(isAshareRef('920992.BJSE')).toBe(true)
    expect(isAshareRef('BTCUSDT.P.BINANCE')).toBe(false)
    expect(symbolTitle('002101', null)).toBe('002101')
    expect(symbolTitle('002101', undefined)).toBe('002101')
    // 港股、美股、加密：即使有名字也不改写。
    expect(symbolTitle('00700', { venue: 'XHKG', name: '腾讯控股' })).toBe('00700')
    expect(symbolTitle('BTCUSDT.P', { venue: 'BINANCE', name: 'Bitcoin' })).toBe('BTCUSDT.P')
  })

  it('悬停说明里 A 股先写名字与代码', () => {
    const tip = symbolTip('002101.XSHE', { venue: 'XSHE', name: '广东鸿图', product: 'spot', quote: 'CNY' })
    expect(tip.startsWith('广东鸿图 002101 · ')).toBe(true)
  })
})
