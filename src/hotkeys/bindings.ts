// SPDX-License-Identifier: AGPL-3.0-only
import { areHotkeysEqual, validateHotkey, type Hotkey } from '@tanstack/hotkeys'
import { HOTKEYS, type HotkeyDef, type HotkeyId } from './hotkey-table'

// 用户改过的键（#239）：真身是个人偏好 Prefs.hotkeys（跟账户走、所有工作区共用，决策记录 0010），只记改过的动作；
// 这里是它在本线程里的一份镜像，让按键匹配（match.ts）和菜单上标的键不用拿着控制器也能读到。
// 镜像只有两个写入口：控制器（偏好变了就写，workspace/follow-hotkeys.ts）和测试台。别处不许写。

/** 改过的动作 → 它现在的键；空数组 = 清除了（这个动作没有键）。没改过的动作不在里面，用表里的默认键。 */
export type HotkeyBindings = Readonly<Partial<Record<HotkeyId, readonly string[]>>>

const DEFS: readonly HotkeyDef[] = HOTKEYS
const BY_ID: ReadonlyMap<string, HotkeyDef> = new Map(DEFS.map((def) => [def.id, def]))
/** 一个动作最多几个键（表里最多两个别名；存档被改坏时不让它无限长）。 */
const MAX_KEYS = 4

let current: HotkeyBindings = {}

export const hotkeyBindings = (): HotkeyBindings => current

export function setHotkeyBindings(next: HotkeyBindings): void {
  current = next
}

/** 动作现在的键：改过的用改过的，没改过的用表里的默认键。 */
export function keysOf(id: string, bindings: HotkeyBindings = current): readonly string[] {
  return (bindings as Record<string, readonly string[] | undefined>)[id] ?? BY_ID.get(id)?.keys ?? []
}

export const isCustomized = (id: HotkeyId, bindings: HotkeyBindings = current): boolean => id in bindings

/** 两份改键记录是不是一样（偏好每次从存储现读，对象换了不代表内容变了）。 */
export function sameBindings(a: HotkeyBindings, b: HotkeyBindings): boolean {
  const keys = Object.keys(a) as HotkeyId[]
  return keys.length === Object.keys(b).length && keys.every((id) => b[id] && sameKeys(a[id] ?? [], b[id]))
}

/** 存档里读出来的东西只留认得的：动作 ID 在表里、键是 @tanstack/hotkeys 认得的写法。 */
export function decodeHotkeyBindings(input: unknown): HotkeyBindings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Partial<Record<HotkeyId, readonly string[]>> = {}
  for (const [id, keys] of Object.entries(input as Record<string, unknown>)) {
    if (!BY_ID.has(id) || !Array.isArray(keys)) continue
    out[id as HotkeyId] = keys
      .filter((item): item is string => typeof item === 'string' && validateHotkey(item).valid)
      .slice(0, MAX_KEYS)
  }
  return out
}

/** 把一个动作改成 keys；null 是恢复默认。改成跟默认一样也算恢复默认，存档里不留它。 */
export function bindHotkey(bindings: HotkeyBindings, id: HotkeyId, keys: readonly string[] | null): HotkeyBindings {
  const def = BY_ID.get(id)
  if (!def) return bindings
  const { [id]: _old, ...rest } = bindings
  if (keys === null || sameKeys(keys, def.keys)) return rest
  return { ...rest, [id]: keys.slice(0, MAX_KEYS) }
}

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, index) => key === b[index])

const PLATFORMS = ['mac', 'windows', 'linux'] as const
/** 两个键算不算同一个：任何一个平台上相等就算（偏好跟账户走，换一台电脑也不能撞）。 */
const sameHotkey = (a: string, b: string) =>
  PLATFORMS.some((platform) => areHotkeysEqual(a as Hotkey, b as Hotkey, platform))

/**
 * 两个范围会不会同时生效：同一范围，或者有一个是全局（全局的监听挂在整个窗口上）；panel（当前聚焦的面板）在每一类面板里都起作用，也算；
 * workspace（焦点不在图表里，#2278）在图表以外的每一类面板里都起作用，跟图表的不算。
 */
const overlaps = (a: HotkeyDef, b: HotkeyDef) =>
  a.scope === b.scope ||
  a.scope === 'global' ||
  b.scope === 'global' ||
  a.scope === 'panel' ||
  b.scope === 'panel' ||
  (a.scope === 'workspace' && b.scope !== 'chart') ||
  (b.scope === 'workspace' && a.scope !== 'chart')

/** 把 id 改成 keys 会跟哪些动作撞（按现在的键算，不含它自己）。设置窗口改键前查它，撞了不保存。 */
export function hotkeyConflicts(
  id: HotkeyId,
  keys: readonly string[],
  bindings: HotkeyBindings = current,
): readonly HotkeyDef[] {
  const def = BY_ID.get(id)
  if (!def) return []
  return DEFS.filter(
    (other) =>
      other.id !== id &&
      overlaps(def, other) &&
      keysOf(other.id, bindings).some((theirs) => keys.some((mine) => sameHotkey(mine, theirs))),
  )
}
