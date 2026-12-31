// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { mergeClassIds, messageClassIds, sourcePoFiles } from './message-classes-plugin.ts'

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

  it('id 的算法同运行时（对着真实目录：带 tooltip 或 newdata 上下文的条目在合并后的内置目录里）', async () => {
    const { loadSourceCatalog } = await import('../src/i18n/builtin-catalogs.ts')
    const sourceCatalog = await loadSourceCatalog()
    const ids = mergeClassIds(sourcePoFiles().map((file) => messageClassIds(readFileSync(file, 'utf8'))))
    expect(ids.tooltip.length).toBeGreaterThan(0)
    for (const id of [...ids.tooltip, ...ids.newdata]) expect(sourceCatalog[id]).toBeDefined()
  })

  it('目录按面板拆成多份：src/panels/<面板>/locales 和 src/i18n/locales 里的源语言目录都读到', () => {
    const files = sourcePoFiles().map((file) => file.replaceAll('\\', '/'))
    expect(files.some((file) => file.endsWith('/src/i18n/locales/zh-CN.po'))).toBe(true)
    expect(files.some((file) => file.endsWith('/src/panels/dom/locales/zh-CN.po'))).toBe(true)
  })

  it('几份分类索引合成一份', () => {
    const a = messageClassIds(PO)
    const b = messageClassIds(PO.replace('悬停说明', '另一处说明'))
    const merged = mergeClassIds([a, b])
    expect(merged.tooltip).toHaveLength(2)
    expect(merged.newdata).toHaveLength(2)
    expect(Object.keys(merged.contexts).length).toBeGreaterThanOrEqual(3)
  })
})
