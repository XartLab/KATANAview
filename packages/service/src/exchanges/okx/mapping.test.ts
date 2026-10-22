// SPDX-License-Identifier: AGPL-3.0-only
import { parseFrame, pickBase } from '@katanaview/market'
import { describe, expect, it } from 'vite-plus/test'
import { baseAmount, NATIVE_BARS, NATIVE_FRAMES, toBar, toInstrument, toQuote, toTrade } from './mapping.ts'
import type { OkxInstrument } from './types.ts'

const raw = (fields: Partial<OkxInstrument>): OkxInstrument => ({
  instType: 'SPOT',
  instId: 'BTC-USDT',
  baseCcy: 'BTC',
  quoteCcy: 'USDT',
  uly: '',
  settleCcy: '',
  ctVal: '',
  ctValCcy: '',
  tickSz: '0.1',
  lotSz: '0.00000001',
  minSz: '0.00001',
  state: 'live',
  listTime: '0',
  ...fields,
})

describe('toInstrument', () => {
  it('现货：代码是基础币加计价币，精度看最小价位的小数位', () => {
    const { instrument, meta } = toInstrument(raw({ tickSz: '0.00001' }))!
    expect(instrument).toMatchObject({ ref: 'BTCUSDT@okx', code: 'BTCUSDT', precision: 5, tickSize: 0.00001 })
    expect(meta).toMatchObject({ instId: 'BTC-USDT', product: 'spot', ctVal: 1, inverse: false })
  })

  it('最小价位是整数（1）精度是 0；科学计数法的写法也认', () => {
    expect(toInstrument(raw({ tickSz: '1' }))!.instrument.precision).toBe(0)
    expect(toInstrument(raw({ tickSz: '1e-8' }))!.instrument.precision).toBe(8)
  })

  it('永续：代码加 .P，基础币与计价币看 uly，数量步长是 张数 × 面值', () => {
    const { instrument } = toInstrument(
      raw({
        instType: 'SWAP',
        instId: 'BTC-USDT-SWAP',
        baseCcy: '',
        quoteCcy: '',
        uly: 'BTC-USDT',
        settleCcy: 'USDT',
        ctVal: '0.01',
        ctValCcy: 'BTC',
        lotSz: '1',
        minSz: '3',
      }),
    )!
    expect(instrument).toMatchObject({ code: 'BTCUSDT.P', product: 'perp', base: 'BTC', quote: 'USDT', qtyStep: 0.01 })
    expect(instrument.minQty).toBe(0.03)
  })

  it('不接的：已暂停、没有面值、面值币种对不上、不是现货 / 永续', () => {
    expect(toInstrument(raw({ state: 'suspend' }))).toBeNull()
    expect(toInstrument(raw({ instType: 'FUTURES' }))).toBeNull()
    const swap = { instType: 'SWAP', baseCcy: '', quoteCcy: '', uly: 'BTC-USDT', settleCcy: 'USDT', ctVal: '0.01' }
    expect(toInstrument(raw({ ...swap, ctValCcy: 'XYZ' }))).toBeNull()
    expect(toInstrument(raw({ ...swap, ctValCcy: 'BTC', ctVal: '' }))).toBeNull()
    expect(toInstrument(raw({ tickSz: '0' }))).toBeNull()
  })
})

describe('数量换算', () => {
  const meta = (fields: Partial<Parameters<typeof baseAmount>[0]>) => ({
    instId: 'X',
    ref: 'X@okx',
    product: 'perp' as const,
    base: 'BTC',
    quote: 'USDT',
    ctVal: 0.01,
    inverse: false,
    ...fields,
  })

  it('现货原样；正向永续乘面值；反向永续 张数 × 面值 ÷ 价格', () => {
    expect(baseAmount(meta({ product: 'spot', ctVal: 1 }), 2.5, 100)).toBe(2.5)
    expect(baseAmount(meta({}), 300, 60000)).toBeCloseTo(3, 12)
    expect(baseAmount(meta({ inverse: true, ctVal: 100 }), 600, 60000)).toBeCloseTo(1, 12)
    expect(baseAmount(meta({ inverse: true, ctVal: 100 }), 600, 0)).toBe(0)
  })
})

describe('toQuote / toBar / toTrade', () => {
  const spot = toInstrument(raw({}))!.meta

  it('行情：涨跌幅按 24 小时前的开盘算；开盘价缺了涨跌幅是 0；最新价不是数就没有这条', () => {
    const ticker = { instId: 'BTC-USDT', last: '110', open24h: '100', vol24h: '1', volCcy24h: '5000', ts: '1' }
    expect(toQuote(ticker, spot)).toEqual({ last: 110, changePercent: 10, quoteVolume: 5000 })
    expect(toQuote({ ...ticker, open24h: '' }, spot)!.changePercent).toBe(0)
    expect(toQuote({ ...ticker, last: '' }, spot)).toBeNull()
  })

  it('K 线：成交量取基础币那一列，缺了退回第 6 列；有一项不是数就丢', () => {
    expect(toBar(['1000', '1', '3', '0.5', '2', '10', '4', '8', '1'])).toEqual({
      time: 1000,
      open: 1,
      high: 3,
      low: 0.5,
      close: 2,
      volume: 4,
    })
    expect(toBar(['1000', '1', '3', '0.5', '2', '10'])!.volume).toBe(10)
    expect(toBar(['1000', 'x', '3', '0.5', '2', '10', '4'])).toBeNull()
  })

  it('逐笔：方向认不得是 unknown；缺编号 / 价格就丢', () => {
    const trade = { instId: 'BTC-USDT', tradeId: '7', px: '100', sz: '2', side: 'buy', ts: '5' }
    expect(toTrade(trade, spot)).toEqual({ id: '7', time: 5, price: 100, amount: 2, side: 'buy' })
    expect(toTrade({ ...trade, side: '?' }, spot)!.side).toBe('unknown')
    expect(toTrade({ ...trade, tradeId: '' }, spot)).toBeNull()
    expect(toTrade({ ...trade, px: 'x' }, spot)).toBeNull()
  })
})

describe('周期', () => {
  it('原生周期都是合法的周期 id，并且各自对得上 OKX 的 bar', () => {
    for (const id of NATIVE_FRAMES) expect(parseFrame(id), id).not.toBeNull()
    expect(NATIVE_BARS).toMatchObject({
      M1: '1m',
      H1: '1H',
      H4: '4H',
      H6: '6Hutc',
      D: '1Dutc',
      W: '1Wutc',
      MN: '1Mutc',
    })
  })

  it('≥ 6 小时的一律用 UTC 版本（不带 utc 的日线从北京时间 0 点起算，对不上我们的桶）', () => {
    for (const [id, bar] of Object.entries(NATIVE_BARS)) {
      const frame = parseFrame(id)!
      const long =
        frame.unit === 'D' || frame.unit === 'W' || frame.unit === 'MN' || (frame.unit === 'H' && frame.n >= 6)
      expect(bar.endsWith('utc'), id).toBe(long)
    }
  })

  it('常用的非原生周期都合得出来（从哪个原生周期合）', () => {
    expect(pickBase('M45', NATIVE_FRAMES)).toBe('M15')
    expect(pickBase('D2', NATIVE_FRAMES)).toBe('D')
    expect(pickBase('MN3', NATIVE_FRAMES)).toBe('MN')
    expect(pickBase('Y', NATIVE_FRAMES)).toBe('MN')
    expect(pickBase('S30', NATIVE_FRAMES)).toBeNull()
  })
})
