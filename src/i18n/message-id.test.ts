// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { loadEnglishCatalog, loadSourceCatalog } from './builtin-catalogs'
import { messageId } from './message-id'

const zh = await loadSourceCatalog()

describe('消息 id', () => {
  it('源文算出来的 id 就是随包目录里的 id（拿源文当键的来源能对上）', async () => {
    // 这几条在 en.po 里没有上下文；「不延长」→ "Don't extend"
    const id = await messageId('不延长')
    const en = await loadEnglishCatalog()
    expect(zh[id]).toEqual(['不延长'])
    expect(en[id]).toEqual(["Don't extend"])
  })

  it('带上下文的算出来的 id 不同于不带的', async () => {
    const plain = await messageId('、')
    const withContext = await messageId('、', '列举')
    expect(plain).not.toBe(withContext)
    expect(zh[plain]).toBeDefined()
    expect(zh[withContext]).toBeDefined()
  })
})
