// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { touchesUi } from './changed-scopes.mjs'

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
