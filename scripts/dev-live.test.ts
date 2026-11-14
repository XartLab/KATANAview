// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { planUpdate } from './dev-live.mjs'

describe('dev:live 跟上 main 后怎么接上', () => {
  it('只动界面、图表、组件包、文档：交给开发服务器热更新', () => {
    expect(planUpdate(['src/panels/chart/ChartBody.tsx', 'packages/ui/src/primitives/button.tsx'])).toBe('hmr')
    expect(planUpdate(['packages/chart/src/view/chart.ts', 'design/tokens.json', 'docs/decisions.md'])).toBe('hmr')
    expect(planUpdate([])).toBe('hmr')
  })

  it('动了本机服务用到的包：只重启服务', () => {
    for (const name of ['service', 'market', 'execution', 'ledger', 'alerts'])
      expect(planUpdate(['src/ui/Button.tsx', `packages/${name}/src/index.ts`])).toBe('restart-service')
  })

  it('动了依赖或开发入口本身：重装并全部重启（比只重启服务优先）', () => {
    expect(planUpdate(['pnpm-lock.yaml'])).toBe('reinstall')
    expect(planUpdate(['packages/ui/package.json', 'packages/service/src/web.ts'])).toBe('reinstall')
    expect(planUpdate(['package.json'])).toBe('reinstall')
    expect(planUpdate(['pnpm-workspace.yaml'])).toBe('reinstall')
    expect(planUpdate(['scripts/dev-processes.mjs'])).toBe('reinstall')
  })
})
