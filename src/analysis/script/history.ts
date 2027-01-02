// SPDX-License-Identifier: AGPL-3.0-only
import { openDB, type IDBPDatabase } from 'idb'

/** 留一版的由头：自己按了保存、放到图上、恢复旧版之前、隔了一阵自动留的。 */
export type VersionReason = 'save' | 'chart' | 'restore' | 'auto'
export type ScriptVersion = {
  script: string
  at: number
  code: string
  reason: VersionReason
  why?: string
  by?: string
  result?: { symbol: string; period: string; bars: number } & (
    | { netProfit: number; trades: number; maxDrawdown: number }
    | { lines: number }
    | { error: string }
  )
  verdict?: { useful: boolean; why: string }
  checked?: boolean
}

/** 一直在打字时，自动留的两版至少隔这么久。 */
export const AUTO_GAP = 10 * 60_000
export const MAX_VERSIONS = 80

/**
 * 加一版（旧的在前）。代码没变就不加：自己按的保存会把自动留的那版认成自己的。
 * 满了先丢没有改动说明的自动版，再丢没有说明的手动版。刚加的一版始终保留。
 */
export function addVersion(list: readonly ScriptVersion[], next: ScriptVersion): ScriptVersion[] {
  if (!next.code.trim()) return [...list]
  const last = list.at(-1)
  if (last?.code === next.code) {
    const reason = last.reason === 'auto' ? next.reason : last.reason
    return [
      ...list.slice(0, -1),
      { ...last, reason, ...(next.result ? { result: next.result } : {}), ...(next.checked ? { checked: true } : {}) },
    ]
  }
  if (next.reason === 'auto' && last && next.at - last.at < AUTO_GAP) return [...list]
  const version = last && next.at <= last.at ? { ...next, at: last.at + 1 } : next
  const all = [...list, version]
  if (all.length <= MAX_VERSIONS) return all
  const auto = list.findIndex((item) => !item.why && item.reason === 'auto')
  const drop =
    auto >= 0
      ? auto
      : Math.max(
          0,
          list.findIndex((item) => !item.why),
        )
  all.splice(drop, 1)
  return all
}

const STORE = 'versions'
let opened: Promise<IDBPDatabase> | null = null
const open = () =>
  (opened ??= openDB('katana.console.script-history', 1, {
    upgrade: (database) => void database.createObjectStore(STORE, { keyPath: 'script' }),
  }))

type Row = { script: string; versions: ScriptVersion[] }

export const readVersions = async (script: string): Promise<ScriptVersion[]> =>
  ((await (await open()).get(STORE, script)) as Row | undefined)?.versions ?? []

const listeners = new Set<(script: string, versions: ScriptVersion[]) => void>()
export function subscribeVersions(listener: (script: string, versions: ScriptVersion[]) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 读改写在同一个事务里：两个窗口同时留版本也不会互相盖掉。 */
async function changeVersions(script: string, update: (list: ScriptVersion[]) => ScriptVersion[] | null) {
  const transaction = (await open()).transaction(STORE, 'readwrite')
  const row = (await transaction.store.get(script)) as Row | undefined
  const versions = update(row?.versions ?? [])
  if (versions) await transaction.store.put({ script, versions } satisfies Row)
  await transaction.done
  if (versions) for (const listener of listeners) listener(script, versions)
  return versions
}

export async function keepVersion(next: ScriptVersion, previous?: string): Promise<ScriptVersion[]> {
  return (await changeVersions(next.script, (list) => {
    // 自动留版受时间间隔限制。AI 替换正文时，把中间未留过的用户原稿一并保留。
    if (previous && previous !== list.at(-1)?.code)
      list = addVersion(list, { script: next.script, code: previous, at: next.at, reason: 'save' })
    return addVersion(list, next)
  }))!
}

/** 回测和评价可能跨过一次保存，按开始时的版本记，不能把另一路刚写的字段盖掉。 */
export async function annotateVersion(
  script: string,
  at: number,
  note: Pick<ScriptVersion, 'result' | 'verdict' | 'checked'>,
) {
  return Boolean(
    await changeVersions(script, (list) => {
      const version = list.find((item) => item.at === at)
      if (!version) return null
      Object.assign(version, note)
      return list
    }),
  )
}
