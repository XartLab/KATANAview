// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { routeE2eArgs } from './e2e-route.mjs'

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
    expect(routeE2eArgs(['e2e/training.spec.ts:12', '--list'])).toEqual({
      chart: null,
      panel: null,
      app: ['e2e/training.spec.ts:12', '--list'],
    })
  })

  it('混合 spec（带面板测试台 describe）与整个 e2e 目录：两组都跑', () => {
    expect(routeE2eArgs(['e2e/a11y-regression.spec.ts'])).toEqual({
      chart: null,
      panel: ['e2e/a11y-regression.spec.ts'],
      app: ['e2e/a11y-regression.spec.ts'],
    })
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
