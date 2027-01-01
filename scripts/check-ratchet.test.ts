// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vite-plus/test'
import packageJson from '../package.json'
import { countRawControls, evaluateRatchet, findTwins, measureRepo, tightenBaseline } from './check-ratchet.mjs'

const REPO = fileURLToPath(new URL('../', import.meta.url))

test('手写的原生控件按标签数，注释里提到的和组件不算', () => {
  expect(countRawControls('<button type="button">\n<input\n  value="" />\n<table>')).toBe(3)
  expect(countRawControls('// <button >\n/** 不用 <table> */\n<Button />\n<inputs />')).toBe(0)
})

test('跟组件库同名的组件能认出来', () => {
  const library = new Set(['MiniKline'])
  expect(findTwins('export function MiniKline(props) {}\nfunction Other() {}', library)).toEqual(['MiniKline'])
})

test('检查接在 lint:structure 里，不会又写了没人跑', () => {
  expect(packageJson.scripts['lint:structure']).toContain('node scripts/check-ratchet.mjs')
})

test('全部指标超限一律阻断、低于上限只提示不红，并给出 [FIX] 指引', () => {
  const baseline = {
    version: 1,
    measuredOn: '2027-01-01',
    ceilings: {
      explicitAny: 10,
      asUnknownAs: 20,
      lintDisable: 30,
      rawJsonParse: 40,
      filesOver500Loc: 50,
      tsIgnoreOrNoCheck: 0,
      rawControls: 100,
    },
    libraryTwins: ['Alpha'],
  }
  const exact = {
    explicitAny: 10,
    asUnknownAs: 20,
    lintDisable: 30,
    rawJsonParse: 40,
    filesOver500Loc: 50,
    tsIgnoreOrNoCheck: 0,
    rawControls: 100,
  }

  const ok = evaluateRatchet(baseline, exact, ['Alpha'])
  expect(ok.failures).toEqual([])
  expect(ok.warnings).toEqual([])

  const keys = [
    'explicitAny',
    'asUnknownAs',
    'lintDisable',
    'rawJsonParse',
    'filesOver500Loc',
    'tsIgnoreOrNoCheck',
    'rawControls',
  ] as const
  for (const key of keys) {
    const regressed = evaluateRatchet(baseline, { ...exact, [key]: exact[key] + 1 }, ['Alpha'])
    expect(regressed.failures).toHaveLength(1)
    expect(regressed.failures[0]).toContain(key)
    expect(regressed.failures[0]).toContain('[FIX]')
  }

  const slack = evaluateRatchet(baseline, { ...exact, filesOver500Loc: 48, rawControls: 95 }, ['Alpha'])
  expect(slack.failures).toEqual([])
  expect(slack.warnings).toHaveLength(2)
  expect(slack.warnings[0]).toContain('--tighten')
  expect(slack.warnings[0]).toContain('[FIX]')
  expect(slack.warnings[1]).toContain('--tighten')
  expect(slack.warnings[1]).toContain('[FIX]')

  const newTwin = evaluateRatchet(baseline, exact, ['Alpha', 'Beta'])
  expect(newTwin.failures).toHaveLength(1)
  expect(newTwin.failures[0]).toContain('Beta')
  expect(newTwin.failures[0]).toContain('[FIX]')

  const removedTwin = evaluateRatchet(baseline, exact, [])
  expect(removedTwin.failures).toHaveLength(1)
  expect(removedTwin.failures[0]).toContain('--tighten')
  expect(removedTwin.failures[0]).toContain('[FIX]')
})

test('tightenBaseline 只降不升：压低低于上限的指标、删掉已清同名件，绝不放宽超限项', () => {
  const baseline = {
    version: 1,
    measuredOn: '2026-12-31',
    ceilings: { explicitAny: 15, asUnknownAs: 120, rawControls: 425 },
    libraryTwins: ['Alpha', 'Beta', 'Gamma'],
  }
  const res = tightenBaseline(
    baseline,
    { explicitAny: 12, asUnknownAs: 125, rawControls: 370 },
    ['Gamma', 'Alpha'],
    '2027-01-01',
  )
  expect(res.baseline.ceilings).toEqual({ explicitAny: 12, asUnknownAs: 120, rawControls: 370 })
  expect(res.baseline.libraryTwins).toEqual(['Alpha', 'Gamma'])
  expect(res.tightened).toEqual([
    { key: 'explicitAny', from: 15, to: 12 },
    { key: 'rawControls', from: 425, to: 370 },
  ])
  expect(res.removedTwins).toEqual(['Beta'])
})

test('改坏示例：临时仓库新增超 500 行文件与 lint-disable 时 measureRepo + evaluateRatchet 必红', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-red-proof-'))
  try {
    mkdirSync(join(dir, 'node_modules', '@katana-ui', 'react', 'lib'), { recursive: true })
    writeFileSync(
      join(dir, 'node_modules', '@katana-ui', 'react', 'lib', 'index.d.ts'),
      'export declare function Button(): null\n',
    )
    mkdirSync(join(dir, 'src'), { recursive: true })
    const longBody = Array.from({ length: 505 }, (_, i) => `export const v${i} = ${i}`).join('\n')
    writeFileSync(join(dir, 'src', 'bloated.ts'), `// oxlint-disable-next-line no-unused-vars\n${longBody}\n`)

    const { metrics, twins } = measureRepo(dir)
    expect(metrics.filesOver500Loc).toBe(1)
    expect(metrics.lintDisable).toBe(1)

    const baseline = {
      version: 1,
      measuredOn: '2027-01-01',
      ceilings: {
        explicitAny: 0,
        asUnknownAs: 0,
        lintDisable: 0,
        rawJsonParse: 0,
        filesOver500Loc: 0,
        tsIgnoreOrNoCheck: 0,
        rawControls: 0,
      },
      libraryTwins: [],
    }
    const res = evaluateRatchet(baseline, metrics, twins)
    expect(res.failures).toHaveLength(2)
    expect(res.failures.join('\n')).toContain('filesOver500Loc')
    expect(res.failures.join('\n')).toContain('lintDisable')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI 端到端：任意基线超限（含 filesOver500Loc / lintDisable / rawControls）均非零退出并打印 RATCHET FAIL 与 [FIX]', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-cli-'))
  try {
    const base = JSON.parse(readFileSync(join(REPO, 'scripts/ratchet-baseline.json'), 'utf8')) as {
      ceilings: {
        explicitAny: number
        asUnknownAs: number
        lintDisable: number
        rawJsonParse: number
        filesOver500Loc: number
        tsIgnoreOrNoCheck: number
        rawControls: number
      }
      libraryTwins: string[]
    }
    const rawPath = join(dir, 'tighter-raw-baseline.json')
    writeFileSync(
      rawPath,
      JSON.stringify({
        ...base,
        ceilings: { ...base.ceilings, rawControls: 0 },
      }),
    )
    const rawRes = spawnSync(process.execPath, [join(REPO, 'scripts/check-ratchet.mjs'), `--baseline=${rawPath}`], {
      cwd: REPO,
      encoding: 'utf8',
    })
    expect(rawRes.status).toBe(1)
    expect(rawRes.stderr).toContain('RATCHET FAIL:')
    expect(rawRes.stderr).toContain('[FIX]')

    const { metrics: measured } = measureRepo(REPO)
    const debtPath = join(dir, 'tighter-debt-baseline.json')
    writeFileSync(
      debtPath,
      JSON.stringify({
        ...base,
        ceilings: {
          ...base.ceilings,
          filesOver500Loc: measured.filesOver500Loc - 1,
          lintDisable: measured.lintDisable - 1,
        },
      }),
    )
    const debtRes = spawnSync(process.execPath, [join(REPO, 'scripts/check-ratchet.mjs'), `--baseline=${debtPath}`], {
      cwd: REPO,
      encoding: 'utf8',
    })
    expect(debtRes.status).toBe(1)
    expect(debtRes.stderr).toContain('RATCHET FAIL: filesOver500Loc:')
    expect(debtRes.stderr).toContain('RATCHET FAIL: lintDisable:')
    expect(debtRes.stderr).toContain('[FIX]')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
