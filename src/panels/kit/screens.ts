// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 筛选方案（#705，照 TradingView 筛选器的 Screens 菜单：保存、另存为、重命名、复制、删除，2026-10-26 读帮助页
// 「TradingView Screeners walkthrough」）：一份方案 = 筛选条件 + 显示哪些列（按顺序）+ 按哪列排。跟账户走（个人偏好），所有工作区的筛选器共用；
// 面板里正在用的条件、列、排序存在面板自己的设置里，方案只是它们的快照，「保存」把当前的写回方案。纯函数。

/** 数字列：大于、大于等于、小于、小于等于；文字列：是、不是（不分大小写）。 */
export const SCREEN_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'neq'] as const
export type ScreenOp = (typeof SCREEN_OPS)[number]
export const NUMBER_OPS: readonly ScreenOp[] = ['gt', 'gte', 'lt', 'lte']
export const TEXT_OPS: readonly ScreenOp[] = ['eq', 'neq']

/** 一个条件：哪个字段、怎么比、阈值（数字列是数，文字列是字）。 */
export type ScreenCondition = { field: string; op: ScreenOp; value: number | string }
/** 排序：「字段:asc|desc」，跟数据表的排序设置同一种写法（data-table-model 的 formatSort）；空串是不排。 */
export type ScreenState = { conditions: ScreenCondition[]; columns: string[]; sort: string }
export type Screen = ScreenState & { id: string; name: string }

export const MAX_SCREENS = 50
export const MAX_SCREEN_NAME = 60
export const MAX_CONDITIONS = 20
const MAX_FIELD = 64
const MAX_TEXT = 64

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_SCREEN_NAME
const isField = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= MAX_FIELD

function decodeCondition(value: unknown): ScreenCondition | null {
  if (!value || typeof value !== 'object') return null
  const { field, op, value: threshold } = value as Record<string, unknown>
  if (!isField(field) || !SCREEN_OPS.includes(op as ScreenOp)) return null
  const numeric = NUMBER_OPS.includes(op as ScreenOp)
  if (numeric ? typeof threshold !== 'number' || !Number.isFinite(threshold) : typeof threshold !== 'string')
    return null
  if (typeof threshold === 'string' && threshold.length > MAX_TEXT) return null
  return { field, op: op as ScreenOp, value: threshold as number | string }
}

/** 条件、列、排序：形状不对的条件与列丢掉，列去重。 */
export function decodeScreenState(value: unknown): ScreenState {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const conditions = (Array.isArray(raw.conditions) ? raw.conditions : [])
    .slice(0, MAX_CONDITIONS)
    .flatMap((item) => decodeCondition(item) ?? [])
  const columns = [...new Set((Array.isArray(raw.columns) ? raw.columns : []).filter(isField))].slice(0, MAX_FIELD)
  const sort = typeof raw.sort === 'string' && raw.sort.length <= MAX_FIELD + 5 ? raw.sort : ''
  return { conditions, columns, sort }
}

/** 偏好里读回来的方案：名字不对、id 重复的丢掉。 */
export function decodeScreens(value: unknown): Screen[] {
  if (!Array.isArray(value)) return []
  const out: Screen[] = []
  for (const item of value.slice(0, MAX_SCREENS)) {
    if (!item || typeof item !== 'object') continue
    const { id, name } = item as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || !isName(name) || out.some((screen) => screen.id === id)) continue
    out.push({ id, name: name.trim(), ...decodeScreenState(item) })
  }
  return out
}

export type ScreenAction =
  /** 另存为：新建一份（名字不能跟已有的重）。 */
  | { type: 'create'; name: string; state: ScreenState }
  /** 保存：把当前的条件、列、排序写回这一份。 */
  | { type: 'update'; id: string; state: ScreenState }
  | { type: 'rename'; id: string; name: string }
  /** 复制：紧跟在原来那份后面，名字加「副本」（重了再加序号）。 */
  | { type: 'duplicate'; id: string }
  | { type: 'remove'; id: string }

export type ScreenResult = { ok: true; list: Screen[]; id?: string } | { ok: false; message: string }

const taken = (list: readonly Screen[], name: string, except?: string) =>
  list.some((screen) => screen.id !== except && screen.name === name)

export function applyScreenAction(list: readonly Screen[], action: ScreenAction, newId: () => string): ScreenResult {
  const missing = { ok: false, message: t`没有这个筛选方案` } as const
  const full = { ok: false, message: t`筛选方案满了（最多 ${MAX_SCREENS} 个），先删几个` } as const
  if (action.type === 'create' || action.type === 'rename') {
    if (!isName(action.name)) return { ok: false, message: t`名字要是 1 到 ${MAX_SCREEN_NAME} 个字` }
    const name = action.name.trim()
    if (taken(list, name, action.type === 'rename' ? action.id : undefined))
      return { ok: false, message: t`已经有叫「${name}」的筛选方案` }
    if (action.type === 'rename') {
      if (!list.some((screen) => screen.id === action.id)) return missing
      return { ok: true, list: list.map((screen) => (screen.id === action.id ? { ...screen, name } : screen)) }
    }
    if (list.length >= MAX_SCREENS) return full
    const id = newId()
    return { ok: true, list: [...list, { id, name, ...decodeScreenState(action.state) }], id }
  }
  const at = list.findIndex((screen) => screen.id === action.id)
  if (at < 0) return missing
  if (action.type === 'remove') return { ok: true, list: list.filter((screen) => screen.id !== action.id) }
  if (action.type === 'update')
    return {
      ok: true,
      list: list.map((screen) =>
        screen.id === action.id ? { ...screen, ...decodeScreenState(action.state) } : screen,
      ),
    }
  if (list.length >= MAX_SCREENS) return full
  const source = list[at]
  const base = t`${source.name} 副本`.slice(0, MAX_SCREEN_NAME)
  let name = base
  for (let n = 2; taken(list, name); n++) name = `${base.slice(0, MAX_SCREEN_NAME - String(n).length - 1)} ${n}`
  const id = newId()
  return { ok: true, list: [...list.slice(0, at + 1), { ...source, id, name }, ...list.slice(at + 1)], id }
}
