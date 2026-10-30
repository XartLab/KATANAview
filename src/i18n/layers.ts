// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'
import { compileText, hasText } from './compile'

// 语言目录的分层合并（#1461，规格 #1460）。从高到低：用户覆盖 > 扩展包 > 内置语言 > zh-CN 源文。
// 逐条回退：每个 id 取最高那层里「有内容」的那一条；某层缺它（或留空）就看下一层，不是整层换掉。
// 纯函数，不碰全局的 i18n 实例，便于单测。

export type LayerName = 'user' | 'pack' | 'builtin' | 'source'

/** 合并结果：messages 交给 Lingui；origins 记每个 id 的译文来自哪一层（检查模式要显示，#1459 之后的票用）。 */
export interface MergedCatalog {
  readonly messages: Messages
  readonly origins: Readonly<Record<string, LayerName>>
}

export interface Layers {
  /** 用户层：id → 纯文本，要编译。 */
  readonly user: Readonly<Record<string, string>>
  /** 扩展包层：id → 纯文本，要编译。 */
  readonly pack: Readonly<Record<string, string>>
  /** 内置语言：构建时已编译。 */
  readonly builtin: Messages
  /** 源文：zh-CN 的目录，构建时已编译。 */
  readonly source: Messages
}

export interface CatalogProblem {
  readonly layer: 'user' | 'pack'
  readonly id: string
  readonly reason: string
}

/** 把四层合成一份目录；某条纯文本编不了（用了不支持的写法）就跳过它并记进 problems，下面的层照常补上。 */
export function mergeLayers(layers: Layers): { catalog: MergedCatalog; problems: CatalogProblem[] } {
  // 没有原型的对象：id 来自用户和扩展包，叫 __proto__、constructor 也只是个普通的键。
  const messages: Messages = Object.create(null) as Messages
  const origins: Record<string, LayerName> = Object.create(null) as Record<string, LayerName>
  const problems: CatalogProblem[] = []
  const put = (layer: LayerName, id: string, message: Messages[string]) => {
    if (!hasText(message) || hasText(messages[id])) return
    messages[id] = message
    origins[id] = layer
  }
  for (const layer of ['user', 'pack'] as const) {
    for (const [id, text] of Object.entries(layers[layer])) {
      try {
        put(layer, id, compileText(text))
      } catch (error) {
        problems.push({ layer, id, reason: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  for (const layer of ['builtin', 'source'] as const) {
    for (const [id, message] of Object.entries(layers[layer])) put(layer, id, message)
  }
  return { catalog: { messages, origins }, problems }
}
