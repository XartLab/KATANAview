// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'

// 检查模式（#1469，规格 #1460）：做翻译的人要能看出界面上每段字对应哪条文案。
// 参照 Blender 偏好设置 Interface › Developer Extras 的思路（2026-10-30 读，出处见 #1460 引的调研）。
// 这里是纯函数：把合并好的目录（id → 译文）变成伪语言「文案 id」的目录，以及把编译后的译文还原成给人看的文本。

type Message = Messages[string]

/** 构建时生成的 id 是 6 个 base64url 字符；显式 id（study.rsi.title）按约定带点，不会撞上这个形状。 */
const HASH_ID = /^[A-Za-z0-9_-]{6}$/

/** 是不是构建时按源文生成的哈希 id（不是显式 id）。 */
export const isHashId = (id: string): boolean => HASH_ID.test(id)

/** 界面上显示的 id：显式 id 显示名字本身，哈希 id 加 # 前缀。 */
export const idLabel = (id: string): string => (isHashId(id) ? `⟦#${id}⟧` : `⟦${id}⟧`)

type Tokens = readonly unknown[]

/** 编译后的译文里用到的占位符名字，按出现顺序、不重复；复数、select 里嵌套的也算。 */
export function placeholderNames(message: Message): string[] {
  const names = new Set<string>()
  const walk = (tokens: Tokens) => {
    for (const token of tokens) {
      if (!Array.isArray(token)) continue
      const [name, , options] = token as [string, string?, Record<string, unknown>?]
      names.add(name)
      if (options) for (const branch of Object.values(options)) if (Array.isArray(branch)) walk(branch)
    }
  }
  if (Array.isArray(message)) walk(message)
  return [...names]
}

/** 伪语言的一条：`⟦id⟧`，带占位符的后面跟着占位符（`⟦#ab12cd⟧ {count}`），界面里还看得到变量位置。形状同 compile.ts，一律出数组。 */
export function pseudoMessage(id: string, message: Message): Message {
  const tokens: unknown[] = [idLabel(id)]
  for (const name of placeholderNames(message)) tokens.push(' ', [name])
  return tokens as unknown as Message
}

/** 目录里每个 id 变成它的伪语言文字。 */
export function pseudoMessages(messages: Messages): Messages {
  const out: Messages = Object.create(null) as Messages
  for (const [id, message] of Object.entries(messages)) out[id] = pseudoMessage(id, message)
  return out
}

/** 编译后的译文还原成给人看的文本：占位符写成 `{名字}`，复数、select 写成 ICU 的样子。 */
export function renderMessage(message: Message): string {
  if (typeof message === 'string') return message
  const render = (tokens: Tokens): string =>
    tokens
      .map((token) => {
        if (typeof token === 'string') return token
        const [name, kind, options] = token as [string, string?, Record<string, unknown>?]
        if (!kind || !options) return `{${name}}`
        const branches = Object.entries(options).map(([key, branch]) =>
          Array.isArray(branch) ? `${key} {${render(branch)}}` : `${key}:${String(branch)}`,
        )
        return `{${name}, ${kind}, ${branches.join(' ')}}`
      })
      .join('')
  return render(message)
}
