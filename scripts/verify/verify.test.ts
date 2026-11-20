// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planBrowsers } from './browsers.mjs'
import { removeCreatedDirs } from './cleanup.mjs'
import { missingDirs } from './common.mjs'
import { findJourney } from './drive.mjs'
import { commentBody } from './evidence.mjs'
import { buildReport, parseFrontmatter, parseParityRows } from './map.mjs'

const browsers = [
  { name: 'chromium', revision: '1194' },
  { name: 'chromium-headless-shell', revision: '1194' },
]
const tree = (...paths: string[]) => ({
  listDir: () => ['chromium-1243', 'chromium_headless_shell-1243'],
  has: (path: string) => paths.includes(path),
})

describe('pnpm verify doctor：浏览器版本', () => {
  it('要的版本在，不建软链', () => {
    const plan = planBrowsers({
      browsers,
      root: '/b',
      ...tree('/b/chromium-1194/chrome-linux/chrome', '/b/chromium_headless_shell-1194/chrome-linux/headless_shell'),
    })
    expect(plan.every((entry) => entry.present && entry.link === null)).toBe(true)
  })

  it('要 1194、装的是 1243：把目录软链到已装的那一版，可执行文件名对得上才链', () => {
    const plan = planBrowsers({
      browsers,
      root: '/b',
      ...tree(
        '/b/chromium-1243/chrome-linux64/chrome',
        '/b/chromium_headless_shell-1243/chrome-headless-shell-linux64/headless_shell',
      ),
    })
    expect(plan.map((entry) => entry.link)).toEqual([
      { from: '/b/chromium-1243/chrome-linux64', to: '/b/chromium-1194/chrome-linux', other: '1243' },
      {
        from: '/b/chromium_headless_shell-1243/chrome-headless-shell-linux64',
        to: '/b/chromium_headless_shell-1194/chrome-linux',
        other: '1243',
      },
    ])
  })

  it('别的版本里没有可用的可执行文件：不给软链', () => {
    const plan = planBrowsers({ browsers, root: '/b', ...tree() })
    expect(plan.map((entry) => entry.link)).toEqual([null, null])
  })
})

describe('pnpm verify map', () => {
  const rows = parseParityRows(
    'fupanba',
    [
      '## 1. 看盘',
      '| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      '| Z07 | 连板梯队 | 说明 | 有 | 做了 | — | 出处 |',
      '| Z09 | 短时异动 | 说明 | 部分 | 缺 | [#2167] | 出处 |',
      '## 统计',
      '| 1. 看盘 | 2 | 1 | 1 | 0 | 0 | 0 |',
    ].join('\n'),
  )

  it('读对齐表的功能行，统计一节不算', () => {
    expect(rows).toEqual([
      { key: 'fupanba:Z07', status: '有', name: '连板梯队' },
      { key: 'fupanba:Z09', status: '部分', name: '短时异动' },
    ])
  })

  it('读 frontmatter 的值与行内数组', () => {
    expect(parseFrontmatter('---\nid: a\njourney: none\nparity: [x:1, y:2]\n---\n# 标题\n')).toEqual({
      id: 'a',
      journey: 'none',
      parity: ['x:1', 'y:2'],
    })
    expect(parseFrontmatter('# 没有\n')).toBeNull()
  })

  it('挂在有可跑旅程的功能上的「有」行算已验证；旅程文件不存在不算，还报问题', () => {
    const features = [
      { file: 'a.md', meta: { id: 'a', journey: 'e2e/journeys/a.journey.ts', parity: ['fupanba:Z07'] } },
    ]
    const ok = buildReport({ features, rows, journeyExists: () => true })
    expect(ok.verified).toEqual(['fupanba:Z07'])
    expect(ok.unverified).toEqual([])
    expect(ok.problems).toEqual([])
    const missing = buildReport({ features, rows, journeyExists: () => false })
    expect(missing.verified).toEqual([])
    expect(missing.unverified).toEqual(['fupanba:Z07'])
    expect(missing.problems).toHaveLength(1)
  })

  it('挂的行找不到、或状态不是「有」，都报问题', () => {
    const features = [
      { file: 'a.md', meta: { id: 'a', journey: 'e2e/journeys/a.journey.ts', parity: ['fupanba:Z99', 'fupanba:Z09'] } },
    ]
    const report = buildReport({ features, rows, journeyExists: () => true })
    expect(report.problems).toHaveLength(2)
    expect(report.verified).toEqual([])
  })

  it('功能文件没有 frontmatter 就报问题', () => {
    expect(buildReport({ features: [{ file: 'b.md', meta: null }], rows }).problems).toHaveLength(1)
  })
})

describe('pnpm verify drive / evidence', () => {
  it('旅程名对到文件：verify 专用的与冒烟集里的 jNN 都认，不认模糊的', () => {
    const files = ['app.ts', 'ashare-board.journey.ts', 'j01-first-open.spec.ts', 'j02-watchlist-chart.spec.ts']
    expect(findJourney('ashare-board', files)).toBe('e2e/journeys/ashare-board.journey.ts')
    expect(findJourney('j01', files)).toBe('e2e/journeys/j01-first-open.spec.ts')
    expect(findJourney('j01-first-open', files)).toBe('e2e/journeys/j01-first-open.spec.ts')
    expect(findJourney('board', files)).toBeNull()
  })

  it('评论正文带提交号、每步结果与待办', () => {
    const manifest = {
      journey: 'ashare-board',
      commit: 'abc12345',
      dirty: false,
      status: 'passed',
      durationMs: 5000,
      overBudget: false,
      todo: ['待 #2194：x'],
      console: { pageErrors: [], consoleErrors: ['e'], network: [] },
      steps: [
        { n: 1, title: '打开', ok: true, ms: 100, screenshot: '01.png', assertions: [{ ok: true }, { ok: false }] },
      ],
    }
    const body = commentBody({
      manifest,
      pack: 'abc12345-ashare-board',
      pr: '7',
      branch: 'b',
      repo: 'o/r',
      fullCommit: 'abc12345ff',
    })
    expect(body).toContain('abc12345ff')
    expect(body).toContain('过（1/2 条断言）')
    expect(body).toContain('https://github.com/o/r/blob/b/.github/pr-assets/7/abc12345-ashare-board/01.png?raw=true')
    expect(body).toContain('待办：待 #2194：x')
  })
})

describe('pnpm verify cleanup：只删自己建的', () => {
  it('状态文件里没有的目录，默认不删；记着的才删；--keep 一个不删', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'katana-verify-test-'))
    try {
      const mine = join(tmp, 'katana-e2e-lanes-1')
      const theirs = join(tmp, 'katana-e2e-lanes-2')
      mkdirSync(mine)
      mkdirSync(theirs)
      removeCreatedDirs({ createdDirs: [mine] }, { keep: true, tmp })
      expect(existsSync(mine)).toBe(true)
      expect(removeCreatedDirs({ createdDirs: [mine] }, { tmp })).toEqual([mine])
      expect(existsSync(mine)).toBe(false)
      expect(existsSync(theirs)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('状态文件被改坏也删不到临时目录之外、不带 katana- 前缀的东西', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'katana-verify-test-'))
    try {
      const other = join(tmp, 'keep-me')
      mkdirSync(other)
      expect(removeCreatedDirs({ createdDirs: [other, '/etc', join(tmp, 'a', 'katana-x')] }, { tmp })).toEqual([])
      expect(existsSync(other)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('launch 前就存在的目录不算它建的', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'katana-verify-test-'))
    try {
      expect(missingDirs([tmp, join(tmp, 'new')])).toEqual([join(tmp, 'new')])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
