// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import config from '../vite.config.ts'
import { catalog } from './decisions/catalog.mjs'
import { affectedTests, context } from './decisions/context.mjs'
import { examine, staged } from './decisions/guard.mjs'
import { initRepo, removeDir, run, tempDir, write } from './merge/repo-fixture.ts'

const repo = catalog()
const review = (text: string) => context(repo, text)

it('聚合门禁与快检、全量共用结构入口，不能另列清单漏掉 ADR（#3079）', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(scripts['lint:structure']).toContain('node scripts/decisions.mjs --guard')
  expect(scripts.test).toContain('pnpm lint:structure')
  expect(config).toMatchObject({
    run: {
      tasks: {
        'gate:all': { dependsOn: expect.arrayContaining(['g:structure']) },
        'g:structure': { command: 'pnpm lint:structure', cache: false },
      },
    },
  })
})

describe('决定不依赖提问用词或历史（#3075）', () => {
  it('没有票号也给出产品流程，不认识的任务不能静默结束', () => {
    const dir = tempDir('detached')
    try {
      initRepo(dir, { 'a.txt': 'a' })
      run(dir, 'checkout', '--detach')
      const out = execFileSync(process.execPath, ['scripts/decisions.mjs', '--start', '--worktree', dir], {
        encoding: 'utf8',
      })
      for (const title of repo.journeys.values()) expect(out).toContain(title)
      expect(out).toContain('未匹配')
    } finally {
      removeDir(dir)
    }
  })
  it('同一流程贯穿多个边界，不能截取长词的一部分切到另一个业务', () => {
    expect(review('止损调整后再看结果')).toContain('初始风险')
    expect(review('交易日志')).not.toMatch(/asOf|应用 0013/)
    expect(review('交易日志与日志、交易日')).toMatch(/asOf/)
    expect(review('交易日志与日志、交易日')).toContain('应用 0013')
    expect(review('J05')).toContain('应用 0041')
    expect(review('J11')).toContain('应用 0018')
    expect(review('修复 src/agent/ops.ts 的问题')).toContain('应用 0018')
  })
  it('新目录不能靠文件后缀、同名路径或嵌套的关键词混过检查', () => {
    for (const path of ['src/unowned/Panel.tsx', 'src/panels/new/orders.ts', 'packages/new/src/alerts.ts']) {
      expect(examine(path, 'export {}').errors.join()).toContain('未登记')
    }
  })
  it('通用入口通过实际 import、重新导出与动态加载找到跨层检查，不读注释', () => {
    const { dependencies } = examine(
      'src/shell/entry.ts',
      `import type { A } from '../agent/ops'
       export { b } from '@katanaview/alerts'
       const c = import('../panels/journal/trips-view')
       // import '@katanaview/chart'`,
    )
    const tests = affectedTests(dependencies)
    expect(tests).toContain('src/agent/gate.test.ts')
    expect(tests).toContain('packages/alerts/src/alerts.test.ts')
    expect(tests).toContain('packages/ledger/src/trips.test.ts')
    expect(dependencies.join()).not.toContain('chart')
  })
})

describe('可判定的违规必须报出决定和文件', () => {
  it('模拟行情只允许在测试夹具中使用，工作台也不能借用夹具', () => {
    const source = "import '@katanaview/market/sim'"
    expect(examine('src/connections/service/test-service.ts', source).errors).toEqual([])
    for (const code of [source, "import '../connections/service/test-service'"]) {
      expect(examine('src/shell/debug.ts', code).errors.join()).toContain('0009')
    }
  })
  it('增加用户流程却不接入开发检查时拒绝通过', () => {
    const changed = catalog(
      (file) => readFileSync(file, 'utf8') + (file === 'docs/product/journeys.md' ? '\n### J99 新流程\n' : ''),
    )
    expect(changed.errors.join()).toMatch(/未关联.*J99/)
  })
  it('索引有违规、工作树已改正仍然拦住，恢复索引才放行', () => {
    const dir = tempDir('staged')
    const file = 'src/agent/new.ts'
    const good = 'const text = "controller.panelAction()" // controller.setAgentGrant()'
    try {
      initRepo(dir, { [file]: good })
      write(dir, file, "controller?.['panelAction'](action)")
      run(dir, 'add', file)
      write(dir, file, good)
      expect(staged(dir).errors.join()).toMatch(/0018.*src\/agent\/new.ts:1.*panelAction/)
      write(dir, file, good + '\n')
      run(dir, 'add', file)
      expect(staged(dir).errors).toEqual([])
    } finally {
      removeDir(dir)
    }
  })
  it.each([
    ['packages/market/src/wire/foo.ts', '0020'],
    ['packages/script/src/foo.ts', '0036'],
    ['packages/alerts/src/foo.ts', '0041'],
    ['packages/attention/src/foo.ts', '0057'],
    ['packages/execution/src/foo.ts', '0029'],
    ['packages/ledger/src/foo.ts', '0029'],
  ])('纯边界 %s 拒绝 Node 和宿主全局，测试夹具除外', (file, id) => {
    for (const source of ["export * from 'node:fs'", "import('fs')", "globalThis['localStorage']"]) {
      expect(examine(file, source).errors.join()).toContain(id)
      expect(examine(file.replace('foo.ts', 'foo.test.ts'), source).errors).toEqual([])
    }
  })
})
