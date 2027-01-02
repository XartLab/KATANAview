// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { Layer } from '../../kit/types'
import { rowLayers, shelfGroups } from './indicator-shelves'

beforeAll(() => activateLocale('zh-CN'))

const mine = { id: 'm1', name: '我的 MACD 突破', script: "//@version=6\nstrategy('x')", language: 'pine' as const }
const prefs = { scripts: [mine], indicatorFavorites: [], indicatorRecents: [] }
const ids = (...args: Parameters<typeof shelfGroups>) => shelfGroups(...args).map((group) => group.id)

describe('选指标的名单', () => {
  it('「全部」一打开就有行，技术指标排最前，社区不列', () => {
    expect(ids('all', '', prefs)[0]).toBe('technical')
    expect(ids('all', '', prefs)).not.toContain('community')
  })

  it('搜索不管左边选着哪一类，指标、策略、自己的脚本一起搜', () => {
    expect(ids('patterns', 'macd', prefs)).toEqual(['scripts', 'all', 'strategies'])
  })

  it('自带策略只写中文名，用英文原名也搜得到', () => {
    const [group] = shelfGroups('all', 'supertrend strategy', prefs)
    expect(group?.rows[0]?.name).toBe('超级趋势策略')
  })

  it('自己的策略排在「策略」最前', () => {
    expect(shelfGroups('strategies', '', prefs)[0]?.rows[0]?.name).toBe(mine.name)
  })

  it('数图上有几个：脚本改过也还算它那一层', () => {
    const [row] = shelfGroups('strategies', '', prefs)[0]!.rows
    const layers = [
      { id: 'a', ref: 'pine', scriptId: 'm1', script: '旧的' },
      { id: 'b', ref: 'pine', scriptId: 'm2', script: mine.script },
    ] as Layer[]
    expect(rowLayers(row!, layers).map((layer) => layer.id)).toEqual(['a'])
  })
})
