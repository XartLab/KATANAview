// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { MAX_SCRIPT_CHARS, parseScript } from './definition'

// 我的脚本（#182 的「我的工具」，脚本这一种；照 TradingView 指标窗口的 My scripts）：存下来的指标脚本跟账户走（个人偏好，同决策记录 0010），
// 在指标库的「我的脚本」里一点加到图上，能改名、删。存的是脚本的定义文本（跟图层上存的同一份），名字默认是脚本的标题。纯函数。

export type SavedScript = { id: string; name: string; script: string }

export type ScriptLibraryAction =
  /** 同一份脚本已经存过就不再存一份（结果的 id 是存着的那份）。 */
  | { type: 'save'; name: string; script: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  /** 撤销删除（#724「我的」的「已删除 · 撤销」）：把删掉的那份原样（同一个 id）放回第 index 位。 */
  | { type: 'restore'; saved: SavedScript; index: number }

export type ScriptLibraryResult = { ok: true; list: SavedScript[]; id?: string } | { ok: false; message: string }

export const MAX_SAVED_SCRIPTS = 100
export const MAX_SCRIPT_NAME = 60

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_SCRIPT_NAME

/** 偏好里读回来的：形状不对的丢掉，id 重复的留第一个；脚本本身不合规的照留（打开时图例上写原因，跟图层一样）。 */
export function decodeSavedScripts(value: unknown): SavedScript[] {
  if (!Array.isArray(value)) return []
  const out: SavedScript[] = []
  for (const item of value.slice(0, MAX_SAVED_SCRIPTS)) {
    if (!item || typeof item !== 'object') continue
    const { id, name, script } = item as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || !isName(name)) continue
    if (typeof script !== 'string' || script.length > MAX_SCRIPT_CHARS) continue
    if (out.some((saved) => saved.id === id)) continue
    out.push({ id, name: name.trim(), script })
  }
  return out
}

export function applyScriptLibraryAction(
  list: readonly SavedScript[],
  action: ScriptLibraryAction,
  newId: () => string,
): ScriptLibraryResult {
  if (action.type === 'remove') {
    if (!list.some((item) => item.id === action.id)) return { ok: false, message: t`没有这个脚本` }
    return { ok: true, list: list.filter((item) => item.id !== action.id) }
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
  if (!isName(action.name)) return { ok: false, message: t`名字要是 1 到 ${MAX_SCRIPT_NAME} 个字` }
  const name = action.name.trim()
  if (action.type === 'rename') {
    if (!list.some((item) => item.id === action.id)) return { ok: false, message: t`没有这个脚本` }
    return { ok: true, list: list.map((item) => (item.id === action.id ? { ...item, name } : item)) }
  }
  const same = list.find((item) => item.script === action.script)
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
