// SPDX-License-Identifier: AGPL-3.0-only
import { docHeadings } from '../../ui/Markdown'
import { helpAddress } from './help-address'

// 随应用打包的用户文档（#1462）：docs/user/*.md 在构建时各成一个单独的块，打开哪篇才取哪篇（import.meta.glob 不 eager），
// 取的是应用自己的静态文件，不走网络，离线也能看。没有加文档的清单：加一篇 .md 就进来，目录页自己列出。

const loaders = import.meta.glob<string>('../../../docs/user/*.md', { query: '?raw', import: 'default' })

const FIRST = 'getting-started'
const docName = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length)

/** 目录页的顺序：上手在最前，其余按文件名。 */
export const HELP_DOCS: readonly string[] = Object.keys(loaders)
  .map(docName)
  .sort((a, b) => (a === FIRST ? -1 : b === FIRST ? 1 : a < b ? -1 : 1))

export const isHelpDoc = (name: string): boolean => HELP_DOCS.includes(name)

export function loadHelpDoc(name: string): Promise<string> {
  const key = Object.keys(loaders).find((path) => docName(path) === name)
  return key ? loaders[key]() : Promise.reject(new Error(`没有这篇帮助文档：${name}`))
}

/** 文档的标题：第一个 # 标题；没有就用文件名。 */
export const helpTitle = (name: string, text: string): string =>
  docHeadings(text).find((heading) => heading.level === 1)?.text ?? name

/** 文档里的链接：`#锚点` 与 `x.md#锚点` 指到打包的文档就在面板里跳；指到别处（开发者文档、仓库文件）的只留文字。 */
export function resolveHelpLink(fromDoc: string, href: string): string | null {
  const hash = href.indexOf('#')
  const path = hash < 0 ? href : href.slice(0, hash)
  let anchor = ''
  try {
    anchor = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1))
  } catch {
    return null
  }
  const doc = path === '' ? fromDoc : (/^(?:\.\/)?([a-z0-9-]+)\.md$/.exec(path)?.[1] ?? null)
  return doc !== null && isHelpDoc(doc) ? helpAddress({ doc, anchor }) : null
}
