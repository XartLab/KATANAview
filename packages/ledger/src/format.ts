// SPDX-License-Identifier: AGPL-3.0-only
import { D, dec, type Dec } from './num.ts'
import type { InstrumentSpec } from './types.ts'

// 价格、均价、数量、金额的写法（#336）：全应用只有这一套，各面板不各写一份（仓位簿、委托、成交、账户表、回放交易、平仓确认框都从这里取）。
// 写法照 TradingView 的持仓表与确认框（2026-10-17 实测，`81,703.0`）：价格带千分位。
//   - 价格：位数按品种精度（品种目录的 precision，没有就取最小价位的小数位）；
//   - 均价：加权出来的，最多比品种精度多两位，去掉多余的 0；
//   - 数量：位数按数量步长（步长 0.001 写 3 位，整手的数看上去就整）；
//   - 金额：位数按计价币种（法币取 ISO 4217，稳定币 2 位）；
//   - 手续费：不截位（小额手续费按币种位数会写成 0.00）。
// 精度不知道时（places 是 null）最多 8 位、去掉多余的 0，也带千分位。四舍五入只发生在显示上：算的时候用的是完整精度。

const trimmed = (value: string, places: number) => new D(value).decimalPlaces(places, D.ROUND_HALF_EVEN)

/** 最多 8 位小数、去掉末尾的 0、加千分位：精度不知道的数，和手续费这类不按币种位数截的金额。 */
export const formatAmount = (value: string): string => trimmed(value, 8).toFormat()

/** 价格按品种的精度写，加千分位；不知道精度时同 formatAmount。 */
export function formatPrice(value: string, places: number | null): string {
  return places === null ? formatAmount(value) : new D(value).toFormat(places, D.ROUND_HALF_EVEN)
}

/** 均价是加权出来的，比价格多留两位（去掉多余的 0，至少留到价格的精度）。 */
export function formatAvgPrice(value: string, places: number | null): string {
  if (places === null) return formatAmount(value)
  const exact = new D(value).decimalPlaces(places + 2, D.ROUND_HALF_EVEN)
  return exact.toFormat(Math.max(places, exact.decimalPlaces() ?? 0))
}

/** 数量按数量步长的位数写，加千分位；不知道步长时同 formatAmount。 */
export const formatQty = (value: string, places: number | null): string =>
  places === null ? formatAmount(value) : new D(value).toFormat(places, D.ROUND_HALF_EVEN)

/** 带正负号的数量（在途、再平衡的买卖量）：+0.020 / −4,571.1；用真正的减号。 */
export const signedQty = (value: string, places: number | null): string =>
  (value.startsWith('-') ? '−' : '+') + formatQty(value.replace('-', ''), places)

/** ISO 4217 的币种（Intl 认得的）；不支持 supportedValuesOf 的环境里是空集，那时只剩下面的稳定币。 */
const ISO_CURRENCIES: ReadonlySet<string> = new Set(
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [],
)
/** ISO 不认、按美元那样写 2 位的：稳定币与离岸人民币。 */
const TWO_PLACE_COINS: ReadonlySet<string> = new Set(['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'DAI', 'CNH'])

/** 金额的小数位：法币取 ISO 4217 的最小单位（Intl 的币种小数位：USD 2、JPY 0、BHD 3），稳定币 2 位；别的币（BTC 等）不定，是 null，按 formatAmount 写（最多 8 位）。 */
export function moneyPlaces(currency: string): number | null {
  const code = currency.toUpperCase()
  if (ISO_CURRENCIES.has(code))
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2
    )
  return TWO_PLACE_COINS.has(code) ? 2 : null
}

/** 金额按计价币种的精度写，加千分位。 */
export function formatMoneyAmount(value: string, currency: string): string {
  const places = moneyPlaces(currency)
  return places === null ? formatAmount(value) : new D(value).toFormat(places, D.ROUND_HALF_EVEN)
}

/** 带正负号的金额（盈亏）：+12.50 / −3.00；零（含按币种位数写出来是零的）不带号。 */
export function formatSignedMoney(value: string | Dec, currency: string): string {
  const number = typeof value === 'string' ? dec(value) : value
  const body = formatMoneyAmount(number.abs().toFixed(), currency)
  if (!/[1-9]/.test(body)) return body
  return (number.isNegative() ? '−' : '+') + body
}

/** 带正负号的百分数（价差百分比）：+2.50% / −1.00% / 0.00%，固定两位小数；零不带号，负号用真正的减号。 */
export function formatSignedPercent(value: Dec): string {
  const text = (value.isZero() ? dec('0') : value).toFormat(2, D.ROUND_HALF_EVEN)
  return `${text.startsWith('-') ? `−${text.slice(1)}` : value.gt(0) ? `+${text}` : text}%`
}

/** 最小价位的小数位（"0.01" → 2）；"0" 或没有规格是不知道（null）。 */
export const tickPlaces = (spec: InstrumentSpec | undefined): number | null => {
  if (!spec) return null
  const tick = dec(spec.tickSize)
  return tick.gt(0) ? Math.max(0, tick.decimalPlaces() ?? 0) : null
}

/** 数量步长的小数位（"0.001" → 3，"100" → 0）；"0" 或没有规格是不知道（null）。
 * 加密品种也不补零：步长常有五六位，「0.1 BTC」写成「0.10000 BTC」只会更难读。 */
export const qtyPlaces = (spec: InstrumentSpec | undefined): number | null => {
  if (!spec || spec.kind === 'spot' || spec.kind === 'linear' || spec.kind === 'inverse') return null
  const step = dec(spec.qtyStep)
  return step.gt(0) ? Math.max(0, step.decimalPlaces() ?? 0) : null
}

/** 一个品种的价格、数量各写几位小数；不知道是 null。 */
export type Places = { price: number | null; qty: number | null }
export type PlacesOf = (instrument: string) => Places

/** 价格精度：品种目录的 precision 优先，没有取台账里最小价位的小数位；数量精度取台账里的数量步长。 */
export const placesFor = (spec: InstrumentSpec | undefined, catalogPrecision: number | null = null): Places => ({
  price: catalogPrecision ?? tickPlaces(spec),
  qty: qtyPlaces(spec),
})

/**
 * 手续费金额：2 位小数加千分位；小于 0.01 的给 4 位有效数字（0.0024150 写 0.002415，不写成 0.00）；零写 0。
 * 完整值放悬停提示，表里不拖一长串小数。
 */
export function formatFeeAmount(value: string): string {
  const number = dec(value)
  if (number.isZero()) return '0'
  if (number.abs().lt('0.01')) return number.precision(4).toFixed()
  return number.toFormat(2, D.ROUND_HALF_EVEN)
}

/**
 * 毛盈亏 − 手续费 = 净盈亏，在显示的位数上也要对得上：各自按显示规则取整（先算准再取整），
 * 取整后的毛 − 费若与取整后的净差一档，返回显示出来的三个数和差，调用方写提示，数字以净盈亏为准。对得上是 null。
 */
export function reconcileNet(
  gross: string,
  fee: string,
  net: string,
  currency: string,
): { gross: string; fee: string; net: string; diff: string } | null {
  const places = moneyPlaces(currency) ?? 2
  const step = dec('1').div(dec('10').pow(places))
  const shownGross = dec(dec(gross).toFixed(places, D.ROUND_HALF_EVEN))
  const shownNet = dec(dec(net).toFixed(places, D.ROUND_HALF_EVEN))
  const feeNumber = dec(fee)
  const shownFee =
    feeNumber.isZero() || feeNumber.abs().lt('0.01')
      ? feeNumber.precision(4)
      : dec(feeNumber.toFixed(places, D.ROUND_HALF_EVEN))
  const gap = shownGross.minus(shownFee).minus(shownNet).abs()
  if (gap.lt(step.div(2))) return null
  return {
    gross: shownGross.toFixed(places),
    fee: formatFeeAmount(fee),
    net: shownNet.toFixed(places),
    diff: gap.toFixed(places),
  }
}
