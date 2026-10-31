// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { messageClassIds } from './message-classes-plugin.ts'

const PO = `msgid ""
msgstr ""

#: a.ts
msgctxt "tooltip"
msgid "悬停说明"
msgstr "悬停说明"

#: a.ts
msgctxt "newdata"
msgid ""
"工作区 "
"{n}"
msgstr "工作区 {n}"

#: a.ts
msgctxt "列举"
msgid "、"
msgstr "、"

#. js-lingui-explicit-id
msgctxt "tooltip"
msgid "study.rsi.description"
msgstr "说明"
`

describe('文案分类索引', () => {
  it('按上下文把条目归到提示与新建数据的名字，别的上下文和显式 id 不算', () => {
    const ids = messageClassIds(PO)
    expect(ids.tooltip).toHaveLength(1)
    expect(ids.newdata).toHaveLength(1)
  })

  it('id 的算法同运行时（对着真实目录：带 tooltip 或 newdata 上下文的条目在目录里）', async () => {
    const { messages } = await import('../src/i18n/locales/zh-CN.po')
    const ids = messageClassIds(readFileSync(new URL('../src/i18n/locales/zh-CN.po', import.meta.url), 'utf8'))
    for (const id of [...ids.tooltip, ...ids.newdata]) expect(messages[id]).toBeDefined()
  })
})
