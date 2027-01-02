// SPDX-License-Identifier: AGPL-3.0-only
import { contractSize } from '@katanaview/market/instruments'
import { parseFrame } from '@katanaview/market/frames'
import { pickBase } from '@katanaview/market/resample-feed'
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
    expect(instrument).toMatchObject({ ref: 'BTCUSDT.OKX', code: 'BTCUSDT', precision: 5, tickSize: 0.00001 })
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
    // 下单面板的「张」按它换算（#1757 审查：写死 1 会让下单量放大 1 / ctVal 倍）
    expect(instrument).toMatchObject({ contractMultiplier: 1, unitOfMeasureQty: 0.01, unitOfMeasure: 'BTC' })
    expect(contractSize(instrument)).toBe(0.01)
  })

  // 取值：主会话 2026-11-15 读自 OKX 公开接口 /api/v5/public/instruments?instType=SWAP：BTC-USDT-SWAP ctVal "0.01"、ctValCcy BTC、ctMult "1"、ctType linear；
  // ETH-USDT-SWAP ctVal "0.1"、ctValCcy ETH、ctMult "1"。
  it('ETH 永续：每张 0.1 ETH；乘数仍是整数 1，小数面值不进 contract_multiplier', () => {
    const swap = {
      instType: 'SWAP',
      instId: 'ETH-USDT-SWAP',
      uly: 'ETH-USDT',
      settleCcy: 'USDT',
      ctVal: '0.1',
      ctValCcy: 'ETH',
      ctMult: '1',
    }
    const { instrument } = toInstrument(raw(swap))!
    expect(instrument).toMatchObject({ contractMultiplier: 1, unitOfMeasureQty: 0.1, unitOfMeasure: 'ETH' })
    expect(Number.isInteger(instrument.contractMultiplier)).toBe(true)
    expect(contractSize(instrument)).toBe(0.1)
  })

  it('contract_multiplier 取接口的 ctMult（整数）；不是正整数的不接', () => {
    const swap = {
      instType: 'SWAP',
      instId: 'BTC-USDT-SWAP',
      uly: 'BTC-USDT',
      settleCcy: 'USDT',
      ctVal: '0.01',
      ctValCcy: 'BTC',
    } as const
    const ok = toInstrument(raw({ ...swap, ctMult: '10' }))!.instrument
    expect(ok.contractMultiplier).toBe(10)
    expect(contractSize(ok)).toBe(0.1)
    expect(toInstrument(raw({ ...swap, ctMult: '0.5' }))).toBeNull()
    expect(toInstrument(raw({ ...swap, ctMult: '0' }))).toBeNull()
    expect(toInstrument(raw({ ...swap }))!.instrument.contractMultiplier).toBe(1)
  })

  it('反向合约一张折多少币随价格变：不填合约大小', () => {
    const { instrument } = toInstrument(
      raw({
        instType: 'SWAP',
        instId: 'BTC-USD-SWAP',
        uly: 'BTC-USD',
        settleCcy: 'BTC',
        ctVal: '100',
        ctValCcy: 'USD',
      }),
    )!
    expect(instrument.contractMultiplier).toBeUndefined()
    expect(instrument.unitOfMeasureQty).toBeUndefined()
  })

  it('现货没有合约乘数', () => {
    expect(toInstrument(raw({}))?.instrument.contractMultiplier).toBeUndefined()
    expect(toInstrument(raw({}))?.instrument.unitOfMeasureQty).toBeUndefined()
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
    ref: 'X.OKX',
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

  // 真接口录的两根（2026-11-06 读 GET https://www.okx.com/api/v5/market/history-candles?bar=1H，同一根 UTC 2026-11-05 14:00，已收盘）。
  const SPOT_CANDLE = [
    '1793973600000',
    '75903.7',
    '76153.8',
    '75310',
    '75555.5',
    '898.20845791',
    '67954245.040684345',
    '67954245.040684345',
    '1',
  ]
  const PERP_CANDLE = [
    '1793973600000',
    '75861.9',
    '76115.5',
    '75257',
    '75500.5',
    '1144891.87',
    '11448.9187',
    '865775352.46875',
    '1',
  ]
  const perp = toInstrument(
    raw({
      instType: 'SWAP',
      instId: 'BTC-USDT-SWAP',
      uly: 'BTC-USDT',
      settleCcy: 'USDT',
      ctVal: '0.01',
      ctValCcy: 'BTC',
    }),
  )!.meta

  it('K 线：现货成交量是第 6 项 vol（基础币数量），不是第 7 项的计价币金额', () => {
    const bar = toBar(SPOT_CANDLE, spot)!
    expect(bar).toEqual({
      time: 1793973600000,
      open: 75903.7,
      high: 76153.8,
      low: 75310,
      close: 75555.5,
      volume: 898.20845791,
      confirmed: true,
    })
    expect(toBar([...SPOT_CANDLE.slice(0, 8), '0'], spot)?.confirmed).toBe(false)
    // 口径自洽：数量 × 均价 ≈ 计价币金额（均价取最高最低的中点，精度到百万）。
    expect(bar.volume * ((bar.high + bar.low) / 2)).toBeCloseTo(67954245, -6)
  })

  it('K 线：永续成交量是第 7 项 volCcy（基础币数量），不是第 6 项的张数', () => {
    const bar = toBar(PERP_CANDLE, perp)!
    expect(bar.volume).toBe(11448.9187)
    expect(bar.volume).toBeCloseTo(1144891.87 * 0.01, 6)
  })

  it('K 线：缺了成交量列或有一项不是数就丢', () => {
    expect(toBar(['1000', '1', '3', '0.5', '2'], spot)).toBeNull()
    expect(toBar(['1000', '1', '3', '0.5', '2', '10'], perp)).toBeNull()
    expect(toBar(['1000', 'x', '3', '0.5', '2', '10', '4'], spot)).toBeNull()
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
