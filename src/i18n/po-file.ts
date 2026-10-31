// SPDX-License-Identifier: AGPL-3.0-only

// `.po` 文本的读写（#1513，翻译页的导入导出）。只认翻译页用得到的那部分：msgctxt、msgid、msgstr（可分行）、
// `#.` 给译者的注释、`#,` 标记（fuzzy）、`#~` 废弃条目；gettext 的复数形式（msgid_plural / msgstr[n]）标出来但不解读——
// 本应用的复数写在 ICU 里（`{n, plural, …}`）。出处：GNU gettext 手册「PO Files」一节（https://www.gnu.org/software/gettext/manual/html_node/PO-Files.html ，
// 2026-10-31 读），Lingui 的 `js-lingui-explicit-id` 约定见 @lingui/format-po（显式 id 的条目带这条注释，msgid 就是 id）。
// 为什么自己写而不引 pofile：生产构建里 pofile 只有这一页用，几十行的格式不值得多一个依赖。

export interface PoEntry {
  readonly msgid: string
  readonly msgctxt: string | null
  readonly msgstr: string
  /** `#.` 注释，一行一项。 */
  readonly comments: readonly string[]
  /** `#, fuzzy`：译者标了「待核对」。 */
  readonly fuzzy: boolean
  /** 带 msgid_plural：不支持的复数形式，导入时报问题。 */
  readonly plural: boolean
}

export interface PoFile {
  /** 文件头（msgid "" 那一条的 msgstr）解析成的键值，如 Language。 */
  readonly header: Readonly<Record<string, string>>
  readonly entries: readonly PoEntry[]
}

export const EXPLICIT_ID_COMMENT = 'js-lingui-explicit-id'

const UNESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' }

function unquote(line: string): string {
  const start = line.indexOf('"')
  const end = line.lastIndexOf('"')
  if (start === -1 || end <= start) return ''
  return line.slice(start + 1, end).replace(/\\(.)/g, (_, char: string) => UNESCAPES[char] ?? char)
}

function quote(text: string): string {
  return `"${text.replace(/[\\"\n\t\r]/g, (char) => (char === '\n' ? '\\n' : char === '\t' ? '\\t' : char === '\r' ? '\\r' : `\\${char}`))}"`
}

type Field = 'msgctxt' | 'msgid' | 'msgstr'

/** 读一份 .po 文本。坏行跳过，不抛错：导入预览会把读不出的条目当「没有」。 */
export function parsePo(text: string): PoFile {
  const entries: PoEntry[] = []
  let header: Record<string, string> = {}
  for (const block of text.replace(/^﻿/, '').split(/\r?\n[ \t]*(?:\r?\n[ \t]*)+/)) {
    let msgctxt: string | null = null
    let msgid: string | null = null
    let msgstr: string | null = null
    let field: Field | null = null
    let fuzzy = false
    let plural = false
    let obsolete = false
    const comments: string[] = []
    for (const raw of block.split(/\r?\n/)) {
      const line = raw.trim()
      if (line === '') continue
      if (line.startsWith('#~')) {
        obsolete = true
      } else if (line.startsWith('#.')) {
        comments.push(line.slice(2).trim())
      } else if (line.startsWith('#,')) {
        // `#, fuzzy, c-format` 这样逗号分隔的标记，逐项严格比较（`not-fuzzy` 之类不算）
        if (
          line
            .slice(2)
            .split(',')
            .some((flag) => flag.trim() === 'fuzzy')
        )
          fuzzy = true
      } else if (line.startsWith('#')) {
        // `#:` 来源、`# ` 译者自己的注释：不读
      } else if (line.startsWith('msgctxt')) {
        field = 'msgctxt'
        msgctxt = unquote(line)
      } else if (line.startsWith('msgid_plural')) {
        plural = true
        field = null
      } else if (line.startsWith('msgid')) {
        field = 'msgid'
        msgid = unquote(line)
      } else if (line.startsWith('msgstr')) {
        field = 'msgstr'
        if (line.startsWith('msgstr[')) {
          plural = true
          msgstr ??= ''
          field = null
        } else msgstr = unquote(line)
      } else if (line.startsWith('"')) {
        const piece = unquote(line)
        if (field === 'msgctxt') msgctxt = (msgctxt ?? '') + piece
        else if (field === 'msgid') msgid = (msgid ?? '') + piece
        else if (field === 'msgstr') msgstr = (msgstr ?? '') + piece
      }
    }
    if (obsolete || msgid === null || msgstr === null) continue
    if (msgid === '' && msgctxt === null) {
      header = Object.fromEntries(
        msgstr
          .split('\n')
          .map((item) => item.split(/:\s*(.*)/s))
          .filter((parts) => parts[0] !== '' && parts.length > 1)
          .map((parts) => [parts[0], parts[1] ?? '']),
      )
      continue
    }
    entries.push({ msgid, msgctxt, msgstr, comments, fuzzy, plural })
  }
  return { header, entries }
}

/** 写成 .po 文本：文件头在前，条目一条一块。 */
export function serializePo(file: PoFile): string {
  const lines = ['msgid ""', 'msgstr ""']
  for (const [key, value] of Object.entries(file.header)) lines.push(quote(`${key}: ${value}\n`))
  for (const entry of file.entries) {
    lines.push('')
    for (const comment of entry.comments) lines.push(`#. ${comment}`)
    if (entry.fuzzy) lines.push('#, fuzzy')
    if (entry.msgctxt !== null) lines.push(`msgctxt ${quote(entry.msgctxt)}`)
    lines.push(`msgid ${quote(entry.msgid)}`, `msgstr ${quote(entry.msgstr)}`)
  }
  return `${lines.join('\n')}\n`
}
