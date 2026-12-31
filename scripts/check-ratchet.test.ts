// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vite-plus/test'
import packageJson from '../package.json'
import { countRawControls, evaluateRatchet, findTwins, tightenBaseline } from './check-ratchet.mjs'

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

test('rawControls 超限阻断、低于上限只提示不红，并给出 [FIX] 指引', () => {
  const baseline = {
    version: 1,
    measuredOn: '2026-12-31',
    ceilings: { explicitAny: 10, rawControls: 100 },
    libraryTwins: ['Alpha'],
  }

  const ok = evaluateRatchet(baseline, { explicitAny: 10, rawControls: 100 }, ['Alpha'])
  expect(ok.failures).toEqual([])
  expect(ok.warnings).toEqual([])

  const regressed = evaluateRatchet(baseline, { explicitAny: 10, rawControls: 101 }, ['Alpha'])
  expect(regressed.failures).toHaveLength(1)
  expect(regressed.failures[0]).toContain('[FIX]')

  const slack = evaluateRatchet(baseline, { explicitAny: 10, rawControls: 95 }, ['Alpha'])
  expect(slack.failures).toEqual([])
  expect(slack.warnings).toHaveLength(1)
  expect(slack.warnings[0]).toContain('--tighten')
  expect(slack.warnings[0]).toContain('[FIX]')

  const newTwin = evaluateRatchet(baseline, { explicitAny: 10, rawControls: 100 }, ['Alpha', 'Beta'])
  expect(newTwin.failures).toHaveLength(1)
  expect(newTwin.failures[0]).toContain('Beta')
  expect(newTwin.failures[0]).toContain('[FIX]')

  const removedTwin = evaluateRatchet(baseline, { explicitAny: 10, rawControls: 100 }, [])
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

test('CLI 端到端：基线超限时非零退出并打印 RATCHET FAIL 与 [FIX]', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-cli-'))
  try {
    const base = JSON.parse(readFileSync(join(REPO, 'scripts/ratchet-baseline.json'), 'utf8')) as {
      ceilings: Record<string, number>
      libraryTwins: string[]
    }
    const tighterPath = join(dir, 'tighter-baseline.json')
    writeFileSync(
      tighterPath,
      JSON.stringify({
        ...base,
        ceilings: { ...base.ceilings, rawControls: base.ceilings.rawControls - 1 },
      }),
    )
    const res = spawnSync(process.execPath, [join(REPO, 'scripts/check-ratchet.mjs'), `--baseline=${tighterPath}`], {
      cwd: REPO,
      encoding: 'utf8',
    })
    expect(res.status).toBe(1)
    expect(res.stderr).toContain('RATCHET FAIL:')
    expect(res.stderr).toContain('[FIX]')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
