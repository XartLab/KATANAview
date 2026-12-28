// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '../../i18n/i18n'
import { docHeadings } from '../../ui/Markdown'
import { helpAddress } from './help-address'

// 随应用打包的用户文档（#1462）：docs/user/*.md 在构建时各成一个单独的块，打开哪篇才取哪篇（import.meta.glob 不 eager），
// 取的是应用自己的静态文件，不走网络，离线也能看。没有加文档的清单：加一篇 .md 就进来，目录页自己列出（扩展包带的帮助另走 setPackHelpDocs）。

const loaders = import.meta.glob<string>('../../../docs/user/*.md', { query: '?raw', import: 'default' })

// 英文版放在 docs/user/en/ 下同名文件里，是节选，只有运行中心链过去的几节。界面不是中文时，要看的地方在节选里（不带锚点，或节选里有这个标题）
// 才用英文版，否则用中文全文：别处带中文锚点的链接不能落到节选顶上（#3327）。
const english = import.meta.glob<string>('../../../docs/user/en/*.md', { query: '?raw', import: 'default' })

const FIRST = 'getting-started'
const docName = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length)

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

export async function loadHelpDoc(name: string, anchor = ''): Promise<string> {
  const pack = packDocs.find((doc) => doc.name === name)
  if (pack) return pack.text
  const find = (docs: typeof loaders) => Object.keys(docs).find((path) => docName(path) === name)
  const excerpt = i18n.locale.startsWith('zh') ? undefined : find(english)
  if (excerpt) {
    const text = await english[excerpt]()
    if (!anchor || docHeadings(text).some((heading) => heading.anchor === anchor)) return text
  }
  const key = find(loaders)
  if (!key) throw new Error(`没有这篇帮助文档：${name}`)
  return loaders[key]()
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
