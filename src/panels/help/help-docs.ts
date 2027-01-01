// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '../../i18n/i18n'
import { docHeadings } from '../../ui/Markdown'
import { helpAddress } from './help-address'
import {
  allHelpDocs,
  docName,
  HELP_DOCS,
  helpDocLoaders,
  isHelpDoc,
  packHelpDocs,
  packHelpName,
  setPackHelpDocs,
  subscribePackHelp,
  type PackHelpDoc,
} from './help-registry'

export {
  allHelpDocs,
  HELP_DOCS,
  isHelpDoc,
  packHelpDocs,
  packHelpName,
  setPackHelpDocs,
  subscribePackHelp,
  type PackHelpDoc,
}

// 英文版放在 docs/user/en/ 下同名文件里，是节选，只有运行中心链过去的几节。界面不是中文时，要看的地方在节选里（不带锚点，或节选里有这个标题）
// 才用英文版，否则用中文全文：别处带中文锚点的链接不能落到节选顶上（#3327）。
const english = import.meta.glob<string>('../../../docs/user/en/*.md', { query: '?raw', import: 'default' })

export async function loadHelpDoc(name: string, anchor = ''): Promise<string> {
  const pack = packHelpDocs().find((doc) => doc.name === name)
  if (pack) return pack.text
  const find = (docs: typeof helpDocLoaders) => Object.keys(docs).find((path) => docName(path) === name)
  const excerpt = i18n.locale.startsWith('zh') ? undefined : find(english)
  if (excerpt) {
    const text = await english[excerpt]()
    if (!anchor || docHeadings(text).some((heading) => heading.anchor === anchor)) return text
  }
  const key = find(helpDocLoaders)
  if (!key) throw new Error(`没有这篇帮助文档：${name}`)
  return helpDocLoaders[key]()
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
