// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite-plus'

// 文案的分类索引（#1506，规格 #1460 的三个翻译开关）：Lingui 编译后的目录只剩「id → 译文」，上下文（msgctxt）丢了，
// 运行时分不出哪些是「提示」「新建数据的名字」。这里在构建时读源语言的 .po，把带这两种上下文的条目算成 id，
// 作为虚拟模块 `virtual:message-classes` 交给应用（src/i18n/message-class.ts）。
// id 的算法同 src/i18n/message-id.ts（@lingui/message-utils 的 generateMessageId，6.9.0，2026-10-30 读自其源码）：
// sha256(源文 + U+001F + 上下文)，base64url 去掉填充取前 6 位；两边是否一致由 message-classes-plugin.test.ts 对着真实目录验证。

export const MESSAGE_CLASSES_MODULE = 'virtual:message-classes'
const RESOLVED = `\0${MESSAGE_CLASSES_MODULE}`
const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src')

/** src 下所有源语言目录：目录按面板拆成多份（#1320），每个 locales/zh-CN.po 都读。排好序，输出不随文件系统的顺序变。 */
export function sourcePoFiles(src: string = SRC): string[] {
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith(`${sep}locales${sep}zh-CN.po`))
    .sort()
    .map((path) => join(src, path))
}

/** 带这些上下文的文案归对应的类；其余（没有上下文、别的上下文）都是「界面」。上下文的名字是约定，写在 docs/contributing/i18n.md。 */
export const CLASS_CONTEXTS = { tooltip: 'tooltip', newdata: 'newdata' } as const

export interface MessageClassIds {
  readonly tooltip: string[]
  readonly newdata: string[]
  /** 所有带上下文的哈希 id → 上下文（翻译页导出 .po 时写 msgctxt，#1513）。 */
  readonly contexts: Record<string, string>
}

const messageId = (message: string, context: string): string =>
  createHash('sha256')
    .update(message + '\u001F' + context)
    .digest('base64url')
    .slice(0, 6)

/** PO 里一行引号字符串的内容（转义写法同 JSON 的子集：\" \\ \n \t）。 */
const unquote = (line: string): string => JSON.parse(line.slice(line.indexOf('"'))) as string

/** 从 PO 文本里找出带分类上下文的条目的 id。显式 id 的条目（js-lingui-explicit-id）不看上下文，由 id 的写法分类（message-class.ts）。 */
export function messageClassIds(po: string): MessageClassIds {
  const out: MessageClassIds = { tooltip: [], newdata: [], contexts: {} }
  for (const block of po.split(/\r?\n\r?\n/)) {
    if (block.includes('js-lingui-explicit-id')) continue
    let context: string | null = null
    let msgid: string | null = null
    let field: 'msgctxt' | 'msgid' | null = null
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('msgctxt ')) {
        field = 'msgctxt'
        context = unquote(line)
      } else if (line.startsWith('msgid ')) {
        field = 'msgid'
        msgid = unquote(line)
      } else if (line.startsWith('msgstr')) {
        field = null
      } else if (line.startsWith('"') && field === 'msgctxt') {
        context = (context ?? '') + unquote(line)
      } else if (line.startsWith('"') && field === 'msgid') {
        msgid = (msgid ?? '') + unquote(line)
      }
    }
    if (msgid === null || msgid === '') continue
    if (context) out.contexts[messageId(msgid, context)] = context
    if (context === CLASS_CONTEXTS.tooltip) out.tooltip.push(messageId(msgid, context))
    else if (context === CLASS_CONTEXTS.newdata) out.newdata.push(messageId(msgid, context))
  }
  return out
}

/** 几份目录各自抽出的分类索引合成一份。 */
export function mergeClassIds(parts: readonly MessageClassIds[]): MessageClassIds {
  return {
    tooltip: parts.flatMap((part) => part.tooltip),
    newdata: parts.flatMap((part) => part.newdata),
    contexts: Object.assign({}, ...parts.map((part) => part.contexts)) as Record<string, string>,
  }
}

export function messageClassesPlugin(): Plugin {
  return {
    name: 'katana:message-classes',
    resolveId: (id) => (id === MESSAGE_CLASSES_MODULE ? RESOLVED : null),
    load(id) {
      if (id !== RESOLVED) return null
      const files = sourcePoFiles()
      for (const file of files) this.addWatchFile(file)
      const ids = mergeClassIds(files.map((file) => messageClassIds(readFileSync(file, 'utf8'))))
      return `export const tooltipIds = ${JSON.stringify(ids.tooltip)}\nexport const newdataIds = ${JSON.stringify(ids.newdata)}\nexport const contexts = ${JSON.stringify(ids.contexts)}\n`
    },
  }
}
