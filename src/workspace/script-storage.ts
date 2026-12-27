// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { decodeSavedScripts, type SavedScript } from '../analysis/script/library'
import type { ActionResult } from '../panels/kit/types'
import { WORKSPACE_STORAGE_KEY, type StoragePort } from './model'
import { pinnedSources, scriptSources, type Sources } from './script-archive'

export const SCRIPT_STORAGE_KEY = 'katana.scripts.v1'
type Library = { scripts: SavedScript[]; sources: Sources }

export function readLibrary(storage: StoragePort, legacyKey: string): Library {
  const raw = storage.getItem(SCRIPT_STORAGE_KEY)
  const data = JSON.parse(raw ?? storage.getItem(legacyKey) ?? '{}')
  if (raw !== null && !Array.isArray(data?.scripts)) throw new Error('Invalid script library')
  const scripts = decodeSavedScripts(data?.scripts)
  return { scripts, sources: scriptSources(scripts, data?.scriptPins) }
}

export function writeLibrary(storage: StoragePort, previous: Library, scripts: SavedScript[]) {
  const scriptPins = pinnedSources(storage.getItem(WORKSPACE_STORAGE_KEY), previous.sources, scripts)
  storage.setItem(SCRIPT_STORAGE_KEY, JSON.stringify({ scripts, scriptPins }))
}

/** 获取锁后才读取库。测试和非浏览器内存端在同一事件循环内同步完成一次读改写。 */
export async function editLibrary(write: () => ActionResult): Promise<ActionResult> {
  try {
    if (globalThis.navigator?.locks) return await navigator.locks.request(SCRIPT_STORAGE_KEY, write)
    if (typeof window === 'undefined') return await Promise.resolve().then(write)
    return { ok: false, message: t`浏览器不支持安全保存，请先导出脚本` }
  } catch {
    return { ok: false, message: t`保存失败，请检查浏览器存储空间` }
  }
}
