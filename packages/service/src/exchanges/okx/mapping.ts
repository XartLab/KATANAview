// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Trade } from '@katanaview/market/wire/datafeed'
import { formatSymbolRef } from '@katanaview/market/catalog'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import type { OkxCandle, OkxInstrument, OkxOpenInterest, OkxTicker, OkxTrade } from './types.ts'

// OKX 原始数据换成我们的形状（Instrument、Quote24h、Bar、Trade）。纯函数，不碰网络。
// 单位的规矩（OKX 文档的说法来自记忆，待核对）：现货的数量是基础币；永续的数量是「张」，一张 ctVal 个 ctValCcy。
// 正向合约（USDT / USDC 本位，ctValCcy 是基础币）：数量 = 张数 × ctVal 个基础币。
// 反向合约（币本位，settleCcy 是基础币，ctValCcy 是美元）：一张是 ctVal 美元，数量 = 张数 × ctVal ÷ 价格 个基础币。
// 其他（交割、期权、ctValCcy 对不上的）本票不接，目录里不出现。

export const OKX_SOURCE_ID = 'okx'
export const OKX_VENUE = 'OKX'

/** 我们自己的品种身份之外，换算数量和下请求要的东西。 */
export type OkxMeta = {
  instId: string
  ref: string
  product: 'spot' | 'perp'
  base: string
  quote: string
  /** 一张合约的面值（现货是 1）。 */
  ctVal: number
  /** 反向合约：数量按 张数 × 面值 ÷ 价格 换算。 */
  inverse: boolean
  /** 下单数量的步长（OKX 的 lotSz，单位同下单数量：现货基础币、永续张数）；下单时张数要是它的整数倍（#407）。 */
  lotSz?: number
  /** 最小下单量（minSz，单位同 lotSz）。 */
  minSz?: number
  /** 最小价位（tickSz）有几位小数。 */
  priceDecimals?: number
  tickSize?: number
}

/**
 * 张数和面值都是有限位小数，乘出来的二进制尾差（3 × 0.1 = 0.30000000000000004）要去掉：
 * 台账按交易所的步长核对数量，带尾差的合法成交会被整笔拒掉。15 位有效数字是双精度保得住的十进制位数。
 */
export const exactAmount = (value: number) => Number(value.toPrecision(15))

/** 数量换成基础币：sz 是 OKX 给的数量（现货基础币、永续张数），price 是那一笔 / 那一档的价格。 */
export function baseAmount(meta: OkxMeta, sz: number, price: number): number {
  if (meta.product === 'spot') return sz
  return meta.inverse ? (price > 0 ? (sz * meta.ctVal) / price : 0) : exactAmount(sz * meta.ctVal)
}

const clean = (value: number) => Number(value.toPrecision(12))

function decimals(step: string): number {
  const text = step.includes('e') ? Number(step).toFixed(20) : step
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.slice(dot + 1).replace(/0+$/, '').length
}

const finite = (text: string | undefined): number | null => {
  if (text === undefined || text === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

export function toInstrument(raw: OkxInstrument): { instrument: Instrument; meta: OkxMeta } | null {
  if (raw.state !== 'live') return null
  const swap = raw.instType === 'SWAP'
  if (!swap && raw.instType !== 'SPOT') return null
  const [base, quote] = swap ? raw.uly.split('-') : [raw.baseCcy, raw.quoteCcy]
  if (!base || !quote) return null
  const tickSize = finite(raw.tickSz)
  const lot = finite(raw.lotSz)
  const min = finite(raw.minSz)
  if (tickSize === null || tickSize <= 0) return null
  let ctVal = 1
  let inverse = false
  let ctMult = 1
  if (swap) {
    const value = finite(raw.ctVal)
    if (value === null || value <= 0) return null
    ctVal = value
    // ctMult 是整数（线协议的 contract_multiplier 是 i32）；接口没给按 1，给了但不是正整数的不接，不猜
    const mult = raw.ctMult === undefined || raw.ctMult === '' ? 1 : finite(raw.ctMult)
    if (mult === null || !Number.isInteger(mult) || mult <= 0) return null
    ctMult = mult
    inverse = raw.settleCcy === base
    if (!inverse && raw.ctValCcy !== base) return null
  }
  const product = swap ? 'perp' : 'spot'
  const symbol = `${base}${quote}`
  const code = swap ? `${symbol}.P` : symbol
  const ref = formatSymbolRef(symbol, OKX_VENUE, product)
  // 数量步长、最小量换成基础币；反向合约一张的基础币数随价格变，不填（不知道就是不知道）。
  const toBase = (contracts: number | null) => (contracts === null || inverse ? undefined : clean(contracts * ctVal))
  const qtyStep = toBase(lot)
  const minQty = toBase(min)
  const instrument: Instrument = {
    ref,
    code,
    symbol,
    venue: OKX_VENUE,
    category: 'crypto',
    product,
    base,
    quote,
    precision: decimals(raw.tickSz),
    tickSize,
    ...(qtyStep === undefined ? {} : { qtyStep }),
    ...(minQty === undefined ? {} : { minQty }),
    // 一张正向永续折 ctVal 个基础币：ctVal 是小数，进 unit_of_measure_qty（DBN 的 1e-9 定点），contract_multiplier 是 i32 整数，取接口的 ctMult（现在都是 1）
    // （决策记录 0044 的 2026-11-15 修订）；下单面板的「张」按 contractSize 换算。反向合约一张是 ctVal 美元、折多少币随价格变，不填。
    ...(swap && !inverse ? { contractMultiplier: ctMult, unitOfMeasureQty: ctVal, unitOfMeasure: base } : {}),
  }
  return {
    instrument,
    meta: {
      instId: raw.instId,
      ref,
      product,
      base,
      quote,
      ctVal,
      inverse,
      ...(lot === null ? {} : { lotSz: lot }),
      ...(min === null ? {} : { minSz: min }),
      priceDecimals: decimals(raw.tickSz),
      tickSize,
    },
  }
}

/** 24 小时行情。成交额（计价币）：现货直接用 volCcy24h；反向合约是 张数 × 面值（美元）；正向合约只有基础币成交量，按最新价估（待核对）。 */
export function toQuote(ticker: OkxTicker, meta: OkxMeta, openInterest?: OkxOpenInterest): Quote24h | null {
  const last = finite(ticker.last)
  if (last === null) return null
  const open = finite(ticker.open24h)
  const volCcy = finite(ticker.volCcy24h) ?? 0
  const volume = finite(ticker.vol24h) ?? 0
  const quoteVolume = meta.product === 'spot' ? volCcy : meta.inverse ? volume * meta.ctVal : volCcy * last
  // 持仓量取美元计的 oiUsd 当计价币（USDT、USDC、USD 本位都近似一比一，待核对）。
  const interest = openInterest ? finite(openInterest.oiUsd) : null
  return {
    last,
    changePercent: open !== null && open > 0 ? ((last - open) / open) * 100 : 0,
    quoteVolume,
    ...(interest === null ? {} : { openInterest: interest }),
  }
}

/**
 * K 线一行 [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm] → Bar，成交量一律是基础币数量。
 * 口径（2026-11-06 用真接口核对，GET /api/v5/market/history-candles 同一根 1H：BTC-USDT 与 BTC-USDT-SWAP，
 * 夹具在 mapping.test.ts；官方文档页这次没读到，文档的说法待核对）：
 * - 现货：vol 是基础币数量，volCcy 与 volCcyQuote 都是计价币金额（vol × 均价 ≈ volCcy）。取第 6 项 vol。
 * - 永续：vol 是张数，volCcy 是基础币数量（vol × ctVal = volCcy，ctVal 0.01 时精确相等），volCcyQuote 是计价币金额。取第 7 项 volCcy。
 * 成交额 volCcyQuote 本票不取（Bar 没有这个字段）。WebSocket 的 candle 频道行格式相同，同走这里。
 */
export function toBar(row: OkxCandle, meta: OkxMeta): Bar | null {
  const time = finite(row[0])
  const open = finite(row[1])
  const high = finite(row[2])
  const low = finite(row[3])
  const close = finite(row[4])
  const volume = finite(meta.product === 'spot' ? row[5] : row[6])
  if (time === null || open === null || high === null || low === null || close === null || volume === null) return null
  return { time, open, high, low, close, volume, ...(row[8] == null ? {} : { confirmed: row[8] === '1' }) }
}

export function toTrade(raw: OkxTrade, meta: OkxMeta): Trade | null {
  const time = finite(raw.ts)
  const price = finite(raw.px)
  const size = finite(raw.sz)
  if (time === null || price === null || size === null || !raw.tradeId) return null
  return {
    id: raw.tradeId,
    time,
    price,
    amount: baseAmount(meta, size, price),
    side: raw.side === 'buy' || raw.side === 'sell' ? raw.side : 'unknown',
  }
}

// ---- 周期 ----

/**
 * 我们的周期 id → OKX 的 bar 参数。≥ 6 小时的一律用 UTC 版本（utc 后缀）：不带 utc 的日线从北京时间 0 点（UTC 16 点）起算，
 * 跟我们的桶（每个 UTC 日 0 点起算，resample.ts）对不上；1、2、4 小时的边界在两种时区下一样，不用 utc。
 * 周从周一 UTC 0 点、月按 UTC 日历：跟我们的桶规则一致是记忆里的说法，待核对。
 * 没列在这里的周期（秒、D2、D3、MN3……）不原生提供，由 withResample 从更小的原生周期合成；1 秒线 OKX 有但只留近期，本票不接。
 */
export const NATIVE_BARS: Readonly<Record<string, string>> = {
  M1: '1m',
  M3: '3m',
  M5: '5m',
  M15: '15m',
  M30: '30m',
  H1: '1H',
  H2: '2H',
  H4: '4H',
  H6: '6Hutc',
  H12: '12Hutc',
  D: '1Dutc',
  W: '1Wutc',
  MN: '1Mutc',
}

export const NATIVE_FRAMES: readonly string[] = Object.keys(NATIVE_BARS)

export const candleChannel = (bar: string) => `candle${bar}`
