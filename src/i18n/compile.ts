// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'
import { t } from '@lingui/core/macro'

// 运行时加载的译文（用户层、扩展包层）是纯文本，不像内置的 .po 在构建时被 Lingui 编译过。生产构建里 @lingui/core 不带编译器
// （@lingui/message-utils 是它的间接依赖，应用里不能直接引、也不加新依赖），所以这里自己编一个够用的：
// 纯文本，加 `{名字}` / `{0}` 这样的占位符，编出来的形状同 Lingui 的编译结果（字符串与 [名字] 的数组；
// 一律出数组，因为生产构建里没有编译器，@lingui/core 遇到字符串译文会当「没编译过」警告）。
// 复数、select 这类 ICU 语法不支持：这一条拒收并说明原因，那个 id 照常显示下一层的译文。

export type CompiledText = Messages[string]

const PLACEHOLDER = /^[A-Za-z_][A-Za-z0-9_]*$|^\d+$/

/** 编译失败（用了不支持的写法）抛 Error，message 是给人看的原因。 */
export function compileText(text: string): CompiledText {
  const parts: (string | [string])[] = []
  let literal = ''
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '}') throw new Error(t`多了一个右花括号`)
    if (char !== '{') {
      literal += char
      index += 1
      continue
    }
    const close = text.indexOf('}', index)
    const name = close === -1 ? '' : text.slice(index + 1, close)
    if (!PLACEHOLDER.test(name)) {
      const written = text.slice(index, close + 1 || undefined)
      throw new Error(t`不支持的占位符「${written}」，只认花括号里写名字或数字的占位符`)
    }
    if (literal) parts.push(literal)
    literal = ''
    parts.push([name])
    index = close + 1
  }
  if (literal) parts.push(literal)
  return parts as unknown as CompiledText
}

/** 一条译文是不是真有内容：空串、空数组算缺译。 */
export const hasText = (message: CompiledText | undefined): message is CompiledText =>
  message !== undefined && message !== '' && !(Array.isArray(message) && message.length === 0)
