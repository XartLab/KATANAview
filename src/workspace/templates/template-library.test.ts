// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  decodeTemplateFavorites,
  decodeTemplateRecents,
  featuredEntries,
  FEATURED_COUNT,
  forgetTemplate,
  libraryEntries,
  matchesText,
  matchedTools,
  MAX_TEMPLATE_MEMORY,
  queryLibrary,
  recordTemplateUse,
  toggleTemplateFavorite,
  type LibraryEntry,
  type LibraryMemory,
  type LibraryQuery,
} from './template-library'
import type { PanelKind } from '../../panels/catalog'
import { emptyConfig } from '../../panels/kit/config'
import type { PanelInstance, Settings } from '../../panels/kit/types'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_VERSION } from '../model'
import { templateGroupsFor, WORKSPACE_TEMPLATES } from './templates'
import { buildLayout } from '../workspace-spec'

// 模板库（#2723）的纯模型：搜索命中工具名、标签并集、四种排序、随机的种子、精选不含已收藏。

const NONE: LibraryMemory = { favorites: new Set(), recents: {} }
const query = (patch: Partial<LibraryQuery> = {}): LibraryQuery => ({
  text: '',
  tags: new Set(),
  sort: 'recommend',
  seed: 1,
  ...patch,
})
const ids = (list: readonly LibraryEntry[]) => list.map((entry) => entry.id)
const cn = libraryEntries('cn', [])

describe('模板库（#2723）', () => {
  it('列出全部内置模板，次序 = 按市场排过的分组次序、组内原序', () => {
    const expected = templateGroupsFor('cn').flatMap((group) =>
      WORKSPACE_TEMPLATES.filter((template) => template.group === group.id).map((template) => template.id),
    )
    expect(ids(cn)).toEqual(expected)
    // 加密工作区里交易所一组排最前。
    expect(libraryEntries('crypto', [])[0].group).toBe('crypto')
  })

  it('缩略图是真实分格：看板模板画看板的格子，格子都在单位正方形里，并写着工具名', () => {
    const review = cn.find((entry) => entry.id === 'cn-overview')!
    expect(review.cells.length).toBeGreaterThan(3)
    for (const cell of review.cells) {
      expect(cell.x).toBeGreaterThanOrEqual(0)
      expect(cell.y).toBeGreaterThanOrEqual(0)
      expect(cell.x + cell.width).toBeLessThanOrEqual(1 + 1e-9)
      expect(cell.y + cell.height).toBeLessThanOrEqual(1 + 1e-9)
    }
    expect(review.cells.every((cell) => cell.label !== '')).toBe(true)
    // 4 图：四格，各写「图表」。
    const four = cn.find((entry) => entry.id === 'crypto-4-charts')!
    expect(four.cells).toHaveLength(4)
    expect(four.cells.every((cell) => cell.label === '图表')).toBe(true)
  })

  it('搜索命中模板里的工具名：搜「龙虎榜」找得到名字里没有它、但看板里放了龙虎榜的模板', () => {
    const hits = queryLibrary(cn, query({ text: '龙虎榜' }), NONE)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((entry) => matchesText(entry, '龙虎榜'))).toBe(true)
    const byToolOnly = hits.filter((entry) => !entry.name.includes('龙虎榜') && !entry.description.includes('龙虎榜'))
    expect(byToolOnly.length).toBeGreaterThan(0)
  })

  it('搜索大小写不敏感，分组名也认；几个词都要命中', () => {
    expect(ids(queryLibrary(cn, query({ text: 'okx' }), NONE))).toEqual(
      ids(queryLibrary(cn, query({ text: 'OKX' }), NONE)),
    )
    expect(queryLibrary(cn, query({ text: '交易所' }), NONE).every((entry) => entry.group === 'crypto')).toBe(true)
    expect(queryLibrary(cn, query({ text: '图表 交易所' }), NONE).every((entry) => entry.group === 'crypto')).toBe(true)
    expect(queryLibrary(cn, query({ text: '没有这种模板xyz' }), NONE)).toEqual([])
  })

  it('标签多选取并集；「已收藏」按收藏集筛', () => {
    const pre = queryLibrary(cn, query({ tags: new Set(['live']) }), NONE)
    const crypto = queryLibrary(cn, query({ tags: new Set(['crypto']) }), NONE)
    const both = queryLibrary(cn, query({ tags: new Set(['live', 'crypto']) }), NONE)
    expect(pre.length).toBeGreaterThan(0)
    expect(crypto.length).toBeGreaterThan(0)
    expect(new Set(ids(both))).toEqual(new Set([...ids(pre), ...ids(crypto)]))
    const memory: LibraryMemory = { favorites: new Set(['crypto-kline', 'monitor']), recents: {} }
    expect(new Set(ids(queryLibrary(cn, query({ tags: new Set(['favorites']) }), memory)))).toEqual(
      new Set(['crypto-kline', 'monitor']),
    )
    expect(queryLibrary(cn, query({ tags: new Set(['favorites']) }), NONE)).toEqual([])
  })

  it('四种排序：推荐 = 原序；名称按拼音；最近用过新的在前、没用过的在后照推荐序；随机同种子稳定、换种子变', () => {
    expect(ids(queryLibrary(cn, query(), NONE))).toEqual(ids(cn))

    const byName = queryLibrary(cn, query({ sort: 'name' }), NONE).map((entry) => entry.name)
    const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })
    expect(byName).toEqual([...byName].sort((a, b) => collator.compare(a, b)))
    expect(byName).not.toEqual(cn.map((entry) => entry.name))

    const recents = { 'crypto-kline': 300, monitor: 100, 'cn-watch': 200 }
    const recent = ids(queryLibrary(cn, query({ sort: 'recent' }), { favorites: new Set(), recents }))
    expect(recent.slice(0, 3)).toEqual(['crypto-kline', 'cn-watch', 'monitor'])
    expect(recent.slice(3)).toEqual(ids(cn).filter((id) => !(id in recents)))
    // 倒过来：用过的里旧的在前，没用过的仍在最后。
    const reversed = ids(queryLibrary(cn, query({ sort: 'recent', reverse: true }), { favorites: new Set(), recents }))
    expect(reversed.slice(0, 3)).toEqual(['monitor', 'cn-watch', 'crypto-kline'])

    const first = ids(queryLibrary(cn, query({ sort: 'random', seed: 7 }), NONE))
    expect(ids(queryLibrary(cn, query({ sort: 'random', seed: 7 }), NONE))).toEqual(first)
    expect(ids(queryLibrary(cn, query({ sort: 'random', seed: 8 }), NONE))).not.toEqual(first)
    expect([...first].sort()).toEqual([...ids(cn)].sort())
    expect(first).not.toEqual(ids(cn))
  })

  it('工具数排序：多的在前', () => {
    const counts = queryLibrary(cn, query({ sort: 'tools' }), NONE).map((entry) => entry.tools.length)
    expect(counts).toEqual([...counts].sort((a, b) => b - a))
  })

  it('精选取推荐序前几个，去掉已收藏的，不编热度', () => {
    const featured = featuredEntries(cn, NONE)
    expect(ids(featured)).toEqual(ids(cn).slice(0, FEATURED_COUNT))
    const favorites = new Set([cn[0].id, cn[2].id])
    const picked = featuredEntries(cn, { favorites, recents: {} })
    expect(picked).toHaveLength(FEATURED_COUNT)
    expect(picked.some((entry) => favorites.has(entry.id))).toBe(false)
    expect(ids(picked)[0]).toBe(cn[1].id)
  })
})

describe('收藏与最近用过的存档', () => {
  it('收藏开关：新收藏的在最前，再点取消', () => {
    expect(toggleTemplateFavorite(['a'], 'b')).toEqual(['b', 'a'])
    expect(toggleTemplateFavorite(['b', 'a'], 'b')).toEqual(['a'])
  })

  it('读存档：形状不对的丢掉，去重，最多 200 份', () => {
    expect(decodeTemplateFavorites(['a', 'a', 3, '', 'b'])).toEqual(['a', 'b'])
    expect(decodeTemplateFavorites('x')).toEqual([])
    expect(decodeTemplateRecents({ a: 5, b: 'x', c: -1, d: Infinity })).toEqual({ a: 5 })
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`t${index}`, index + 1]))
    const kept = decodeTemplateRecents(many)
    expect(Object.keys(kept)).toHaveLength(MAX_TEMPLATE_MEMORY)
    expect(kept.t299).toBe(300)
    expect(kept.t0).toBeUndefined()
  })

  it('记一次使用、删掉我的模板时一起忘掉', () => {
    expect(recordTemplateUse({ a: 1 }, 'b', 9)).toEqual({ b: 9, a: 1 })
    expect(forgetTemplate({ favorites: ['m', 'a'], recents: { m: 2, a: 1 } }, 'm')).toEqual({
      favorites: ['a'],
      recents: { a: 1 },
    })
  })
})

describe('命中提示', () => {
  it('名字与说明没命中的词，列出它落在哪些工具上', () => {
    const hit = queryLibrary(cn, query({ text: '龙虎榜' }), NONE).find((entry) => !entry.name.includes('龙虎榜'))!
    expect(matchedTools(hit, '龙虎榜').every((tool) => tool.includes('龙虎榜'))).toBe(true)
    expect(matchedTools(hit, '龙虎榜').length).toBeGreaterThan(0)
    expect(matchedTools(hit, hit.name)).toEqual([])
  })
})

describe('我的模板里的面板与工具', () => {
  it('独立放着内置工具的分析面板（设置里的 tool）算成那份工具：搜得到工具名、工具数不跟别的分析面板合并、格子写工具名', () => {
    let n = 0
    const make = (kind: PanelKind, settings?: Settings): PanelInstance => {
      const config = emptyConfig()
      return {
        id: `w${n++}`,
        kind,
        symbol: null,
        group: null,
        config: { ...config, settings: { ...config.settings, ...settings } },
      }
    }
    const layout = buildLayout(
      {
        layout: {
          split: 'row',
          children: [
            { panels: [{ kind: 'analysis', tool: 'cn-dragon-tiger' }] },
            { panels: [{ kind: 'analysis', tool: 'cn-market-breadth' }] },
          ],
        },
      },
      make,
    )
    const base = emptyWorkspaceState()
    const workspace = { ...base.workspaces[0], layout }
    const saved = serializeWorkspaceState({
      version: WORKSPACE_VERSION,
      activeWorkspaceId: workspace.id,
      workspaces: [workspace],
    })
    const [mine] = libraryEntries('cn', [{ id: 'my-tools', name: '两张工具', workspace: saved }])
    expect(mine.mine).toBe(true)
    expect(mine.tools).toHaveLength(2)
    expect(mine.tools.some((tool) => tool.includes('龙虎榜'))).toBe(true)
    expect(mine.cells.map((cell) => cell.label).some((label) => label.includes('龙虎榜'))).toBe(true)
    expect(queryLibrary([mine], query({ text: '龙虎榜' }), NONE)).toHaveLength(1)
  })
})
