// SPDX-License-Identifier: AGPL-3.0-only
import type { ChatRequest, ChatRequestOption } from '../../connections/agent/chat-backend'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { matchHotkey, type KeyEventLike } from '../../hotkeys/match'

// Agent 提问卡的纯逻辑（#1071）：排队顺序、第几题、按键。组件只管把它们画出来、把结果接到 onRespond。

/** 「其他…」那一行的标记：不是 Agent 给的选项 id（选项 id 是它自己编的字符串，这个带控制字符不会撞上）。 */
export const OTHER = '\u0000other'

/** 选项键位的动作 ID，第几个选项对应哪个键由快捷键表决定（用户可改）。 */
export const choiceId = (index: number): HotkeyId | null =>
  index >= 0 && index < 8 ? (`request.choose.${index + 1}` as HotkeyId) : null

export type CardRow = { kind: 'option'; option: ChatRequestOption } | { kind: 'other' }

/**
 * 卡上的选择行：Agent 给的选项原样画；只有提问且 Agent 标了 allowText 时多一行「其他…」。
 * 没有任何选项的自由文本提问不画这一行，输入框直接摆出来。
 */
export function rowsOf(request: ChatRequest): CardRow[] {
  const rows: CardRow[] = request.options.map((option) => ({ kind: 'option', option }))
  if (request.kind === 'question' && request.allowText && request.options.length > 0) rows.push({ kind: 'other' })
  return rows
}

/** 输入框是不是一直摆着：自由文本的提问没有选项可选时是。 */
export const textOnly = (request: ChatRequest): boolean =>
  request.kind === 'question' && !!request.allowText && request.options.length === 0

/**
 * 排队的顺序：还没答的，按快照里的顺序；「先跳过」过的挪到后面，按跳过的先后。
 * 答完的请求会从快照里消失，也可能在快照追上之前还留着，所以按答过的 id 滤掉。
 */
export function queueOf(
  requests: readonly ChatRequest[],
  answered: readonly string[],
  skipped: readonly string[],
): ChatRequest[] {
  const left = requests.filter((request) => !answered.includes(request.id))
  const later = skipped.flatMap((id) => left.filter((request) => request.id === id))
  return [...left.filter((request) => !skipped.includes(request.id)), ...later]
}

/** 把当前这一题挪到队尾：之前跳过的在它前面，没跳过的（含后来才到的）在更前面。 */
export const skipQueue = (skipped: readonly string[], id: string): string[] => [
  ...skipped.filter((item) => item !== id),
  id,
]

/** 「先跳过」只给提问，且后面还有题可先答；权限必须明确答，协议里也没有撤回一个提问的办法，所以跳过只是本地挪位置。 */
export const canSkip = (request: ChatRequest, queued: number): boolean => request.kind === 'question' && queued >= 2

/** 「第 n 题，共 N 题」：这一批已答几题由卡自己记（答完的请求会从快照里消失，不能用快照的长度）。 */
export function progressOf(answered: number, queued: number): { n: number; total: number } {
  return { n: answered + 1, total: answered + queued }
}

export type KeyTarget = 'card' | 'button' | 'text'
export type CardEffect = { type: 'select'; id: string } | { type: 'send'; optionId: string } | { type: 'edit' }

/**
 * 一次按键在卡上的效果。输入框里字母是打字，不选选项；焦点在某个按钮上时回车交给按钮自己（它点下去就是回答那个选项）。
 * 回车回答选中的选项；选中的是「其他…」就把焦点交给输入框，由输入框回车提交文字。
 */
export function cardKey(
  event: KeyEventLike,
  target: KeyTarget,
  request: ChatRequest,
  selected: string | null,
): CardEffect | null {
  if (target === 'text') return null
  const action = matchHotkey(event, ['request'])
  if (!action) return null
  if (action === 'request.confirm') {
    if (target === 'button' || selected === null) return null
    return selected === OTHER ? { type: 'edit' } : { type: 'send', optionId: selected }
  }
  const row = rowsOf(request).find((_, index) => choiceId(index) === action)
  if (!row) return null
  return { type: 'select', id: row.kind === 'other' ? OTHER : row.option.id }
}

/**
 * 新的一题出现时卡要不要自己拿焦点。权限卡永远不拿：人可能正在输入框里打字，字母一旦被卡当成键位、回车就批了一次权限，
 * 违背「人明确接受才生效」；人点卡或 Tab 进来才响应键位。提问卡只在什么都没聚焦（焦点在 body）时拿，
 * 焦点在对话输入框里、哪怕是空的，也不抢。
 */
export const takesFocus = (request: ChatRequest, nothingFocused: boolean): boolean =>
  request.kind === 'question' && nothingFocused
