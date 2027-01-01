// SPDX-License-Identifier: AGPL-3.0-only
// 随应用打包的用户文档清单与扩展包登记表（#1462、#2058）：不引 Markdown 解析器，工作区路由与扩展同步只引这里，避免把 markdown-it 带进首屏。

const loaders = import.meta.glob<string>('../../../docs/user/*.md', { query: '?raw', import: 'default' })

const FIRST = 'getting-started'
export const docName = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length)

/** 打包的用户文档按需加载表。 */
export const helpDocLoaders = loaders

/** 目录页的顺序：上手在最前，其余按文件名。 */
export const HELP_DOCS: readonly string[] = Object.keys(loaders)
  .map(docName)
  .sort((a, b) => (a === FIRST ? -1 : b === FIRST ? 1 : a < b ? -1 : 1))

// 扩展包登记的帮助（#2058，决策记录 0055）：服务给的 Markdown 文本，由 workspace/follow-packs.ts 登记进来；文档名是 ext-<包>-<项>（地址只认小写字母数字与短横线）。
export type PackHelpDoc = { name: string; title: string; text: string; pack: string }
let packDocs: readonly PackHelpDoc[] = []
const packListeners = new Set<() => void>()
// 包名的长度放在前面：a-b/c 与 a/b-c 不会撞名（#2087 审阅 9）。
export const packHelpName = (pack: string, id: string): string =>
  `ext-${pack.length}-${pack}-${id}`.toLowerCase().replace(/[^a-z0-9-]/g, '-')
export function setPackHelpDocs(docs: readonly PackHelpDoc[]): void {
  packDocs = docs
  for (const listener of Array.from(packListeners)) listener()
}
export const packHelpDocs = (): readonly PackHelpDoc[] => packDocs
export function subscribePackHelp(listener: () => void): () => void {
  packListeners.add(listener)
  return () => {
    packListeners.delete(listener)
  }
}
/** 目录页列的全部文档名：应用自带的在前，扩展的在后。 */
export const allHelpDocs = (names: readonly PackHelpDoc[] = packDocs): readonly string[] => [
  ...HELP_DOCS,
  ...names.map((doc) => doc.name),
]

export const isHelpDoc = (name: string): boolean =>
  HELP_DOCS.includes(name) || packDocs.some((doc) => doc.name === name)
