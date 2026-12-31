// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  balanceSuiteArgs,
  hasExplicitE2ePaths,
  parseShardFlag,
  pickShardSpecs,
  routeE2eArgs,
} from './e2e-route.mjs'

describe('routeE2eArgs', () => {
  it('没有路径参数：两套都跑，参数原样（CI 分片）', () => {
    expect(routeE2eArgs([])).toEqual({ chart: [], panel: [], app: [] })
    expect(routeE2eArgs(['--shard=2/4', '--workers=2'])).toEqual({
      chart: ['--shard=2/4', '--workers=2'],
      panel: ['--shard=2/4', '--workers=2'],
      app: ['--shard=2/4', '--workers=2'],
    })
  })

  it('面板的 spec 路径：只跑面板组，其余参数跟着', () => {
    expect(routeE2eArgs(['e2e/chart-drawings.spec.ts', '--list'])).toEqual({
      chart: null,
      panel: ['e2e/chart-drawings.spec.ts', '--list'],
      app: null,
    })
  })

  it('整个应用组的 spec 路径：只跑整个应用组', () => {
    expect(routeE2eArgs(['e2e/settings-window.spec.ts:12', '--list'])).toEqual({
      chart: null,
      panel: null,
      app: ['e2e/settings-window.spec.ts:12', '--list'],
    })
  })

  it('整个 e2e 目录：两组都跑（现在没有混合 spec，#2135）', () => {
    expect(routeE2eArgs(['e2e'])).toEqual({ chart: null, panel: ['e2e'], app: ['e2e'] })
  })

  it('图表包的 spec 路径：只跑图表包，路径改成相对 packages/chart 的', () => {
    expect(routeE2eArgs(['packages/chart/e2e/drawings.spec.ts', '--list'])).toEqual({
      chart: ['e2e/drawings.spec.ts', '--list'],
      panel: null,
      app: null,
    })
  })

  it('两边的路径都有：各跑各的', () => {
    expect(routeE2eArgs(['e2e/a.spec.ts', '--grep=画线', 'packages/chart/e2e/b.spec.ts:12'])).toEqual({
      chart: ['--grep=画线', 'e2e/b.spec.ts:12'],
      panel: ['e2e/a.spec.ts', '--grep=画线'],
      app: null,
    })
  })

  it('目录与 ./ 前缀', () => {
    expect(routeE2eArgs(['./e2e/journeys', '--workers=1'])).toEqual({
      chart: null,
      panel: null,
      app: ['e2e/journeys', '--workers=1'],
    })
    expect(routeE2eArgs(['packages/chart/e2e/'])).toEqual({ chart: ['e2e/'], panel: null, app: null })
    // 整个图表包目录：不加文件过滤，跑图表包全部
    expect(routeE2eArgs(['packages/chart', '--list'])).toEqual({ chart: ['--list'], panel: null, app: null })
  })

  it('不像路径的位置参数（文件名片段、选项值）不分派', () => {
    expect(routeE2eArgs(['chart-drawings', '--grep', '画线'])).toEqual({
      chart: ['chart-drawings', '--grep', '画线'],
      panel: ['chart-drawings', '--grep', '画线'],
      app: ['chart-drawings', '--grep', '画线'],
    })
  })
})

describe('轮询分片均衡（#3737 E1）', () => {
  it('解析 --shard=i/n 与 --shard i/n 并保留其余参数', () => {
    expect(parseShardFlag(['--shard=3/8', '--workers=2'])).toEqual({
      index: 3,
      total: 8,
      rest: ['--workers=2'],
    })
    expect(parseShardFlag(['--workers=2', '--shard', '1/4'])).toEqual({
      index: 1,
      total: 4,
      rest: ['--workers=2'],
    })
    expect(parseShardFlag(['--workers=2'])).toBeNull()
    expect(parseShardFlag(['--shard=9/8'])).toBeNull()
  })

  it('8 片轮询划分：各片互不相交、并集 100% 覆盖，且 16 条 journeys 严格每片 2 条', () => {
    const journeys = Array.from({ length: 16 }, (_, i) => `e2e/journeys/j${String(i + 1).padStart(2, '0')}.spec.ts`)
    const others = Array.from({ length: 24 }, (_, i) => `e2e/case-${String(i + 1).padStart(2, '0')}.spec.ts`)
    const all = [...others, ...journeys]

    const seen = new Set()
    for (let shard = 1; shard <= 8; shard += 1) {
      const picked = pickShardSpecs(all, shard, 8)
      const journeyCount = picked.filter((item) => item.startsWith('e2e/journeys/')).length
      expect(journeyCount).toBe(2)
      for (const item of picked) {
        expect(seen.has(item)).toBe(false)
        seen.add(item)
      }
    }
    expect(seen.size).toBe(all.length)
  })

  it('balanceSuiteArgs：无显式路径时展开为 spec 列表；有显式路径时原样保留；空分片返回 null', () => {
    const specs = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts']
    expect(hasExplicitE2ePaths(['--shard=1/2'])).toBe(false)
    expect(hasExplicitE2ePaths(['e2e/a.spec.ts', '--shard=1/2'])).toBe(true)

    expect(balanceSuiteArgs(['--shard=1/2', '--workers=2'], specs, false)).toEqual([
      '--workers=2',
      'e2e/a.spec.ts',
      'e2e/c.spec.ts',
    ])
    expect(balanceSuiteArgs(['e2e/a.spec.ts', '--shard=1/2'], specs, true)).toEqual(['e2e/a.spec.ts', '--shard=1/2'])
    expect(balanceSuiteArgs(['--shard=4/4'], specs, false)).toBeNull()
  })
})
