// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { loadEnglishCatalog, mergeCatalogFiles, loadSourceCatalog } from './builtin-catalogs'
import { messageId } from './message-id'

// 拆目录前（2026-11-01 的 main）zh-CN、en 各 2279 条。只许多不许少：有人删了文案目录或 glob 漏了一份，这里先红。
const MESSAGES_BEFORE_SPLIT = 2279

const sourceCatalog = await loadSourceCatalog()

describe('内置目录由按面板拆开的多份合成（#1320）', () => {
  it('合并：路径排序后依次合，同一个 id 后面的盖前面的', () => {
    const merged = mergeCatalogFiles({
      '/src/panels/b/locales/en.po': { a: 'B', c: 'C' },
      '/src/panels/a/locales/en.po': { a: 'A' },
    })
    expect(merged).toEqual({ a: 'B', c: 'C' })
  })

  it('源语言和英文的键数不少于拆分前，两边键集合一样', async () => {
    const english = await loadEnglishCatalog()
    expect(Object.keys(sourceCatalog).length).toBeGreaterThanOrEqual(MESSAGES_BEFORE_SPLIT)
    expect(Object.keys(english).length).toBeGreaterThanOrEqual(MESSAGES_BEFORE_SPLIT)
    expect(Object.keys(english).sort()).toEqual(Object.keys(sourceCatalog).sort())
  })

  it('面板目录里的文案进了合并结果：DOM 面板的一条在 src/panels/dom/locales，不在 src/i18n/locales', async () => {
    const id = await messageId('没有买单')
    expect(sourceCatalog[id]).toBeDefined()
    expect((await loadEnglishCatalog())[id]).toBeDefined()
  })
})
