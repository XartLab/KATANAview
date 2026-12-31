// SPDX-License-Identifier: AGPL-3.0-only
// 实例的出场设置（k-atana#3881：连亏暂停、持仓超时、分批止盈）的填写与读法。规则和大小判断全在引擎，
// 这里只换写法：界面填百分数，引擎收 "盈利比例:卖出比例,…" 的小数（挪小数点，不经浮点）。

import { t } from '@lingui/core/macro'
import { parseDec } from '@katanaview/ledger'
import { engineTerms, symbolRef, type EngineDirectory } from '../kit/engine-symbol'
import { engineAmountSchema } from '@katanaview/market/wire/engine-amount'
import { ENGINE_EXIT_FIELDS, type EngineExitField, type EngineOwnLimits } from '@katanaview/market/wire/engine'

export type StepRow = { gain: string; fraction: string }
export type ExitDraft = {
  maxConsecutiveLosses: string
  lossPauseMinutes: string
  maxHoldMinutes: string
  takeProfitSteps: StepRow[]
  volumeTop: VolumeDraft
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

/** 按成交额挑品种：默认关。picked 是人挑的候选；实例自己的品种发出时并进去。 */
export type VolumeDraft = { on: boolean; count: string; picked: string[] }

/** 引擎的写法 "N:品种,品种,…"（k-atana risk.parse_volume_top）。 */
export function volumeTopOf(text: string): { count: string; candidates: string[] } {
  const [count = '', tail = ''] = text.split(/:(.*)/s)
  const candidates = tail
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return { count: count.trim(), candidates }
}

const volumeDraftOf = (text: string | null | undefined): VolumeDraft => {
  if (!text) return { on: false, count: '', picked: [] }
  const { count, candidates } = volumeTopOf(text)
  return { on: true, count, picked: candidates }
}

/** market.volumes 只报滚动计价成交额。场所、产品、报价币或模拟环境不同，不能混排。 */
function volumeGroup(id: string, directory?: EngineDirectory) {
  if (/[,:\s]/.test(id)) return null
  const ref = symbolRef(id)
  const terms = engineTerms(id, directory)
  const dot = ref.lastIndexOf('.')
  if (!terms || dot <= 0 || dot === ref.length - 1) return null
  const entry = directory?.get(ref) ?? directory?.get(id)
  if (entry?.delaySeconds) return null
  return JSON.stringify([ref.slice(dot + 1), terms.kind, terms.quote, !!entry?.paperRoute])
}

export function volumeAllowed(own: readonly string[], tradable: readonly string[] = [], directory?: EngineDirectory) {
  if (!own.length) return tradable.some((id) => volumeGroup(id, directory) !== null)
  const key = volumeGroup(own[0], directory)
  return key !== null && own.every((id) => volumeGroup(id, directory) === key)
}

export function volumeCandidates(own: readonly string[], picked: readonly string[]) {
  const unique = new Map<string, string>()
  for (const id of [...own, ...picked]) if (!unique.has(symbolRef(id))) unique.set(symbolRef(id), id)
  return [...unique.values()]
}

export function volumeRows(
  rows: readonly { instrumentId: string; quoteVolume24h: string }[],
  candidates: readonly string[],
  directory?: EngineDirectory,
) {
  if (candidates.length && !volumeAllowed(candidates, [], directory)) return []
  const group = candidates.length ? volumeGroup(candidates[0], directory) : null
  const ids = new Map<string, number>()
  for (const row of rows) {
    const ref = symbolRef(row.instrumentId)
    ids.set(ref, (ids.get(ref) ?? 0) + 1)
  }
  return rows.flatMap((row) => {
    const id = row.instrumentId
    const key = volumeGroup(id, directory)
    const amount = parseDec(row.quoteVolume24h)
    if (
      !key ||
      (group && key !== group) ||
      ids.get(symbolRef(id)) !== 1 ||
      !amount?.gte(0) ||
      !Number.isFinite(amount.toNumber())
    )
      return []
    return [{ id, ref: symbolRef(id), quote: engineTerms(id, directory)!.quote, amount: amount.toNumber() }]
  })
}

export const exitDraftOf = (own: OwnExits | undefined): ExitDraft => ({
  maxConsecutiveLosses: own?.maxConsecutiveLosses ?? '',
  lossPauseMinutes: own?.lossPauseMinutes ?? '',
  maxHoldMinutes: own?.maxHoldMinutes ?? '',
  takeProfitSteps: stepRows(own?.takeProfitSteps ?? '') ?? [],
  volumeTop: volumeDraftOf(own?.volumeTop),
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
    case 'volumeTop':
      return t`按成交额挑品种`
  }
}

/** 一项的现值写成人话。 */
export function exitValueText(field: EngineExitField, value: string): string {
  if (field === 'volumeTop') {
    const { count, candidates } = volumeTopOf(value)
    const list = candidates.join(t`、`)
    return t`成交额前 ${count} 名（候选 ${list}）`
  }
  if (field !== 'takeProfitSteps') return value
  const rows = stepRows(value)
  return rows ? rows.map(({ gain, fraction }) => t`盈利 ${gain}% 卖 ${fraction}%`).join(t`，`) : value
}

/** 实例卡上的几行：只写设了的。 */
export function exitSummary(limits: OwnExits | null | undefined): string[] {
  const { maxConsecutiveLosses: losses, lossPauseMinutes: pause, maxHoldMinutes: hold, takeProfitSteps } = limits ?? {}
  const volume = limits?.volumeTop == null ? null : volumeTopOf(limits.volumeTop)
  const top = volume?.count ?? ''
  const total = volume?.candidates.length ?? 0
  const steps = takeProfitSteps == null ? null : exitValueText('takeProfitSteps', takeProfitSteps)
  return [
    ...(losses != null && pause != null ? [t`连亏 ${losses} 笔暂停开仓 ${pause} 分钟`] : []),
    ...(hold != null ? [t`持仓超过 ${hold} 分钟就平`] : []),
    ...(steps === null ? [] : [t`分批止盈：${steps}`]),
    ...(volume === null ? [] : [t`只在成交额前 ${top} 名开新仓（候选 ${total} 个）`]),
  ]
}

const COUNT = /^[1-9]\d{0,8}$/

/** 草稿换成发给引擎的写法，空着是 null。只查写得成不成数；大小、顺序、策略支不支持由引擎判。 */
export function parseExitDraft(
  draft: ExitDraft,
  own: readonly string[] = [],
  directory?: EngineDirectory,
): {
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
    volumeTop: null as string | null,
  }
  if (draft.volumeTop.on) {
    const candidates = volumeCandidates(own, draft.volumeTop.picked)
    const count = draft.volumeTop.count.trim()
    const total = candidates.length
    if (!COUNT.test(count) || Number(count) > total)
      errors.volumeTop = t`前几名要填 1 到候选个数（现在 ${total} 个）之间的整数`
    else if (!volumeAllowed(candidates, [], directory))
      errors.volumeTop = t`成交额候选需要同一场所、产品和报价币，且有可核对的品种信息`
    else values.volumeTop = `${count}:${candidates.join(',')}`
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
export function changedExits(
  draft: ExitDraft,
  own: EngineOwnLimits | undefined,
  instruments: readonly string[] = [],
  directory?: EngineDirectory,
): ExitValues {
  const next = parseExitDraft(draft, instruments, directory).values
  const before = parseExitDraft(exitDraftOf(own), instruments, directory).values
  return Object.fromEntries(
    ENGINE_EXIT_FIELDS.flatMap((field) =>
      own?.[field] === undefined || next[field] === before[field] ? [] : [[field, next[field]]],
    ),
  )
}
