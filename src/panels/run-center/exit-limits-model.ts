// SPDX-License-Identifier: AGPL-3.0-only
// 实例的出场设置（k-atana#3881：连亏暂停、持仓超时、分批止盈）的填写与读法。规则和大小判断全在引擎，
// 这里只换写法：界面填百分数，引擎收 "盈利比例:卖出比例,…" 的小数（挪小数点，不经浮点）。

import { t } from '@lingui/core/macro'
import { engineAmountSchema } from '@katanaview/market/wire/engine-amount'
import { ENGINE_EXIT_FIELDS, type EngineExitField, type EngineOwnLimits } from '@katanaview/market/wire/engine'

export type StepRow = { gain: string; fraction: string }
export type ExitDraft = {
  maxConsecutiveLosses: string
  lossPauseMinutes: string
  maxHoldMinutes: string
  takeProfitSteps: StepRow[]
}
export type ExitValues = Partial<Record<EngineExitField, string | null>>
export type ExitErrors = Partial<Record<EngineExitField, string>>
type OwnExits = Partial<Record<EngineExitField, string | null>>

/** 小数点右移 by 位（负数左移）。 */
function shift(text: string, by: number): string {
  const [whole = '0', fraction = ''] = text.split('.')
  let point = whole.length + by
  let digits = `${whole}${fraction}`
  if (point < 1) {
    digits = `${'0'.repeat(1 - point)}${digits}`
    point = 1
  }
  digits = digits.padEnd(point, '0')
  const head = digits.slice(0, point).replace(/^0+(?=\d)/, '')
  const tail = digits.slice(point).replace(/0+$/, '')
  return tail ? `${head}.${tail}` : head
}

const isNumber = (text: string) => engineAmountSchema.safeParse(text).success

/** 引擎的分批止盈文字换成百分数的行；读不懂是 null（界面原样显示那串文字）。 */
export function stepRows(text: string): StepRow[] | null {
  const rows: StepRow[] = []
  for (const item of text.split(',')) {
    const [gain, fraction, rest] = item.split(':').map((part) => part.trim())
    if (rest !== undefined || !gain || !fraction || !isNumber(gain) || !isNumber(fraction)) return null
    rows.push({ gain: shift(gain, 2), fraction: shift(fraction, 2) })
  }
  return rows
}

const filled = (rows: readonly StepRow[]) => rows.filter((row) => row.gain.trim() !== '' || row.fraction.trim() !== '')

const stepText = (rows: readonly StepRow[]) =>
  filled(rows)
    .map((row) => `${shift(row.gain.trim(), -2)}:${shift(row.fraction.trim(), -2)}`)
    .join(',')

export const exitDraftOf = (own: OwnExits | undefined): ExitDraft => ({
  maxConsecutiveLosses: own?.maxConsecutiveLosses ?? '',
  lossPauseMinutes: own?.lossPauseMinutes ?? '',
  maxHoldMinutes: own?.maxHoldMinutes ?? '',
  takeProfitSteps: stepRows(own?.takeProfitSteps ?? '') ?? [],
})

export function exitFieldName(field: EngineExitField): string {
  switch (field) {
    case 'maxConsecutiveLosses':
      return t`连亏几笔后暂停`
    case 'lossPauseMinutes':
      return t`连亏暂停分钟数`
    case 'maxHoldMinutes':
      return t`最长持仓分钟数`
    case 'takeProfitSteps':
      return t`分批止盈`
  }
}

/** 一项的现值写成人话。 */
export function exitValueText(field: EngineExitField, value: string): string {
  if (field !== 'takeProfitSteps') return value
  const rows = stepRows(value)
  return rows ? rows.map(({ gain, fraction }) => t`盈利 ${gain}% 卖 ${fraction}%`).join(t`，`) : value
}

/** 实例卡上的几行：只写设了的。 */
export function exitSummary(limits: OwnExits | null | undefined): string[] {
  const { maxConsecutiveLosses: losses, lossPauseMinutes: pause, maxHoldMinutes: hold, takeProfitSteps } = limits ?? {}
  const steps = takeProfitSteps == null ? null : exitValueText('takeProfitSteps', takeProfitSteps)
  return [
    ...(losses != null && pause != null ? [t`连亏 ${losses} 笔暂停开仓 ${pause} 分钟`] : []),
    ...(hold != null ? [t`持仓超过 ${hold} 分钟就平`] : []),
    ...(steps === null ? [] : [t`分批止盈：${steps}`]),
  ]
}

const COUNT = /^[1-9]\d{0,8}$/

/** 草稿换成发给引擎的写法，空着是 null。只查写得成不成数；大小、顺序、策略支不支持由引擎判。 */
export function parseExitDraft(draft: ExitDraft): {
  values: Record<EngineExitField, string | null>
  errors: ExitErrors
} {
  const errors: ExitErrors = {}
  const count = (field: 'maxConsecutiveLosses' | 'lossPauseMinutes' | 'maxHoldMinutes') => {
    const text = draft[field].trim()
    if (text !== '' && !COUNT.test(text)) errors[field] = t`要填正整数`
    return text === '' ? null : text
  }
  const values = {
    maxConsecutiveLosses: count('maxConsecutiveLosses'),
    lossPauseMinutes: count('lossPauseMinutes'),
    maxHoldMinutes: count('maxHoldMinutes'),
    takeProfitSteps: null as string | null,
  }
  const rows = filled(draft.takeProfitSteps)
  if (rows.some((row) => !isNumber(row.gain.trim()) || !isNumber(row.fraction.trim())))
    errors.takeProfitSteps = t`每一行两个数都要填大于 0 的数`
  else if (rows.length > 0) values.takeProfitSteps = stepText(rows)
  if ((values.maxConsecutiveLosses === null) !== (values.lossPauseMinutes === null)) {
    const empty = values.lossPauseMinutes === null ? 'lossPauseMinutes' : 'maxConsecutiveLosses'
    errors[empty] ??= t`连亏笔数和暂停分钟要一起填，或一起留空`
  }
  return { values, errors }
}

/** 跟打开表单时不一样的项（只发改了的；null 是撤掉）。引擎不认识的项（现值里没这个键）不发。 */
export function changedExits(draft: ExitDraft, own: EngineOwnLimits | undefined): ExitValues {
  const next = parseExitDraft(draft).values
  const before = parseExitDraft(exitDraftOf(own)).values
  return Object.fromEntries(
    ENGINE_EXIT_FIELDS.flatMap((field) =>
      own?.[field] === undefined || next[field] === before[field] ? [] : [[field, next[field]]],
    ),
  )
}
