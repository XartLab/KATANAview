// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { MAX_SCRIPT_CHARS, parseScript } from './definition'
import { declaresStrategy, guessTitle } from '../pine/declaration'
import { pineSourceLimitError } from '../pine/limits'
import { textHash } from '../text-hash'

// 我的脚本（#182 的「我的工具」，脚本这一种；照 TradingView 指标窗口的 My scripts）：存下来的指标脚本跟账户走（个人偏好，同决策记录 0010），
// 在指标库的「我的脚本」里一点加到图上，能改名、删。存的是脚本的定义文本（跟图层上存的同一份），名字默认是脚本的标题。纯函数。

export type SavedScript = { id: string; name: string; script: string; language?: 'pine'; autoName?: boolean }

export type ScriptLibraryAction =
  /** 同一份脚本已经存过就不再存一份（结果的 id 是存着的那份）。 */
  | { type: 'save'; name: string; script: string }
  | { type: 'create'; name: string; script: string; language?: 'pine' }
  | { type: 'edit'; id: string; script: string; previous?: string; previousHash?: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  /** 撤销删除（#724「我的」的「已删除 · 撤销」）：把删掉的那份原样（同一个 id）放回第 index 位。 */
  | { type: 'restore'; saved: SavedScript; index: number }

export type RemovedScript = { saved: SavedScript; index: number }
export type ScriptLibraryResult =
  | { ok: true; list: SavedScript[]; id?: string; removed?: RemovedScript }
  | { ok: false; message: string }

export const MAX_SAVED_SCRIPTS = 100
export const MAX_SCRIPT_NAME = 60

/** 脚本文本的长度+哈希指纹，用于草稿并发校验与同步层版本引用。 */
export const scriptFingerprint = (script: string) => `${script.length}:${textHash(script)}`

/** 结合脚本标识与正文指纹生成版本键，供工作区存档与指标模板去重引用。 */
export const scriptVersionKey = (id: string, script: string) => `${id}:${scriptFingerprint(script)}`

/** 校验编辑动作携带的基线版本（兼容全文 previous 与去重草稿 previousHash）。 */
export function matchesPreviousScript(
  current: string,
  action: Pick<Extract<ScriptLibraryAction, { type: 'edit' }>, 'previous' | 'previousHash'>,
): boolean {
  if (action.previous !== undefined) return current === action.previous
  if (action.previousHash !== undefined) return scriptFingerprint(current) === action.previousHash
  return false
}

export function pineInfo(script: string) {
  const version = /^\s*\/\/@version\s*=\s*(\d+)\b/m.exec(script)?.[1]
  const kind = declaresStrategy(script)
    ? 'strategy'
    : /^[ \t]*(?:indicator|study)\s*\(/m.test(script)
      ? 'indicator'
      : 'draft'
  return { kind, version, title: guessTitle(script)?.trim() || null } as const
}

export function pineFile(source: string, fileName: string): ScriptLibraryAction {
  const script = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const name = pineInfo(script).title || fileName.replace(/\.pine$/i, '').trim() || t`未命名`
  return { type: 'create', language: 'pine', name, script }
}

function availableName(list: readonly SavedScript[], title: string) {
  const names = new Set(list.map((item) => item.name))
  let name = title.slice(0, MAX_SCRIPT_NAME).trimEnd()
  for (let i = 2; names.has(name); i++) {
    const suffix = ` (${i})`
    name = title.slice(0, MAX_SCRIPT_NAME - suffix.length).trimEnd() + suffix
  }
  return name
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_SCRIPT_NAME

/** 偏好里读回来的：形状不对的丢掉，id 重复的留第一个；脚本本身不合规的照留（打开时图例上写原因，跟图层一样）。 */
export function decodeSavedScripts(value: unknown): SavedScript[] {
  if (!Array.isArray(value)) return []
  const out: SavedScript[] = []
  for (const item of value.slice(0, MAX_SAVED_SCRIPTS)) {
    if (!item || typeof item !== 'object') continue
    const { id, name, script, language, autoName } = item as Record<string, unknown>
    if (language !== undefined && language !== 'pine') continue
    if (typeof id !== 'string' || id === '' || !isName(name)) continue
    if (typeof script !== 'string' || (language !== 'pine' && script.length > MAX_SCRIPT_CHARS)) continue
    if (out.some((saved) => saved.id === id)) continue
    out.push({
      id,
      name: name.trim(),
      script,
      ...(language === 'pine' ? { language } : {}),
      ...(autoName === true ? { autoName } : {}),
    })
  }
  return out
}

const tooLongMessage = () => t`脚本超过 ${MAX_SCRIPT_CHARS} 字，请缩短后再保存`

export function applyScriptLibraryAction(
  list: readonly SavedScript[],
  action: ScriptLibraryAction,
  newId: () => string,
): ScriptLibraryResult {
  if (action.type === 'remove') {
    const index = list.findIndex((item) => item.id === action.id)
    if (index === -1) return { ok: false, message: t`没有这个脚本` }
    return { ok: true, list: list.filter((_, i) => i !== index), removed: { saved: list[index], index } }
  }
  if (action.type === 'restore') {
    const [saved] = decodeSavedScripts([action.saved])
    if (!saved) return { ok: false, message: t`没有这个脚本` }
    if (list.some((item) => item.id === saved.id)) return { ok: true, list: [...list], id: saved.id }
    if (list.length >= MAX_SAVED_SCRIPTS)
      return { ok: false, message: t`我的脚本满了（最多 ${MAX_SAVED_SCRIPTS} 个），先删几个` }
    const next = [...list]
    next.splice(Math.max(0, Math.min(action.index, list.length)), 0, saved)
    return { ok: true, list: next, id: saved.id }
  }
  if (action.type === 'edit') {
    const file = list.find((item) => item.id === action.id)
    if (!file) return { ok: false, message: t`没有这个脚本` }
    if (file.language === 'pine') {
      const overLimit = pineSourceLimitError(action.script)
      if (overLimit) return { ok: false, message: overLimit }
    } else if (action.script.length > MAX_SCRIPT_CHARS) {
      return { ok: false, message: tooLongMessage() }
    }
    if (!matchesPreviousScript(file.script, action) && file.script !== action.script)
      return { ok: false, message: t`脚本已在别处修改，请先导出当前内容` }
    const prevTitle = pineInfo(file.script).title
    const nextTitle = pineInfo(action.script).title
    const title =
      file.autoName && file.language && nextTitle && (!file.script.trim() || nextTitle !== prevTitle) ? nextTitle : null
    const name = title
      ? availableName(
          list.filter((item) => item !== file),
          title,
        )
      : file.name
    return {
      ok: true,
      list: list.map((item) => (item === file ? { ...file, name, script: action.script } : item)),
      id: file.id,
    }
  }
  if (action.type === 'create') {
    if (action.language === 'pine') {
      const overLimit = pineSourceLimitError(action.script)
      if (overLimit) return { ok: false, message: overLimit }
    } else if (action.script.length > MAX_SCRIPT_CHARS) {
      return { ok: false, message: tooLongMessage() }
    }
    if (!action.name.trim()) return { ok: false, message: t`名字要是 1 到 ${MAX_SCRIPT_NAME} 个字` }
    if (list.length >= MAX_SAVED_SCRIPTS)
      return { ok: false, message: t`我的脚本满了（最多 ${MAX_SAVED_SCRIPTS} 个），先删几个` }
    const id = newId()
    const name = availableName(list, action.name.trim())
    const file: SavedScript = { id, name, script: action.script, language: action.language }
    // 老存档无法区分手动命名和默认名，保留原名。只有新建的空白稿允许首次粘贴时改名。
    if (file.language && !file.script.trim()) file.autoName = true
    return { ok: true, list: [...list, file], id }
  }
  if (!isName(action.name)) return { ok: false, message: t`名字要是 1 到 ${MAX_SCRIPT_NAME} 个字` }
  const name = action.name.trim()
  if (action.type === 'rename') {
    if (!list.some((item) => item.id === action.id)) return { ok: false, message: t`没有这个脚本` }
    const renamed = list.map((item) => {
      if (item.id !== action.id) return item
      const { autoName: _auto, ...file } = item
      return { ...file, name }
    })
    return { ok: true, list: renamed }
  }
  if (action.script.length > MAX_SCRIPT_CHARS) return { ok: false, message: tooLongMessage() }
  const same = list.find((item) => !item.language && item.script === action.script)
  if (same) return { ok: true, list: [...list], id: same.id }
  const check = parseScript(action.script)
  if (!check.ok) return { ok: false, message: check.problems[0] }
  if (list.length >= MAX_SAVED_SCRIPTS)
    return { ok: false, message: t`我的脚本满了（最多 ${MAX_SAVED_SCRIPTS} 个），先删几个` }
  const id = newId()
  return { ok: true, list: [...list, { id, name, script: action.script }], id }
}

/** 搜索：名字里有就算（不分大小写）。 */
export function searchSavedScripts(list: readonly SavedScript[], query: string): SavedScript[] {
  const needle = query.trim().toLowerCase()
  return needle ? list.filter((item) => item.name.toLowerCase().includes(needle)) : [...list]
}
