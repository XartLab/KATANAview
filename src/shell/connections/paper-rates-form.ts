// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  OKX_REGULAR_FEES,
  type PaperFeeTable,
  checkPaperRates,
  dec,
  parseDec,
  PAPER_RATE_BOUNDS,
  type PaperMeta,
  type PaperRateField,
  type PaperRates,
} from '@katanaview/ledger'

// 模拟盘费率表单（#3044，TSP P02）：比例按「万分之」填（佣金万 2.5 填 2.5），每笔最低按元，滑点按基点（bp，跟万分之同一个单位）。
// 上下限与网关同一份（台账包 PAPER_RATE_BOUNDS，照 TSP update_settings）；这里只换单位、先在表单上点名哪一项越界，最终以网关为准。

// 加密账户的佣金分四档：现货、永续各自的挂单与吃单（#3255），填在 fees 里；A 股只有一个佣金率。

/** 四档佣金在表单上的键。 */
export const FEE_FIELDS = ['spotMaker', 'spotTaker', 'perpMaker', 'perpTaker'] as const
export type FeeField = (typeof FEE_FIELDS)[number]
export type FormField = PaperRateField | FeeField
export type RateForm = Record<PaperRateField, string> & Partial<Record<FeeField, string>>
const SLOT: Record<FeeField, readonly ['spot' | 'perp', 'maker' | 'taker']> = {
  spotMaker: ['spot', 'maker'],
  spotTaker: ['spot', 'taker'],
  perpMaker: ['perp', 'maker'],
  perpTaker: ['perp', 'taker'],
}
const isFee = (field: FormField): field is FeeField => field in SLOT

const RATE_FIELDS: readonly PaperRateField[] = [
  'commissionRate',
  'commissionMin',
  'stampRate',
  'transferRate',
  'slippageBps',
]

/** 一个市场的表单要填哪几项。 */
export const fieldsOf = (market: 'ashare' | 'crypto'): readonly FormField[] =>
  market === 'crypto' ? [...FEE_FIELDS, ...RATE_FIELDS.filter((field) => field !== 'commissionRate')] : RATE_FIELDS

/** 表单上按万分之填的几项（其余两项：每笔最低是元，滑点本来就是基点）。 */
const PER_10K = new Set<PaperRateField>(['commissionRate', 'stampRate', 'transferRate'])
const TEN_K = dec('10000')

/** 账户现在的值换成表单上的写法。 */
export function rateForm(
  meta: Pick<PaperMeta, Exclude<PaperRateField, 'slippageBps'>> & {
    slippageBps?: string
    market?: 'ashare' | 'crypto'
    fees?: PaperFeeTable
  },
): RateForm {
  const out = {} as RateForm
  for (const field of RATE_FIELDS) {
    const raw = field === 'slippageBps' ? (meta.slippageBps ?? '0') : meta[field]
    out[field] = PER_10K.has(field) ? canon(dec(raw).times(TEN_K)) : canon(dec(raw))
  }
  // 没分档的老账户四档都是那一个佣金率
  if (meta.market === 'crypto')
    for (const field of FEE_FIELDS) {
      const [kind, role] = SLOT[field]
      out[field] = canon(dec(meta.fees?.[kind][role] ?? meta.commissionRate).times(TEN_K))
    }
  return out
}

/** 表单上一项的上下限（表单的单位）；四档佣金同佣金率。 */
export function boundsOf(asked: FormField): { min: string; max: string } {
  const field = isFee(asked) ? 'commissionRate' : asked
  const { min, max } = PAPER_RATE_BOUNDS[field]
  return PER_10K.has(field) ? { min: canon(dec(min).times(TEN_K)), max: canon(dec(max).times(TEN_K)) } : { min, max }
}

export type RateFormResult =
  | { ok: true; rates: Partial<PaperRates> & { fees?: PaperFeeTable } }
  | { ok: false; field: FormField }

/**
 * 表单换回网关要的十进制字符串：空着的项不给（开户时用默认），给了 base 只交跟它不一样的项（改设置时只改动过的）。
 * 不是数、越界的点名第一项。
 */
export function ratesFrom(form: Partial<RateForm>, base?: RateForm): RateFormResult {
  const input: Partial<Record<PaperRateField, string>> = {}
  for (const field of RATE_FIELDS) {
    const text = form[field]?.trim() ?? ''
    if (text === '' || (base && text === base[field])) continue
    const value = parseDec(text)
    if (value === null) return { ok: false, field }
    input[field] = PER_10K.has(field) ? canon(value.div(TEN_K)) : canon(value)
  }
  const checked = checkPaperRates(input)
  if (!checked.ok) return { ok: false, field: checked.field }
  if (!FEE_FIELDS.some((field) => (form[field]?.trim() ?? '') !== (base?.[field] ?? '')))
    return { ok: true, rates: checked.rates }
  // 四档整张交：没填的用账户现在的，开户时用 OKX 普通档
  const fees: PaperFeeTable = { spot: { ...OKX_REGULAR_FEES.spot }, perp: { ...OKX_REGULAR_FEES.perp } }
  for (const field of FEE_FIELDS) {
    const [kind, role] = SLOT[field]
    const text = form[field]?.trim() || base?.[field]
    if (!text) continue
    const value = parseDec(text)
    const one = value && checkPaperRates({ commissionRate: canon(value.div(TEN_K)) })
    if (!one?.ok) return { ok: false, field }
    fees[kind][role] = one.rates.commissionRate!
  }
  return { ok: true, rates: { ...checked.rates, fees } }
}
