// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import {
  QUICK_TEST_FILE_BUDGET,
  argChars,
  brokenListing,
  byName,
  QUICK_SLOW_SECONDS,
  chunkArgs,
  dropSlow,
  hubNotice,
  mainRemoteRef,
  nearTests,
  parseRemotes,
  pickQuickTests,
  planRun,
  pnpmCommand,
  readBudget,
  scansRepo,
  slowIncluded,
  toPosix,
} from './quick-related.mjs'

const tests = (dir: string, n: number) => Array.from({ length: n }, (_, i) => `${dir}/t${i}.test.ts`)

describe('test:quick 相关单测预算', () => {
  it('预算：默认 80；环境变量覆盖；0 = 不设；写错报错', () => {
    expect(QUICK_TEST_FILE_BUDGET).toBe(80)
    expect(readBudget({})).toBe(80)
    expect(readBudget({ TEST_QUICK_BUDGET: '' })).toBe(80)
    expect(readBudget({ TEST_QUICK_BUDGET: '30' })).toBe(30)
    expect(readBudget({ TEST_QUICK_BUDGET: '0' })).toBe(0)
    expect(() => readBudget({ TEST_QUICK_BUDGET: 'abc' })).toThrow('TEST_QUICK_BUDGET')
    expect(() => readBudget({ TEST_QUICK_BUDGET: '-1' })).toThrow('TEST_QUICK_BUDGET')
  })

  it('没超预算：照旧跑全部相关测试，不算部分', () => {
    const perFile = { 'src/a.ts': tests('src/x', 40), 'src/b.ts': [...tests('src/x', 10), 'src/y/b.test.ts'] }
    const pick = pickQuickTests(perFile, 100)
    expect(pick.partial).toBe(false)
    expect(pick.hubs).toEqual([])
    expect(pick.files).toHaveLength(41) // 两个文件的清单去重后合并
    expect(pick.total).toEqual(pick.files)
  })

  it('预算 0：不设预算，枢纽文件也全跑', () => {
    const pick = pickQuickTests({ 'packages/market/src/wire/dataset.ts': tests('src/x', 340) }, 0)
    expect(pick.partial).toBe(false)
    expect(pick.files).toHaveLength(340)
  })

  it('枢纽文件超预算：只跑同目录与同名测试；没超预算的改动文件照旧跑各自全部相关测试', () => {
    const hub = 'packages/market/src/wire/dataset.ts'
    const hubRelated = [
      ...tests('src/connections', 150),
      'packages/market/src/wire/dataset.test.ts', // 同目录
      'packages/market/src/wire/frames.test.ts', // 同目录
      'packages/market/test/dataset.test.ts', // 同名，在别的目录
    ]
    const normal = 'src/analysis/board.ts'
    const normalRelated = tests('src/analysis', 51)
    const pick = pickQuickTests({ [hub]: hubRelated, [normal]: normalRelated }, 100)
    expect(pick.partial).toBe(true)
    expect(pick.hubs).toEqual([{ file: hub, related: 153, kept: 3 }])
    expect(pick.total).toHaveLength(150 + 3 + 51)
    expect(pick.files).toHaveLength(3 + 51)
    expect(pick.files).toContain('packages/market/src/wire/dataset.test.ts')
    expect(pick.files).toContain('packages/market/test/dataset.test.ts')
    expect(pick.files).not.toContain('src/connections/t0.test.ts')
    expect(pick.files).toEqual(expect.arrayContaining(normalRelated))
  })

  it('刚好等于预算不算超', () => {
    expect(pickQuickTests({ 'src/a.ts': tests('src/x', 100) }, 100).partial).toBe(false)
    expect(pickQuickTests({ 'src/a.ts': tests('src/x', 101) }, 100).partial).toBe(true)
  })

  it('近旁测试：同目录或同名；不同目录且不同名的不算', () => {
    expect(
      nearTests('src/panels/journal/spec.tsx', [
        'src/panels/journal/Journal.test.tsx',
        'src/panels/ledger/spec.test.tsx',
        'src/shell/other.test.ts',
      ]),
    ).toEqual(['src/panels/journal/Journal.test.tsx', 'src/panels/ledger/spec.test.tsx'])
  })

  it('提示行写清枢纽文件、相关数、实际跑的数与全量在哪', () => {
    expect(hubNotice({ file: 'packages/market/src/wire/dataset.ts', related: 340, kept: 3 })).toBe(
      '改动碰到枢纽文件 packages/market/src/wire/dataset.ts（相关 340 个测试文件），只跑了它近旁的 3 个；全量留给 merge:batch 与 CI',
    )
  })
})

// CI 只有 Linux：Windows 的路径与启动方式在这里按输入覆盖（#2294）。
describe('test:quick 在两个平台上都要真查', () => {
  it('交给 vitest 的路径一律正斜杠（Windows 的反斜杠在它的模块图里一个都对不上）', () => {
    expect(toPosix(String.raw`E:\repo\scripts\a.test.ts`)).toBe('E:/repo/scripts/a.test.ts')
    expect(toPosix('/home/runner/repo/src/a.ts')).toBe('/home/runner/repo/src/a.ts')
  })

  it('列举自检：改动的测试文件没认出它自己就是坏了；e2e spec 这类 vitest 不收的不算', () => {
    const included = (f: string) => !f.startsWith('e2e/')
    expect(
      brokenListing(
        {
          'scripts/a.test.ts': [],
          'scripts/b.test.ts': ['scripts/b.test.ts'],
          'src/c.ts': [],
          'e2e/smoke.spec.ts': [],
        },
        included,
      ),
    ).toEqual(['scripts/a.test.ts'])
  })

  it('调 pnpm：只认文件名是 pnpm 的 npm_execpath，不经 shell；Windows 上拿不到就不猜', () => {
    const node = '/usr/bin/node'
    expect(pnpmCommand({ npm_execpath: String.raw`C:\pnpm\pnpm.exe` }, 'win32', node)).toEqual([
      String.raw`C:\pnpm\pnpm.exe`,
    ])
    expect(pnpmCommand({ npm_execpath: '/x/pnpm/bin/pnpm.cjs' }, 'linux', node)).toEqual([node, '/x/pnpm/bin/pnpm.cjs'])
    // pnpm 管理的 Node 里，npm 的路径也带 pnpm 字样：不能当成 pnpm。
    const npm = String.raw`C:\Users\u\pnpm\nodejs\22\node_modules\npm\bin\npm-cli.js`
    expect(pnpmCommand({ npm_execpath: npm }, 'win32', node)).toBeNull()
    expect(pnpmCommand({ npm_execpath: npm }, 'linux', node)).toEqual(['pnpm'])
    expect(pnpmCommand({ npm_execpath: String.raw`C:\pnpm\pnpm.cmd` }, 'win32', node)).toBeNull()
    expect(pnpmCommand({}, 'win32', node)).toBeNull()
    expect(pnpmCommand({}, 'darwin', node)).toEqual(['pnpm'])
  })

  it('文件参数按命令行长度分批：不丢、不重、每批不超上限；Windows 按 cmd.exe 的 8191 留余量', () => {
    expect(argChars('win32')).toBeLessThan(8191)
    expect(argChars('linux')).toBeGreaterThan(argChars('win32'))
    const files = Array.from({ length: 3000 }, (_, i) => `packages/market/src/wire/some-long-file-name-${i}.ts`)
    for (const platform of ['win32', 'linux']) {
      const max = argChars(platform)
      const chunks = chunkArgs(files, max)
      expect(chunks.length).toBeGreaterThan(1)
      expect(chunks.flat()).toEqual(files)
      for (const chunk of chunks) expect(chunk.join(' ').length).toBeLessThanOrEqual(max)
    }
    expect(chunkArgs([])).toEqual([])
  })

  it('基准按主干仓库的地址认远端，不认名字；认不出退回 origin', () => {
    const remotes = [
      { name: 'origin', url: 'https://git.example.com/mirror/KATANAview.git' },
      { name: 'xart', url: 'https://github.com/XartLab/KATANAview.git' },
    ]
    expect(mainRemoteRef(remotes)).toBe('xart/main')
    expect(mainRemoteRef([{ name: 'up', url: 'git@github.com:XartLab/KATANAview.git' }])).toBe('up/main')
    expect(mainRemoteRef([{ name: 'origin', url: 'https://example.com/fork.git' }])).toBe('origin/main')
    expect(mainRemoteRef([])).toBe('origin/main')
    expect(mainRemoteRef([{ name: 'up', url: 'https://github.com/XartLab/KATANAview/' }])).toBe('up/main')
  })

  it('git remote -v 只取拉取地址：推送地址另配时不算（<远端>/main 跟踪的是拉取那边）', () => {
    const text = [
      'origin\thttps://github.com/someone/KATANAview-fork.git (fetch)',
      'origin\thttps://github.com/XartLab/KATANAview.git (push)',
      'xart\thttps://github.com/XartLab/KATANAview.git (fetch) [blob:none]',
      'xart\thttps://github.com/XartLab/KATANAview.git (push)',
      '',
    ].join('\n')
    const remotes = parseRemotes(text)
    expect(remotes).toEqual([
      { name: 'origin', url: 'https://github.com/someone/KATANAview-fork.git' },
      { name: 'xart', url: 'https://github.com/XartLab/KATANAview.git' },
    ])
    expect(mainRemoteRef(remotes)).toBe('xart/main')
    expect(parseRemotes(text.replaceAll('\n', '\r\n'))).toHaveLength(2)
  })

  it('跑哪些：改动的测试文件不论预算都跑；认不出自己算坏；没单测引到的改动文件点名', () => {
    const hub = Array.from({ length: 5 }, (_, i) => `src/far/t${i}.test.ts`)
    const plan = planRun({
      related: {
        'src/wire/hub.ts': hub,
        'scripts/a.test.ts': [],
        'scripts/b.test.ts': ['scripts/b.test.ts'],
        'src/lonely.ts': [],
      },
      testFiles: ['scripts/a.test.ts', 'scripts/b.test.ts'],
      budget: 2,
    })
    expect(plan.partial).toBe(true)
    expect(plan.files).toContain('scripts/a.test.ts')
    expect(plan.files).toContain('scripts/b.test.ts')
    expect(plan.files.some((f) => f.startsWith('src/far/'))).toBe(false)
    expect(plan.broken).toEqual(['scripts/a.test.ts'])
    expect(plan.untested).toEqual(['scripts/a.test.ts', 'src/lonely.ts'])
    // 预算 0 = 不设预算：全跑。
    expect(planRun({ related: { 'src/wire/hub.ts': hub }, testFiles: [], budget: 0 }).files).toEqual(hub)
  })
})

it('下单检查台超预算也不削掉，改动引不到它的不跑', () => {
  const far = ['packages/a/x.test.ts', 'packages/b/y.test.ts', 'packages/c/z.test.ts']
  const picked = (related: string[]) => pickQuickTests({ 'packages/service/src/trading/ops.ts': related }, 2).files
  expect(picked([...far, 'scripts/order-model.test.ts'])).toEqual(['scripts/order-model.test.ts'])
  expect(picked(far)).toEqual([])
})

describe('test:quick 的慢测试', () => {
  const slow = new Set([
    'packages/service/src/trading/trading-process.test.ts',
    'src/panels/chart/trade/trade-bar-parity.test.ts',
  ])
  const related = {
    'src/connections/agent/agent-trust.ts': [
      'src/connections/agent/agent-trust.test.ts',
      'packages/service/src/trading/trading-process.test.ts',
    ],
    'src/panels/chart/trade/ChartTradeBar.tsx': [
      'src/panels/chart/trade/trade-bar-parity.test.ts',
      'src/panels/chart/x.test.ts',
    ],
  }

  it('不近旁的慢测试不跑，近旁的（同目录）照跑；被跳过的点名', () => {
    const plan = planRun({ related, testFiles: [], budget: 100, slow })
    expect(plan.files).toEqual([
      'src/connections/agent/agent-trust.test.ts',
      'src/panels/chart/trade/trade-bar-parity.test.ts',
      'src/panels/chart/x.test.ts',
    ])
    expect(plan.skippedSlow).toEqual(['packages/service/src/trading/trading-process.test.ts'])
  })

  it('改的就是慢测试本身：照跑，不算跳过', () => {
    const plan = planRun({
      related: {
        'packages/service/src/trading/trading-process.test.ts': [
          'packages/service/src/trading/trading-process.test.ts',
        ],
      },
      testFiles: ['packages/service/src/trading/trading-process.test.ts'],
      budget: 100,
      slow,
    })
    expect(plan.files).toEqual(['packages/service/src/trading/trading-process.test.ts'])
    expect(plan.skippedSlow).toEqual([])
  })

  it('跳过慢测试不改「没单测引到」与列举自检的结果', () => {
    const plan = planRun({
      related: { 'src/a.ts': ['packages/service/src/trading/trading-process.test.ts'], 'src/b.ts': [] },
      testFiles: [],
      budget: 100,
      slow,
    })
    expect(plan.untested).toEqual(['src/b.ts'])
    expect(plan.files).toEqual([])
    expect(plan.skippedSlow).toEqual(['packages/service/src/trading/trading-process.test.ts'])
  })

  it('不带慢测试清单：全跑；TEST_QUICK_SLOW=include 才把慢测试放回来', () => {
    expect(dropSlow(related, new Set()).dropped).toEqual([])
    expect(slowIncluded({})).toBe(false)
    expect(slowIncluded({ TEST_QUICK_SLOW: 'include' })).toBe(true)
    expect(slowIncluded({ TEST_QUICK_SLOW: '1' })).toBe(false)
  })

  it('清单里的文件都还在、都真有这么慢（不低于门限），删了或改名就红', () => {
    const list = JSON.parse(readFileSync('scripts/quick-slow-tests.json', 'utf8')) as { tests: Record<string, number> }
    const entries = Object.entries(list.tests)
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.filter(([file]) => !existsSync(file)).map(([file]) => file)).toEqual([])
    expect(entries.filter(([, seconds]) => seconds < QUICK_SLOW_SECONDS).map(([file]) => file)).toEqual([])
  })
})

describe('test:quick 扫仓库的测试（#3541）', () => {
  const read = (files: Record<string, string>) => (file: string) => files[file] ?? null
  const listed = ['scripts/a.test.ts', 'scripts/scan.test.ts']

  it('按源码认：自己扫、经测试辅助模块扫、建了临时目录又扫的都算', () => {
    const files = {
      'packages/service/src/site.test.ts': 'mkdtempSync(tmpdir()); readdirSync(here)',
      'scripts/check.test.ts': "import { run } from './check.mjs'",
      'scripts/check.mjs': "import { list } from './files.mjs'",
      'scripts/files.mjs': "execFileSync('git', ['ls-files'])",
      'src/i18n/names.test.ts': "import { all } from './test-untranslated.ts'",
      'src/i18n/test-untranslated.ts': "import.meta.glob('../**')",
    }
    for (const test of ['packages/service/src/site.test.ts', 'scripts/check.test.ts', 'src/i18n/names.test.ts'])
      expect(scansRepo(test, read(files)), test).toBe(true)
  })

  it('不扫的、经产品模块间接扫的、互相引用的辅助模块不算', () => {
    const files = {
      'src/a.test.ts': "import { a } from './a.ts'",
      'src/a.ts': 'readdirSync(dataDir)',
      'scripts/loop.test.ts': "import './x.mjs'",
      'scripts/x.mjs': "import './y.mjs'",
      'scripts/y.mjs': "import './x.mjs'",
    }
    expect(scansRepo('src/a.test.ts', read(files))).toBe(false)
    expect(scansRepo('scripts/loop.test.ts', read(files))).toBe(false)
  })

  it('仓库里现有的扫描测试认得出来', () => {
    const source = (file: string) => (existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : null)
    for (const test of [
      'packages/service/src/site.test.ts',
      'scripts/root-layout.test.ts',
      'src/styles/appearance.test.ts',
    ])
      expect(scansRepo(test, source), test).toBe(true)
  })

  it('有改动就跑，不占预算', () => {
    const plan = planRun({ related: {}, testFiles: [], budget: 1, always: listed })
    expect(plan.files).toEqual([...listed].sort(byName))
  })

  it('清单里的测试不挤掉相关测试的预算', () => {
    const related = { 'src/a.ts': ['src/a.test.ts', 'scripts/scan.test.ts'] }
    const plan = planRun({ related, testFiles: [], budget: 1, always: ['scripts/scan.test.ts'] })
    expect(plan.files).toEqual(['scripts/scan.test.ts', 'src/a.test.ts'])
    expect(plan.partial).toBe(false)
  })
})
