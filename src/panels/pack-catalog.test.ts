// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { UserPage } from '../analysis/user-page'
import { catalogSettings } from './catalog-settings'
import { withUserPages } from './pack-catalog'

const page = (id: string, name: string, enabled: boolean): UserPage => ({
  id,
  enabled,
  definition: { name, template: 'table', dataset: 'cn.snapshot', columns: ['symbol'], filters: [] },
})

describe('目录里的自建页面（#2783）', () => {
  it('启用的单列一组，选了是设好这张页的分析组件；停用的不进目录', () => {
    const entries = withUserPages([], [page('pg-aaaa', '板块热度', true), page('pg-bbbb', '停着的', false)])
    expect(entries).toHaveLength(1)
    const group = entries[0]!
    if (group.type !== 'group') throw new Error('应是一组')
    expect(group.name).toBe('自建页面')
    expect(group.entries).toHaveLength(1)
    const item = group.entries[0]!
    if (item.type !== 'item') throw new Error('应是一项')
    expect(item.item).toMatchObject({ kind: 'analysis', name: '板块热度', tool: 'page:pg-aaaa' })
    expect(catalogSettings(item.item)).toMatchObject({ tool: 'page:pg-aaaa', definition: '' })
  })

  it('一张都没启用就不加这一组', () => {
    expect(withUserPages([], [page('pg-bbbb', '停着的', false)])).toEqual([])
  })
})
