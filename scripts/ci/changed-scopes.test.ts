// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { affectedPackages, loadWorkspaceGraph, touchesUi } from './changed-scopes.mjs'

describe('PR 改没改界面', () => {
  it('只改文档、翻译、更新记录片段：没改界面', () => {
    expect(touchesUi(['docs/x.md', 'README.md', '.changes/unreleased/app-1.yaml'])).toBe(false)
    expect(touchesUi(['design/katana-console/project/components/x.html'])).toBe(false)
  })

  it('改了面板、图表包、浏览器测试或依赖：改了界面', () => {
    expect(touchesUi(['src/panels/a/A.tsx'])).toBe(true)
    expect(touchesUi(['packages/chart/src/view/x.ts'])).toBe(true)
    expect(touchesUi(['e2e/chart.spec.ts'])).toBe(true)
    expect(touchesUi(['pnpm-lock.yaml'])).toBe(true)
  })

  it('改了 CI 本身：浏览器测试要跑一遍，验证改动没把它弄坏', () => {
    expect(touchesUi(['.github/workflows/ci.yml'])).toBe(true)
    expect(touchesUi(['scripts/ci/annotate.sh'])).toBe(true)
  })

  it('e2e 入口与测试服务插件这类散在 scripts/ 下的文件：改了界面', () => {
    expect(touchesUi(['scripts/e2e.mjs'])).toBe(true)
    expect(touchesUi(['scripts/e2e-route.mjs'])).toBe(true)
    expect(touchesUi(['scripts/service-handoff-plugin.ts'])).toBe(true)
    expect(
      touchesUi(['scripts/app-version-define.ts', 'tsconfig.json', 'pnpm-workspace.yaml', 'lingui.config.ts']),
    ).toBe(true)
  })

  it('读不到改动列表：按改了界面算', () => {
    expect(touchesUi([])).toBe(true)
  })
})

describe('工作区依赖图受影响包闭包（E1）', () => {
  const graph = loadWorkspaceGraph()

  it('只改文档：受影响包为空且不触发根应用与脚本检查', () => {
    expect(affectedPackages(['docs/guide.md', 'README.md'], graph)).toEqual({
      all: false,
      packages: [],
      includeRoot: false,
      includeScripts: false,
    })
  })

  it('改底层包 chart 沿 workspace:* 传递命中 market、service、desktop 与根应用', () => {
    const scope = affectedPackages(['packages/chart/src/view/x.ts'], graph)
    expect(scope.all).toBe(false)
    expect(scope.includeRoot).toBe(true)
    expect(scope.includeScripts).toBe(false)
    expect(scope.packages).toEqual(['chart', 'desktop', 'market', 'service'])
  })

  it('改 ledger 沿 workspace:* 传递命中 execution、service、desktop', () => {
    const scope = affectedPackages(['packages/ledger/src/derive.ts'], graph)
    expect(scope.all).toBe(false)
    expect(scope.packages).toEqual(['desktop', 'execution', 'ledger', 'service'])
  })

  it('改无下游依赖的孤立包 options 仅命中自身与根应用', () => {
    const scope = affectedPackages(['packages/options/src/index.ts'], graph)
    expect(scope.all).toBe(false)
    expect(scope.includeRoot).toBe(true)
    expect(scope.packages).toEqual(['options'])
  })

  it('只改 src/ 仅命中根应用；只改普通脚本仅命中 scripts', () => {
    expect(affectedPackages(['src/panels/chart/ChartBody.tsx'], graph)).toEqual({
      all: false,
      packages: [],
      includeRoot: true,
      includeScripts: false,
    })
    expect(affectedPackages(['scripts/check-ratchet.mjs'], graph)).toEqual({
      all: false,
      packages: [],
      includeRoot: false,
      includeScripts: true,
    })
    expect(affectedPackages(['scripts/service-handoff-plugin.ts'], graph)).toEqual({
      all: false,
      packages: [],
      includeRoot: true,
      includeScripts: true,
    })
  })

  it('改全局配置、CI 工作流或改动列表为空时保守退回全量', () => {
    for (const files of [[], ['pnpm-lock.yaml'], ['tsconfig.json'], ['.github/workflows/ci.yml']]) {
      const scope = affectedPackages(files, graph)
      expect(scope.all).toBe(true)
      expect(scope.includeRoot).toBe(true)
      expect(scope.includeScripts).toBe(true)
      expect(scope.packages.length).toBe(graph.dirs.length)
    }
  })
})
