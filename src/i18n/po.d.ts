// SPDX-License-Identifier: AGPL-3.0-only
// PO 文案目录由 @lingui/vite-plugin 在导入时编译成 { messages }（构建、开发服务器、单测都走这个插件）。
declare module '*.po' {
  import type { Messages } from '@lingui/core'
  export const messages: Messages
}

// 构建时从所有源语言目录抽出的分类索引（scripts/message-classes-plugin.ts）。
declare module 'virtual:message-classes' {
  export const tooltipIds: string[]
  export const newdataIds: string[]
  export const contexts: Record<string, string>
}

// 构建时从 @web3icons/common 抽出的币种全名表（scripts/asset-names-plugin.ts）：大写代码 → 全名。
declare module 'virtual:asset-names' {
  export const names: Record<string, string>
}
