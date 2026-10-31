// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'

// 内置层的目录来源（#1320）：文案目录按面板拆成多份（lingui.config.ts），每个 src/panels/<面板>/locales/ 一份，其余在 src/i18n/locales。
// 运行时把同一种语言的所有份合成一份内置目录，再交给 catalogs.ts 的分层合并（用户 > 扩展包 > 内置 > 源文），分层与回退都不变。
// 用 Vite 的 import.meta.glob 收集（出处：Vite 文档「Glob Import」，路径以 / 开头 = 相对项目根）。

// 源语言随主包同步加载，第一次渲染前就有字；其它语言切过去时才加载。
const sourceFiles = import.meta.glob<Messages>('/src/**/locales/zh-CN.po', { import: 'messages', eager: true })
const englishFiles = import.meta.glob<Messages>('/src/**/locales/en.po', { import: 'messages' })

/**
 * 把几份目录合成一份。路径排好序再合，结果不随文件系统的顺序变。
 * 同一个 id 出现在两份里，后面的盖前面的：源文相同则译文应该相同，不同的由 `pnpm lint:i18n`（scripts/check-i18n-catalogs.mjs）拦下，运行时不查。
 */
export function mergeCatalogFiles(files: Readonly<Record<string, Messages>>): Messages {
  const merged: Messages = {}
  for (const path of Object.keys(files).sort()) Object.assign(merged, files[path])
  return merged
}

/** 源语言（zh-CN）的内置目录：所有面板和其余目录合在一起。 */
export const sourceCatalog: Messages = mergeCatalogFiles(sourceFiles)

/** 英文内置目录：把所有份都加载进来再合并。 */
export async function loadEnglishCatalog(): Promise<Messages> {
  const paths = Object.keys(englishFiles).sort()
  const loaded = await Promise.all(paths.map((path) => englishFiles[path]()))
  return mergeCatalogFiles(Object.fromEntries(paths.map((path, index) => [path, loaded[index]])))
}
