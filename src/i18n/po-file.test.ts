// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parsePo, serializePo } from './po-file'

const SAMPLE = `msgid ""
msgstr ""
"Language: fr\\n"
"PO-Revision-Date: 2026-10-31T00:00:00.000Z\\n"

#. js-lingui-explicit-id
msgid "study.rsi.title"
msgstr "RSI"

#, fuzzy
msgctxt "tooltip"
msgid ""
"第一行\\n"
"第二行 \\"引号\\""
msgstr "a"
"b"

#~ msgid "旧的"
#~ msgstr "old"

msgid "共 {n} 项"
msgid_plural "x"
msgstr[0] "a"
`

describe('.po 读写', () => {
  it('读出文件头、上下文、分行的字符串、注释、fuzzy 与复数；废弃条目跳过', () => {
    const file = parsePo(SAMPLE)
    expect(file.header).toMatchObject({ Language: 'fr', 'PO-Revision-Date': '2026-10-31T00:00:00.000Z' })
    expect(file.entries).toHaveLength(3)
    expect(file.entries[0]).toMatchObject({
      msgid: 'study.rsi.title',
      msgstr: 'RSI',
      comments: ['js-lingui-explicit-id'],
    })
    expect(file.entries[1]).toMatchObject({
      msgctxt: 'tooltip',
      msgid: '第一行\n第二行 "引号"',
      msgstr: 'ab',
      fuzzy: true,
    })
    expect(file.entries[2].plural).toBe(true)
  })

  it('标记按逗号拆开逐项比：fuzzy 和别的标记并列算，名字里带 fuzzy 的不算', () => {
    const flags = (line: string) => parsePo(`${line}\nmsgid "a"\nmsgstr "b"\n`).entries[0]?.fuzzy
    expect(flags('#, fuzzy, c-format')).toBe(true)
    expect(flags('#, c-format,fuzzy')).toBe(true)
    expect(flags('#, not-fuzzy')).toBe(false)
    expect(flags('#, c-format')).toBe(false)
  })

  it('写出再读回来一样（含换行、引号、反斜杠）', () => {
    const entries = [
      {
        msgid: 'a "b"\n\\c',
        msgctxt: '上下文',
        msgstr: '译文\t{n}',
        comments: ['id: Ab12cD'],
        fuzzy: false,
        plural: false,
      },
    ]
    const text = serializePo({ header: { Language: 'en' }, entries })
    expect(parsePo(text)).toEqual({ header: { Language: 'en' }, entries })
  })
})
