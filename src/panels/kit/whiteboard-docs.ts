// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { applyWhiteboard, EMPTY_BOARD, isBoard, type Board, type WhiteboardOp } from './whiteboard-model'

// 白板文档（#2404）：白板的内容从面板上挪出来，成了独立的文档，面板只存它看的是哪一份（设置 boardId）。
// 跟筛选方案、我的工具一样存在个人偏好里（决策记录 0022），所有工作区共用；同一份文档可以同时开在面板、呈现区与浮窗里，改的是同一份。
// 纯函数；谁能做哪个白板动作（Agent 只能 propose）由 store.ts 在入口拦，这里不管。

export type WhiteboardDoc = {
  id: string
  name: string
  board: Board
  /** ISO 时刻。 */
  createdAt: string
  updatedAt: string
}

/**
 * 数量与总大小的上限没有实测依据：单份已经受 MAX_BOARD_BYTES（1 MB）管；整个 localStorage 约 5 MB，工作区存档与别的偏好也在里面，
 * 白板文档合起来取 3 MB 留余地，份数按「一个研究项目几块、一个人同时做的项目有限」取 20。待定：测量票 #2002。
 */
export const MAX_WHITEBOARD_DOCS = 20
export const MAX_WHITEBOARD_DOCS_BYTES = 3_000_000
export const MAX_WHITEBOARD_NAME = 60
/** 「最近用过的白板」记几份（命令行与白板下拉里排前面）：不超过份数上限。 */
const MAX_WHITEBOARD_RECENTS = MAX_WHITEBOARD_DOCS

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= MAX_WHITEBOARD_NAME

const isStamp = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 40

export const totalBytes = (docs: readonly WhiteboardDoc[]) =>
  docs.reduce((sum, doc) => sum + JSON.stringify(doc).length, 0)

/**
 * 偏好里读回来的文档：外形不对、id 重复的丢掉。份数与总大小**不在读的时候裁**：上限只管新建与改动（applyWhiteboardDocAction），
 * 已经存下来的（含旧存档转来、导入文件带来的）一份都不悄悄丢（不变量「不悄悄截断」）。
 */
export function decodeWhiteboardDocs(value: unknown): WhiteboardDoc[] {
  if (!Array.isArray(value)) return []
  const out: WhiteboardDoc[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const { id, name, board, createdAt, updatedAt } = item as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || id.length > 64 || out.some((doc) => doc.id === id)) continue
    if (!isName(name) || !isBoard(board) || !isStamp(createdAt) || !isStamp(updatedAt)) continue
    out.push({ id, name: name.trim(), board, createdAt, updatedAt })
  }
  return out
}

export function decodeWhiteboardRecents(value: unknown, docs: readonly WhiteboardDoc[]): string[] {
  if (!Array.isArray(value)) return []
  const known = new Set(docs.map((doc) => doc.id))
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && known.has(id)))].slice(
    0,
    MAX_WHITEBOARD_RECENTS,
  )
}

export type WhiteboardDocAction =
  /**
   * 新建一份（名字不给就起「白板 N」；board 给了就是带内容新建：放到白板、旧存档转文档、导入工作区文件用）。
   * keep：旧存档转来、导入文件带来的已有内容，不受份数与总大小上限挡（挡了就是丢用户的东西）；名字撞了自动换一个。
   */
  | { type: 'create'; name?: string; board?: Board; keep?: boolean }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  /** 记成刚用过（白板下拉里切到它、命令行里打开它）：只动「最近」，不动文档。 */
  | { type: 'touch'; id: string }
  /** 对一份文档的内容做白板动作（kit/whiteboard-model.ts 的 WhiteboardOp）。 */
  | { type: 'board'; id: string; op: WhiteboardOp }

export type WhiteboardDocResult =
  | { ok: true; list: WhiteboardDoc[]; id?: string; /** board 动作里 propose 的建议编号。 */ proposal?: string }
  | { ok: false; message: string }

/** newId 给文档编号，newProposalId 给建议编号（白板动作 propose 用）。 */
export type WhiteboardDocContext = { by: string; at: string; newId: () => string; newProposalId: () => string }

const taken = (list: readonly WhiteboardDoc[], name: string, except?: string) =>
  list.some((doc) => doc.id !== except && doc.name === name)

/** 没起名字时的名字：「白板 N」，N 取没被占的最小的数。 */
export function defaultName(list: readonly WhiteboardDoc[]): string {
  for (let n = 1; ; n++) {
    const name = t`白板 ${n}`
    if (!taken(list, name)) return name
  }
}

export function applyWhiteboardDocAction(
  list: readonly WhiteboardDoc[],
  action: WhiteboardDocAction,
  context: WhiteboardDocContext,
): WhiteboardDocResult {
  const missing = { ok: false, message: t`没有这份白板` } as const
  const tooBig = { ok: false, message: t`白板文档合起来太大了，先删掉几份不用的` } as const
  switch (action.type) {
    case 'create': {
      const keep = action.keep === true
      if (!keep && list.length >= MAX_WHITEBOARD_DOCS)
        return { ok: false, message: t`白板满了（最多 ${MAX_WHITEBOARD_DOCS} 份），先删几份` }
      const wanted = (action.name ?? '').trim().slice(0, keep ? MAX_WHITEBOARD_NAME : undefined)
      const name = wanted && !(keep && taken(list, wanted)) ? wanted : defaultName(list)
      if (!isName(name)) return { ok: false, message: t`名字要是 1 到 ${MAX_WHITEBOARD_NAME} 个字` }
      if (taken(list, name)) return { ok: false, message: t`已经有叫「${name}」的白板` }
      if (action.board !== undefined && !isBoard(action.board))
        return { ok: false, message: t`白板太大，或元素的外形不对，存不下` }
      const id = `wb-${context.newId()}`
      const next = [
        ...list,
        { id, name, board: action.board ?? EMPTY_BOARD, createdAt: context.at, updatedAt: context.at },
      ]
      return !keep && totalBytes(next) > MAX_WHITEBOARD_DOCS_BYTES ? tooBig : { ok: true, list: next, id }
    }
    case 'rename': {
      if (!list.some((doc) => doc.id === action.id)) return missing
      if (!isName(action.name)) return { ok: false, message: t`名字要是 1 到 ${MAX_WHITEBOARD_NAME} 个字` }
      const name = action.name.trim()
      if (taken(list, name, action.id)) return { ok: false, message: t`已经有叫「${name}」的白板` }
      return { ok: true, list: list.map((doc) => (doc.id === action.id ? { ...doc, name } : doc)) }
    }
    case 'remove':
      return list.some((doc) => doc.id === action.id)
        ? { ok: true, list: list.filter((doc) => doc.id !== action.id) }
        : missing
    case 'touch':
      return list.some((doc) => doc.id === action.id) ? { ok: true, list: [...list] } : missing
    case 'board': {
      const doc = list.find((item) => item.id === action.id)
      if (!doc) return missing
      const result = applyWhiteboard(doc.board, action.op, {
        by: context.by,
        at: context.at,
        newId: context.newProposalId,
      })
      if (!result.ok) return result
      const next = list.map((item) =>
        item.id === action.id ? { ...item, board: result.board, updatedAt: context.at } : item,
      )
      return totalBytes(next) > MAX_WHITEBOARD_DOCS_BYTES
        ? tooBig
        : { ok: true, list: next, ...(result.id ? { proposal: result.id } : {}) }
    }
  }
}

/** 最近用过的在前，没用过的按最后改动时间新的在前（下拉与命令行的排序，照金融终端与 VS Code Quick Open 的「最近使用优先」）。 */
export function sortedByRecent(docs: readonly WhiteboardDoc[], recents: readonly string[]): WhiteboardDoc[] {
  const rank = (doc: WhiteboardDoc) => {
    const at = recents.indexOf(doc.id)
    return at < 0 ? recents.length : at
  }
  return [...docs].sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
}

/** 把一份文档记成刚用过（排到最前）。 */
export const touchRecent = (recents: readonly string[], id: string): string[] =>
  [id, ...recents.filter((item) => item !== id)].slice(0, MAX_WHITEBOARD_RECENTS)
