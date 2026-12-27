// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { decodeSavedScripts, type RemovedScript, type SavedScript } from '../analysis/script/library'
import type { ActionResult } from '../panels/kit/types'
import { WORKSPACE_STORAGE_KEY, type StoragePort } from './model'
import { pinnedSources, scriptSources, type Sources } from './script-archive'

export const SCRIPT_STORAGE_KEY = 'katana.scripts.v1'
export type Library = { scripts: SavedScript[]; sources: Sources; raw: string | null; commitId?: string }

export function readLibrary(storage: StoragePort, legacyKey: string): Library {
  const raw = storage.getItem(SCRIPT_STORAGE_KEY)
  const data = JSON.parse(raw ?? storage.getItem(legacyKey) ?? '{}')
  if (raw !== null && !Array.isArray(data?.scripts)) throw new Error('Invalid script library')
  const scripts = decodeSavedScripts(data?.scripts)
  const sources = scriptSources(scripts, data?.scriptPins)
  const pending = data?.pending
  if (
    pending &&
    typeof pending.commitId === 'string' &&
    storage.getItem(WORKSPACE_STORAGE_KEY)?.startsWith(`{"scriptCommit":${JSON.stringify(pending.commitId)},`)
  ) {
    const [file] = decodeSavedScripts([pending.file])
    const index = scripts.findIndex((item) => item.id === file?.id)
    if (index >= 0) {
      scripts[index] = file
      return { scripts, sources: new Map([...sources, ...scriptSources([file])]), raw, commitId: pending.commitId }
    }
  }
  return { scripts, sources, raw }
}

export function writeLibrary(
  storage: StoragePort,
  previous: Library,
  scripts: SavedScript[],
  archive = storage.getItem(WORKSPACE_STORAGE_KEY),
) {
  const scriptPins = pinnedSources(archive, previous.sources, scripts, previous.scripts)
  storage.setItem(SCRIPT_STORAGE_KEY, JSON.stringify({ scripts, scriptPins }))
}

/** 先存候选版本，工作区与提交号一起落盘才生效。中途失败或关闭，读者仍得到原稿。 */
export function stageScript(
  storage: StoragePort,
  previous: Library,
  file: SavedScript,
  commitId: string,
  archive: string,
) {
  const scriptPins = pinnedSources(
    (storage.getItem(WORKSPACE_STORAGE_KEY) ?? '') + archive,
    previous.sources,
    previous.scripts,
  )
  storage.setItem(
    SCRIPT_STORAGE_KEY,
    JSON.stringify({ scripts: previous.scripts, scriptPins, pending: { commitId, file } }),
  )
}

/** 获取锁后才读取库。测试和非浏览器内存端在同一事件循环内同步完成一次读改写。 */
type LibraryResult = ActionResult & { removed?: RemovedScript }
export async function editLibrary(write: () => LibraryResult): Promise<LibraryResult> {
  try {
    if (globalThis.navigator?.locks) return await navigator.locks.request(SCRIPT_STORAGE_KEY, async () => write())
    if (typeof window === 'undefined') return await Promise.resolve().then(write)
    return { ok: false, message: t`浏览器不支持安全保存，请先导出脚本` }
  } catch {
    return { ok: false, message: t`保存失败，请检查浏览器存储空间` }
  }
}
