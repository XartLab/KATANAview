// SPDX-License-Identifier: AGPL-3.0-only
import { openDB, type IDBPDatabase } from 'idb'

/** 留一版的由头：自己按了保存、放到图上、恢复旧版之前、隔了一阵自动留的。 */
export type VersionReason = 'save' | 'chart' | 'restore' | 'auto'
export type ScriptVersion = { script: string; at: number; code: string; reason: VersionReason }

/** 一直在打字时，自动留的两版至少隔这么久。 */
export const AUTO_GAP = 10 * 60_000
export const MAX_VERSIONS = 80

/**
 * 加一版（旧的在前）。代码没变就不加：自己按的保存会把自动留的那版认成自己的。
 * 满了先丢最早那份自动留的，没有自动的才丢最早一份。
 */
export function addVersion(list: readonly ScriptVersion[], next: ScriptVersion): ScriptVersion[] {
  if (!next.code.trim()) return [...list]
  const last = list.at(-1)
  if (last?.code === next.code)
    return last.reason === 'auto' && next.reason !== 'auto'
      ? [...list.slice(0, -1), { ...last, reason: next.reason }]
      : [...list]
  if (next.reason === 'auto' && last && next.at - last.at < AUTO_GAP) return [...list]
  const all = [...list, next]
  if (all.length <= MAX_VERSIONS) return all
  const auto = all.findIndex((item) => item.reason === 'auto')
  return all.filter((_, i) => i !== (auto === -1 || auto === all.length - 1 ? 0 : auto))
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

/** 读改写在同一个事务里：两个窗口同时留版本也不会互相盖掉。 */
export async function keepVersion(next: ScriptVersion): Promise<ScriptVersion[]> {
  const transaction = (await open()).transaction(STORE, 'readwrite')
  const row = (await transaction.store.get(next.script)) as Row | undefined
  const versions = addVersion(row?.versions ?? [], next)
  await transaction.store.put({ script: next.script, versions } satisfies Row)
  await transaction.done
  return versions
}
