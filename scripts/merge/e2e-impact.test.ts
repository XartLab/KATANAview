// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { E2E_LIMIT, selectE2e } from './e2e-impact.mjs'

const specs = [
  'e2e/watchlist.spec.ts',
  'e2e/watchlist-order.spec.ts',
  'e2e/tape.spec.ts',
  'e2e/main-menu.spec.ts',
  'e2e/language.spec.ts',
  'e2e/first-screen.spec.ts',
  'e2e/settings-dock.spec.ts',
  'e2e/chart-a.spec.ts',
]

describe('selectE2e', () => {
  it('{panel} 通配：一条规则按面板名换成对应的 spec', () => {
    const table = { 'src/panels/{panel}/**': ['e2e/{panel}*.spec.ts'] }
    expect(selectE2e({ changed: ['src/panels/watchlist/Row.tsx'], table, specs }).files).toEqual([
      'e2e/watchlist-order.spec.ts',
      'e2e/watchlist.spec.ts',
    ])
    expect(selectE2e({ changed: ['src/panels/tape/a.ts'], table, specs }).files).toEqual(['e2e/tape.spec.ts'])
  })

  it('多条规则命中同一个 spec 只出现一次；PR 自己改的 spec 单列，不重复进 mapped', () => {
    const table = {
      'src/shell/**': ['e2e/main-menu.spec.ts', 'e2e/settings-*.spec.ts'],
      'src/*.tsx': ['e2e/main-menu.spec.ts'],
    }
    const r = selectE2e({
      changed: ['src/shell/A.tsx', 'src/shell/B.tsx', 'src/x.tsx', 'e2e/settings-dock.spec.ts'],
      table,
      specs,
    })
    expect(r.own).toEqual(['e2e/settings-dock.spec.ts'])
    expect(r.mapped).toEqual(['e2e/main-menu.spec.ts'])
    expect(r.files).toEqual(['e2e/settings-dock.spec.ts', 'e2e/main-menu.spec.ts'])
    expect(r.truncated).toBe(false)
  })

  it('超过上限：填到上限，次序是 PR 改的 → 冒烟集 → 命中的按规则具体程度；砍掉的列出来', () => {
    const many = Array.from({ length: E2E_LIMIT + 1 }, (_, i) => `e2e/chart-${i}.spec.ts`)
    const table = { '*smoke*': ['e2e/first-screen.spec.ts'], 'src/panels/chart/**': ['e2e/chart-*.spec.ts'] }
    const r = selectE2e({
      changed: ['src/panels/chart/a.ts', 'e2e/language.spec.ts'],
      table,
      specs: [...specs, ...many],
    })
    expect(r.truncated).toBe(true)
    expect(r.files).toHaveLength(E2E_LIMIT)
    expect(r.files.slice(0, 2)).toEqual(['e2e/language.spec.ts', 'e2e/first-screen.spec.ts'])
    expect(r.matched).toBe(E2E_LIMIT + 2)
    expect(r.cut).toHaveLength(4) // 27 个 chart 命中（含 specs 里的 chart-a），名额 = 25 - 1（PR 改的）- 1（冒烟集）= 23
    // 刚好到上限不砍
    const ok = selectE2e({
      changed: ['src/panels/chart/a.ts'],
      table,
      specs: [...specs, ...many.slice(0, E2E_LIMIT - 1)],
    })
    expect(ok.truncated).toBe(false)
    expect(ok.files).toHaveLength(E2E_LIMIT)
  })

  it('超过上限时更具体的规则命中的 spec 留下：前缀长的先，一样长的匹配少的 glob 先', () => {
    const wide = Array.from({ length: E2E_LIMIT }, (_, i) => `e2e/wide-${i}.spec.ts`)
    const table = {
      'src/**': ['e2e/wide-*.spec.ts'],
      'src/shell/**': ['e2e/main-menu.spec.ts'],
      'src/shell/menu/**': ['e2e/language.spec.ts'],
    }
    const r = selectE2e({ changed: ['src/shell/menu/A.tsx'], table, specs: [...specs, ...wide] })
    expect(r.files).toHaveLength(E2E_LIMIT)
    expect(r.files.slice(0, 2)).toEqual(['e2e/language.spec.ts', 'e2e/main-menu.spec.ts'])
    expect(r.cut.length).toBeGreaterThan(0)
    expect(r.cut.every((f) => f.startsWith('e2e/wide-'))).toBe(true)
    // 前缀一样长：glob 匹配到的 spec 少的先
    const t2 = { 'src/a/**': ['e2e/wide-*.spec.ts', 'e2e/tape.spec.ts'] }
    const r2 = selectE2e({ changed: ['src/a/x.ts'], table: t2, specs: [...specs, ...wide], limit: 3 })
    expect(r2.files[0]).toBe('e2e/tape.spec.ts')
    // 前缀一样长、glob 大小也一样：被不同规则命中得多的先
    const t3 = { 'src/a/**': ['e2e/wide-*.spec.ts', 'e2e/tape.spec.ts'], 'src/a/x.ts': ['e2e/wide-7.spec.ts'] }
    const r3 = selectE2e({ changed: ['src/a/x.ts'], table: t3, specs: [...specs, ...wide], limit: 2 })
    expect(r3.files[0]).toBe('e2e/wide-7.spec.ts')
  })

  it('不存在的 spec 过滤掉：表里写了没有的、PR 删掉的 spec 都不出现', () => {
    const table = {
      'src/ui/**': ['e2e/gone.spec.ts', 'e2e/tape.spec.ts'],
      'src/x/**': ['*smoke*'],
      '*smoke*': ['e2e/gone2.spec.ts'],
    }
    const r = selectE2e({ changed: ['src/ui/a.ts', 'e2e/deleted.spec.ts', 'src/x/a.ts'], table, specs })
    expect(r.files).toEqual(['e2e/tape.spec.ts'])
  })

  it('没有命中就什么都不挑', () => {
    expect(selectE2e({ changed: ['README.md'], table: { 'src/**': ['e2e/tape.spec.ts'] }, specs }).files).toEqual([])
  })
})

describe('e2e/impact.json', () => {
  const table = JSON.parse(readFileSync('e2e/impact.json', 'utf8')) as Record<string, string[]>
  const real = execFileSync('git', ['ls-files', '--', 'e2e'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /^e2e\/.+\.spec\.ts$/.test(f))

  it('票里写死的例子：src/shell/AgentRow.tsx 含 main-menu，面板 chart/watchlist 能通配', () => {
    expect(selectE2e({ changed: ['src/shell/AgentRow.tsx'], table, specs: real }).files).toContain(
      'e2e/main-menu.spec.ts',
    )
    expect(selectE2e({ changed: ['src/panels/watchlist/x.ts'], table, specs: real }).files).toContain(
      'e2e/watchlist.spec.ts',
    )
  })

  it('每条规则至少挑得出一个现有的 spec（防表里留死规则）', () => {
    for (const [glob] of Object.entries(table)) {
      if (glob === '*smoke*') continue
      const probe = glob.replace(/^=/, '').replace('{panel}', 'watchlist').replace('**', 'x').replace(/\*/g, 'x')
      const r = selectE2e({
        changed: [probe],
        table: { '*smoke*': table['*smoke*'], [glob]: table[glob] },
        specs: real,
        limit: Infinity,
      })
      expect(r.files, glob).not.toHaveLength(0)
    }
  })

  // #1320：文案目录按面板拆开后，每个面板目录下都有 locales/*.po，它们匹配 `src/panels/{panel}/**`，一次挑出 150 个 spec，
  // 填名额时语言 spec 因为规则最不具体被砍掉。`=` 开头的独占规则让 .po 只触发语言相关的 spec。
  it('文案目录拆分那个 PR 的改动：语言 spec 都在，面板自己的 spec 不出现，也不超上限', () => {
    const panels = execFileSync('git', ['ls-files', '--', 'src/panels'], { encoding: 'utf8' })
      .split('\n')
      .filter((f) => /^src\/panels\/[^/]+\/locales\/[^/]+\.po$/.test(f))
    expect(panels.length).toBeGreaterThanOrEqual(70)
    const changed = [
      ...panels,
      'src/i18n/locales/en.po',
      'src/i18n/locales/zh-CN.po',
      'src/i18n/builtin-catalogs.ts',
      'src/i18n/builtin-catalogs.test.ts',
      'package.json',
    ]
    const r = selectE2e({ changed, table, specs: real })
    const language = real.filter((f) => /^e2e\/(language.*|translate-toggles|translations-page)\.spec\.ts$/.test(f))
    expect(language.length).toBeGreaterThanOrEqual(5)
    for (const f of language) expect(r.files, f).toContain(f)
    expect(r.truncated).toBe(false)
    expect(r.files).not.toContain('e2e/trade-tables.spec.ts')
    expect(r.files).not.toContain('e2e/order-ticket.spec.ts')
    expect(r.files.length).toBeLessThanOrEqual(E2E_LIMIT)
  })

  it('面板目录下的 .po 单独改：只挑语言相关的 spec', () => {
    const r = selectE2e({ changed: ['src/panels/watchlist/locales/en.po'], table, specs: real })
    expect(r.files.every((f) => /^e2e\/(language|translate-toggles|translations-page)/.test(f))).toBe(true)
    expect(r.files).toContain('e2e/language.spec.ts')
    // 同一批里的面板代码改动照旧触发那个面板的 spec
    const both = selectE2e({
      changed: ['src/panels/watchlist/locales/en.po', 'src/panels/watchlist/Row.tsx'],
      table,
      specs: real,
    })
    expect(both.files).toContain('e2e/watchlist.spec.ts')
  })

  it('冒烟集的每一项都存在', () => {
    for (const f of table['*smoke*']) expect(real, f).toContain(f)
  })
})
