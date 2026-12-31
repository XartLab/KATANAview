// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'

// 内置层的目录来源（#1320）：文案目录按面板拆成多份（lingui.config.ts），每个 src/panels/<面板>/locales/ 一份，其余在 src/i18n/locales。
// 运行时把同一种语言的所有份合成一份内置目录，再交给 catalogs.ts 的分层合并（用户 > 扩展包 > 内置 > 源文），分层与回退都不变。
// 用 Vite 的 import.meta.glob 收集（出处：Vite 文档「Glob Import」）。路径要写成相对本文件的（../ 就是 src/），不写以 / 开头的：
// 以 / 开头是相对开发服务器的 root，而 e2e 测试台的 root 是 e2e/harness，那样一份也收不到；收不到时代码里还带着中文源文，
// 界面照样显示中文，出错看不出来（#1320 的 e2e 就这样红过），所以下面收不到就抛错。

// 两种目录都在用到时才加载：源语言的文案本来就在代码里（描述符带 message），界面是中文且没改过翻译时用不到目录。
const sourceFiles = import.meta.glob<Messages>('../**/locales/zh-CN.po', { import: 'messages' })
const englishFiles = import.meta.glob<Messages>('../**/locales/en.po', { import: 'messages' })

/**
 * 把几份目录合成一份。路径排好序再合，结果不随文件系统的顺序变。
 * 同一个 id 出现在两份里，后面的盖前面的：源文相同则译文应该相同，不同的由 `pnpm lint:i18n`（scripts/check-i18n-catalogs.mjs）拦下，运行时不查。
 */
export function mergeCatalogFiles(files: Readonly<Record<string, Messages>>): Messages {
  const merged: Messages = {}
  for (const path of Object.keys(files).sort()) Object.assign(merged, files[path])
  return merged
}

if (Object.keys(sourceFiles).length === 0 || Object.keys(englishFiles).length === 0)
  throw new Error(
    '[i18n] import.meta.glob 没收到任何文案目录（src/**/locales/{zh-CN,en}.po）：检查 glob 的路径是不是相对 src/i18n 的',
  )

async function loadCatalog(files: Readonly<Record<string, () => Promise<Messages>>>): Promise<Messages> {
  const paths = Object.keys(files).sort()
  const loaded = await Promise.all(paths.map((path) => files[path]()))
  return mergeCatalogFiles(Object.fromEntries(paths.map((path, index) => [path, loaded[index]])))
}

/** 源语言（zh-CN）的内置目录：所有面板和其余目录合在一起。 */
export const loadSourceCatalog = (): Promise<Messages> => loadCatalog(sourceFiles)

/** 英文内置目录。 */
export const loadEnglishCatalog = (): Promise<Messages> => loadCatalog(englishFiles)
