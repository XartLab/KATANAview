// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from '../../../i18n/text'
import { msg, plural, t } from '@lingui/core/macro'
import { canon, D, dec, normalize, parseDec, ZERO, type AccountSource } from '@katanaview/ledger'
import type { ActionResult } from '../types'

// 目标组合（#337，RebalanceDesk 卡）：Plans 层的对象（product.md §3：目标持仓不是当前持仓），跟账户走，所有工作区共用一份，
// 存在个人偏好里（决策记录 0022，做法同 0010 的自选列表）。不放面板设置：工作区是模板（0001），面板设置会随模板复制；
// 不放台账：台账只记已经发生的事（0014）。规格读自 KATANAview 设计系统 components/RebalanceDesk/README.md（2026-10-16）。
// 任何修改都是一个 TargetAction，经控制器的 targetAction；账户的币种与来源由调用方（控制器读台账）通过 facts 告诉这里，这里不读台账。
// 目标来源现在只有「手动」；优化 run 当来源等 Lab 有了再接（source 留成可扩展的带类型对象）。

export const MAX_TARGETS = 20
export const MAX_TARGET_ITEMS = 200
const MAX_NAME = 40
/** 权重（百分数）最多写几位小数。 */
const WEIGHT_PLACES = 2
const HUNDRED = dec('100')
/** 拖动改权重时吸附的步长（百分点）。 */
export const WEIGHT_SNAP = dec('0.5')

export type TargetMode = 'weights' | 'qty'
export const TARGET_MODES: readonly (readonly [TargetMode, Text])[] = [
  ['weights', msg`目标权重`],
  ['qty', msg`目标数量`],
]

/** value：权重模式是百分数（"18.5"），数量模式是数量；都是规范化的十进制字符串。locked：拖动改权重时其他行按比例缩放，锁住的行不动。 */
export type TargetItem = { instrument: string; value: string; locked: boolean }

export type TargetPortfolio = {
  id: string
  name: string
  source: { kind: 'manual' }
  mode: TargetMode
  /** 权重不跨币种求和（决策记录 0005），一个目标组合一个币种。 */
  currency: string
  /** 范围：这些账户合起来是「当前组合」。 */
  accountIds: string[]
  items: TargetItem[]
  updatedAt: number
}

/** 实盘类（手工、导入、实盘）、模拟（交易所模拟盘与本机模拟盘）、回放不混在一个目标里（AGENTS 产品底线：fixture、模拟、回放、实盘账户不得混为一个模式）。 */
export type AccountClass = 'real' | 'sim' | 'replay'
export const accountClassOf = (source: AccountSource): AccountClass =>
  source === 'sim' || source === 'paper' ? 'sim' : source === 'replay' ? 'replay' : 'real'

export type AccountFacts = { currency: string; source: AccountSource }

export type TargetAction =
  | { type: 'create'; name: string; accountIds: string[]; mode?: TargetMode }
  | { type: 'rename'; id: string; name: string }
  | { type: 'delete'; id: string }
  | { type: 'setAccounts'; id: string; accountIds: string[] }
  | { type: 'setMode'; id: string; mode: TargetMode }
  | { type: 'setItem'; id: string; instrument: string; value: string }
  | { type: 'removeItem'; id: string; instrument: string }
  | { type: 'lockItem'; id: string; instrument: string; locked: boolean }
  /** 拖空心条改一项的权重：吸附到 0.5%，其他没锁的项按比例缩放，锁住的不动（合计尽量不变）；只有权重模式。 */
  | { type: 'reweight'; id: string; instrument: string; value: string }

const ok = (message?: string, id?: string): ActionResult => ({
  ok: true,
  ...(message ? { message } : {}),
  ...(id ? { id } : {}),
})
const fail = (message: string): ActionResult => ({ ok: false, message })

/** 读存档：形状不对的丢掉，超出上限的部分丢掉（存档版本变了直接换，不迁移）。 */
export function decodeTargets(value: unknown): TargetPortfolio[] {
  if (!Array.isArray(value)) return []
  const out: TargetPortfolio[] = []
  for (const raw of value as unknown[]) {
    if (out.length >= MAX_TARGETS) break
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<TargetPortfolio>
    if (
      typeof item.id !== 'string' ||
      item.id === '' ||
      out.some((target) => target.id === item.id) ||
      typeof item.name !== 'string' ||
      item.name === '' ||
      (item.mode !== 'weights' && item.mode !== 'qty') ||
      typeof item.currency !== 'string' ||
      !Array.isArray(item.accountIds) ||
      item.accountIds.length === 0 ||
      !item.accountIds.every((id) => typeof id === 'string') ||
      !Array.isArray(item.items)
    )
      continue
    const items: TargetItem[] = []
    for (const entry of item.items as unknown[]) {
      if (items.length >= MAX_TARGET_ITEMS || !entry || typeof entry !== 'object') continue
      const row = entry as Partial<TargetItem>
      const value = normalize(row.value)
      if (typeof row.instrument !== 'string' || row.instrument === '' || value === null) continue
      if (items.some((existing) => existing.instrument === row.instrument)) continue
      items.push({ instrument: row.instrument, value, locked: row.locked === true })
    }
    out.push({
      id: item.id,
      name: item.name.slice(0, MAX_NAME),
      source: { kind: 'manual' },
      mode: item.mode,
      currency: item.currency,
      accountIds: [...new Set(item.accountIds)],
      items,
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
    })
  }
  return out
}

/** 权重（百分数）合计；被检查的一项换成 next。 */
export function weightSum(items: readonly TargetItem[], replace?: { instrument: string; value: string }): string {
  let total = ZERO
  let replaced = false
  for (const item of items) {
    if (replace && item.instrument === replace.instrument) {
      total = total.plus(dec(replace.value))
      replaced = true
    } else total = total.plus(dec(item.value))
  }
  if (replace && !replaced) total = total.plus(dec(replace.value))
  return canon(total)
}

type Applied = { targets: readonly TargetPortfolio[]; result: ActionResult }

/**
 * 应用一个动作：没变化时原样返回同一个数组（调用方据此判断要不要写）。
 * facts：账户的币种与来源，查不到的账户是 undefined。newId、now 由调用方给，这里不碰随机数和时钟。
 */
export function applyTargetAction(
  targets: readonly TargetPortfolio[],
  action: TargetAction,
  env: { facts: (accountId: string) => AccountFacts | undefined; newId: () => string; now: () => number },
): Applied {
  const keep = (result: ActionResult): Applied => ({ targets, result })
  const scopeOf = (accountIds: unknown): { currency: string; accountIds: string[] } | string => {
    if (!Array.isArray(accountIds) || accountIds.length === 0) return t`至少要选一个账户`
    const ids = [...new Set(accountIds.filter((id): id is string => typeof id === 'string'))]
    const facts = ids.map((id) => ({ id, facts: env.facts(id) }))
    const missing = facts.find((entry) => entry.facts === undefined)
    if (missing || ids.length === 0) return t`有账户不在台账里`
    const known = facts.map((entry) => entry.facts!)
    if (new Set(known.map((entry) => entry.currency)).size > 1)
      return t`一个目标组合只能放同一个币种的账户（权重不跨币种求和）`
    if (new Set(known.map((entry) => accountClassOf(entry.source))).size > 1)
      return t`实盘、模拟、回放账户不能放进同一个目标组合`
    return { currency: known[0].currency, accountIds: ids }
  }
  const replace = (id: string, next: (target: TargetPortfolio) => TargetPortfolio | ActionResult): Applied => {
    const target = targets.find((entry) => entry.id === id)
    if (!target) return keep(fail(t`没有这个目标组合`))
    const made = next(target)
    if ('ok' in made) return keep(made)
    return {
      targets: targets.map((entry) => (entry === target ? { ...made, updatedAt: env.now() } : entry)),
      result: ok(),
    }
  }
  const cleanName = (name: unknown): string | null => {
    const text = typeof name === 'string' ? name.trim() : ''
    return text === '' || text.length > MAX_NAME ? null : text
  }
  const valueOf = (target: TargetPortfolio, raw: unknown): string | string[] => {
    const value = normalize(raw)
    if (value === null) return [t`数值不对`]
    const number = dec(value)
    if (number.lt(0)) return [t`目标不能是负数（这一版只做多头目标）`]
    if (target.mode === 'weights') {
      if (number.gt(HUNDRED)) return [t`权重不能超过 100%`]
      if ((number.decimalPlaces() ?? 0) > WEIGHT_PLACES) return [t`权重最多 ${WEIGHT_PLACES} 位小数`]
    }
    return value
  }

  switch (action.type) {
    case 'create': {
      if (targets.length >= MAX_TARGETS) return keep(fail(t`${plural(MAX_TARGETS, { other: '目标组合最多 # 个' })}`))
      const name = cleanName(action.name)
      if (name === null) return keep(fail(t`名字要 1 到 ${MAX_NAME} 个字`))
      const scope = scopeOf(action.accountIds)
      if (typeof scope === 'string') return keep(fail(scope))
      const id = env.newId()
      const made: TargetPortfolio = {
        id,
        name,
        source: { kind: 'manual' },
        mode: action.mode === 'qty' ? 'qty' : 'weights',
        currency: scope.currency,
        accountIds: scope.accountIds,
        items: [],
        updatedAt: env.now(),
      }
      return { targets: [...targets, made], result: ok(t`已建目标组合「${name}」`, id) }
    }
    case 'rename': {
      const name = cleanName(action.name)
      if (name === null) return keep(fail(t`名字要 1 到 ${MAX_NAME} 个字`))
      const current = targets.find((entry) => entry.id === action.id)
      if (current?.name === name) return keep(ok())
      return replace(action.id, (target) => ({ ...target, name }))
    }
    case 'delete': {
      if (!targets.some((entry) => entry.id === action.id)) return keep(fail(t`没有这个目标组合`))
      return { targets: targets.filter((entry) => entry.id !== action.id), result: ok(t`已删除目标组合`) }
    }
    case 'setAccounts': {
      const scope = scopeOf(action.accountIds)
      if (typeof scope === 'string') return keep(fail(scope))
      return replace(action.id, (target) =>
        scope.currency !== target.currency
          ? fail(t`这个目标组合是 ${target.currency} 的，不能换成 ${scope.currency} 的账户`)
          : { ...target, accountIds: scope.accountIds },
      )
    }
    case 'setMode': {
      if (action.mode !== 'weights' && action.mode !== 'qty') return keep(fail(t`模式不对`))
      const current = targets.find((entry) => entry.id === action.id)
      if (current?.mode === action.mode) return keep(ok())
      // 权重与数量不能互转（没有基数），换模式就清空目标
      return replace(action.id, (target) => ({ ...target, mode: action.mode, items: [] }))
    }
    case 'setItem':
      return replace(action.id, (target) => {
        if (typeof action.instrument !== 'string' || action.instrument === '') return fail(t`品种不对`)
        const value = valueOf(target, action.value)
        if (typeof value !== 'string') return fail(value[0])
        const existing = target.items.find((item) => item.instrument === action.instrument)
        if (!existing && target.items.length >= MAX_TARGET_ITEMS)
          return fail(t`${plural(MAX_TARGET_ITEMS, { other: '一个目标组合最多 # 个品种' })}`)
        if (target.mode === 'weights') {
          const sum = parseDec(weightSum(target.items, { instrument: action.instrument, value }))!
          if (sum.gt(HUNDRED)) return fail(t`权重合计不能超过 100%（现在是 ${canon(sum)}%）`)
        }
        const items = existing
          ? target.items.map((item) => (item === existing ? { ...item, value } : item))
          : [...target.items, { instrument: action.instrument, value, locked: false }]
        return { ...target, items }
      })
    case 'removeItem':
      return replace(action.id, (target) =>
        target.items.some((item) => item.instrument === action.instrument)
          ? { ...target, items: target.items.filter((item) => item.instrument !== action.instrument) }
          : ok(),
      )
    case 'reweight':
      return replace(action.id, (target) => {
        if (target.mode !== 'weights') return fail(t`只有目标权重能拖着改`)
        const mine = target.items.find((item) => item.instrument === action.instrument)
        if (!mine) return fail(t`这个目标组合里没有这个品种`)
        if (mine.locked) return fail(t`这一项锁着，先解锁`)
        const raw = normalize(action.value)
        if (raw === null) return fail(t`数值不对`)
        const others = target.items.filter((item) => item !== mine)
        const fixed = others.filter((item) => item.locked).reduce((sum, item) => sum.plus(dec(item.value)), ZERO)
        const free = others.filter((item) => !item.locked)
        const freeSum = free.reduce((sum, item) => sum.plus(dec(item.value)), ZERO)
        const total = others.reduce((sum, item) => sum.plus(dec(item.value)), dec(mine.value))
        // 吸附，再夹在 [0, 100 − 锁住的合计]
        const cap = HUNDRED.minus(fixed)
        let weight = dec(raw).dividedBy(WEIGHT_SNAP).integerValue().multipliedBy(WEIGHT_SNAP)
        weight = weight.lt(0) ? ZERO : weight.gt(cap) ? cap : weight
        // 其余没锁的项分剩下的：合计不变；没有没锁的项可缩放时，合计跟着变（多出的部分是目标现金）
        const share = D.maximum(total.minus(weight).minus(fixed), ZERO)
        const scaled = new Map<string, string>()
        if (!freeSum.isZero()) {
          let left = share
          let biggest = free[0]
          for (const item of free) {
            const value = dec(item.value).multipliedBy(share).dividedBy(freeSum).decimalPlaces(WEIGHT_PLACES, 1)
            scaled.set(item.instrument, canon(value))
            left = left.minus(value)
            if (dec(item.value).gt(dec(biggest.value))) biggest = item
          }
          // 取整的零头给最大的一项，合计才对得上
          const fixedUp = dec(scaled.get(biggest.instrument)!).plus(left)
          if (!fixedUp.lt(0)) scaled.set(biggest.instrument, canon(fixedUp))
        }
        const items = target.items.map((item) =>
          item === mine
            ? { ...item, value: canon(weight) }
            : scaled.has(item.instrument)
              ? { ...item, value: scaled.get(item.instrument)! }
              : item,
        )
        const sum = parseDec(weightSum(items))!
        if (sum.gt(HUNDRED)) return fail(t`权重合计不能超过 100%（现在是 ${canon(sum)}%）`)
        if (items.every((item, index) => item.value === target.items[index].value)) return ok()
        return { ...target, items }
      })
    case 'lockItem':
      return replace(action.id, (target) =>
        target.items.some((item) => item.instrument === action.instrument)
          ? {
              ...target,
              items: target.items.map((item) =>
                item.instrument === action.instrument ? { ...item, locked: action.locked === true } : item,
              ),
            }
          : fail(t`这个目标组合里没有这个品种`),
      )
  }
}
