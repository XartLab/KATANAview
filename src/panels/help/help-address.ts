// SPDX-License-Identifier: AGPL-3.0-only

// 帮助地址（#1462）：`help:<文档名>#<锚点>`，文档名是 docs/user/ 下的文件名（不带 .md），锚点是标题按 GitHub 规则生成的 slug
// （同 pnpm lint:docs 的 remark-validate-links，src/ui/Markdown.tsx 里用 github-slugger 生成）。
// 文档名为空是目录页；锚点可省。纯字符串规则，不带文档本身，工作区的控制器与面板都用它。

export type HelpTarget = { doc: string; anchor: string }

const SCHEME = 'help:'
const DOC_NAME = /^[a-z0-9-]*$/

export function parseHelpAddress(address: string): HelpTarget | null {
  if (!address.startsWith(SCHEME)) return null
  const rest = address.slice(SCHEME.length)
  const hash = rest.indexOf('#')
  const doc = hash < 0 ? rest : rest.slice(0, hash)
  const anchor = hash < 0 ? '' : rest.slice(hash + 1)
  return DOC_NAME.test(doc) ? { doc, anchor } : null
}

export const helpAddress = ({ doc, anchor }: HelpTarget): string => `${SCHEME}${doc}${anchor ? `#${anchor}` : ''}`
