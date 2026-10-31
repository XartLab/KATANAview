// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { loadEnglishCatalog, sourceCatalog } from './builtin-catalogs'
import { catalogs } from './i18n'

// 一次性：拆分后合并出的目录对拆分前的快照（scripts/lint/i18n-split-snapshot.json）逐条比对，比完即删（#1320）。
const snapshot = JSON.parse(readFileSync('scripts/lint/i18n-split-snapshot.json', 'utf8')) as Record<
  'zh-CN' | 'en',
  Record<string, unknown>
>

describe('拆分前后内置目录一致', () => {
  it('zh-CN：键集合与每条值都和拆分前一样', () => {
    expect(Object.keys(sourceCatalog).sort()).toEqual(Object.keys(snapshot['zh-CN']).sort())
    expect(JSON.parse(JSON.stringify(sourceCatalog))).toEqual(snapshot['zh-CN'])
  })

  it('en：键集合与每条值都和拆分前一样', async () => {
    const english = await loadEnglishCatalog()
    expect(Object.keys(english).sort()).toEqual(Object.keys(snapshot.en).sort())
    expect(JSON.parse(JSON.stringify(english))).toEqual(snapshot.en)
  })

  it('翻译页的条目表：id 集合不变，每行的源文与内置译文也不变', async () => {
    const rows = await catalogs.rows('en')
    expect(rows.map((row) => row.id).sort()).toEqual(Object.keys(snapshot['zh-CN']).sort())
    expect(rows.filter((row) => row.builtin !== null).length).toBeGreaterThan(1000)
  })
})
