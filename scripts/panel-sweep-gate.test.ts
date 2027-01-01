// SPDX-License-Identifier: AGPL-3.0-only
// 前端自动检查的判定：什么该红、什么不该红。每条都有一个故意弄坏的样例。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { parseArgs } from './panel-sweep.mjs'
import { pickPanels, touched } from './sweep/affected.mjs'
import {
  CHECK_GROUPS,
  checkOf,
  coverageCheck,
  dropFalsePositives,
  newProblems,
  ranFor,
  shrinkBaseline,
  toCauses,
  toPairs,
  unmeasured,
} from './sweep/causes.mjs'
import { report, writeReport } from './sweep/report.mjs'
import { buildSourceIndex } from './sweep/source-index.mjs'

const index = {
  components: new Map([
    ['Table', 'src/panels/Table.tsx'],
    ['Quote', 'src/panels/Quote.tsx'],
  ]),
  library: new Map([['Button', 'packages/react/src/primitives/button.tsx']]),
  classes: new Map([['kc-cell', 'src/styles/a.css']]),
}
const finding = (panel: string, rule: string, comps: string[], cls = 'kc-cell') => ({
  panel,
  name: panel,
  rule,
  what: '坏了',
  where: 'div',
  text: '1.23',
  sizes: ['320x300'],
  count: 1,
  owner: { comps, cls },
})
const row = (panel: string, extra = {}) => ({
  panel,
  comps: ['Table'],
  classes: ['kc-cell'],
  blank: [],
  opened: 3,
  ...extra,
})
const metric = (panel: string, check: string, checked = 5) => ({ panel, check, checked })

describe('归类', () => {
  it('同一个组件在三个面板里的同一种毛病只算一个根因', () => {
    const causes = toCauses(
      ['a', 'b', 'c'].map((panel) => finding(panel, 'overlap', ['Slot', 'Table', 'Quote'])),
      index,
    )
    expect(causes).toHaveLength(1)
    expect(causes[0]).toMatchObject({ component: 'Table', repo: 'KATANAview', panels: ['a', 'b', 'c'] })
  })
  it('对比度怪组件库的按钮，排不下怪用按钮的那一层', () => {
    const [contrast] = toCauses([finding('a', 'axe:color-contrast', ['Button', 'Table'])], index)
    const [layout] = toCauses([finding('a', 'off-panel', ['Button', 'Table'])], index)
    expect(contrast).toMatchObject({ repo: 'KatanaUI', component: 'Button' })
    expect(layout).toMatchObject({ repo: 'KATANAview', component: 'Table' })
  })
  it('一次跳动牵动一串组件，只记挪得最多的那个；提示框这类外壳不背锅', () => {
    const shift = (comps: string[], px: number) => ({
      ...finding('a', 'delayed-layout-shift', comps),
      what: `延迟 500ms 后内容意外移动 ${px}px（CLS=0.2）`,
    })
    const causes = toCauses([shift(['Quote'], 12), shift(['TooltipTrigger', 'Table'], 80), shift(['Quote'], 30)], index)
    expect(causes.map((c) => c.component)).toEqual(['Table'])
  })
  it('误报没写理由就报错；登记过的不再报，对不上的登记要揪出来', () => {
    const causes = toCauses([finding('a', 'overlap', ['Table']), finding('b', 'overlap', ['Table'])], index)
    const { key } = causes[0]
    expect(() => dropFalsePositives(causes, [{ key, reason: '误报' }])).toThrow('理由')
    const reason = '两段字是同一格里的前后两态，切换时才会同时在'
    expect(dropFalsePositives(causes, [{ key, reason }]).kept).toEqual([])
    expect(dropFalsePositives(causes, [{ key, reason, panels: ['a'] }]).kept[0].panels).toEqual(['b'])
    expect(dropFalsePositives(causes, [{ key: 'overlap|没有', reason }]).stale).toHaveLength(1)
  })
  it('没跑的检查，它的登记对不上任何问题是正常的', () => {
    expect(ranFor('reconnect-console-error', ['measure', 'slow'])).toBe(false)
    expect(ranFor('slow-console-error', ['measure', 'slow'])).toBe(true)
    expect(ranFor('overlap', ['measure'])).toBe(true)
  })
})

describe('只减不增', () => {
  const causes = toCauses([finding('a', 'overlap', ['Table']), finding('b', 'overlap', ['Table'])], index)
  const { key } = causes[0]
  it('基线里没有的根因、老根因蔓延到的新面板都算新问题；主线上已经有的不算', () => {
    expect(newProblems(causes, {})[0].panels).toEqual(['a', 'b'])
    expect(newProblems(causes, { [key]: ['a'] })[0].panels).toEqual(['b'])
    expect(newProblems(causes, { [key]: ['a'] }, { [key]: ['b'] })).toEqual([])
  })
  const seen = (panels: string[]) => (_rule: string, panel: string) => panels.includes(panel)
  it('修掉的从基线去掉，再冒出来也加不回去', () => {
    const old = { checks: CHECK_GROUPS, causes: { [key]: ['a', 'b'] } }
    const fixed = shrinkBaseline(old, [], seen(['a', 'b']))
    expect(fixed.causes).toEqual({})
    expect(shrinkBaseline(fixed, causes, seen(['a', 'b'])).causes).toEqual({})
  })
  it('跳动：两个尺寸以上才算新问题，只在一个尺寸的不拦；换个组件背锅不算新的', () => {
    const jump = (panel: string, comp: string, sizes: string[]) => ({
      ...finding(panel, 'layout-shift', [comp]),
      sizes,
    })
    const now = toCauses([jump('a', 'Table', ['1', '2']), jump('b', 'Table', ['1'])], index)
    expect(newProblems(now, {}).map((c) => c.panels)).toEqual([['a']])
    expect(newProblems(now, { 'layout-shift|Quote.': ['a'] })).toEqual([])
    const old = { checks: CHECK_GROUPS, causes: { 'layout-shift|Quote.': ['a', 'c'] } }
    expect(shrinkBaseline(old, now, seen(['a', 'c'])).causes).toEqual({ 'layout-shift|Quote.': ['a'] })
  })
  it('这次没查到的面板不当成修好了', () => {
    const old = { checks: CHECK_GROUPS, causes: { [key]: ['a', 'b'] } }
    expect(shrinkBaseline(old, [], seen(['a'])).causes).toEqual({ [key]: ['b'] })
  })
  it('面板开了，但那项检查一个对象都没查到：它的旧问题留着，别的照收', () => {
    const old = { checks: CHECK_GROUPS, causes: { 'keyboard-trap|Table.': ['a'], 'axe:button-name|Table.': ['a'] } }
    const run = (walked: number) =>
      coverageCheck({
        inventory: [{ panel: 'a', opened: 1, blank: [], comps: [], classes: [] }],
        findings: [],
        metrics: [
          { panel: 'a', check: 'axe', checked: 5 },
          { panel: 'a', check: 'keyboard-walk', checked: walked },
        ],
      })
    expect(shrinkBaseline(old, [], run(0)).causes).toEqual({ 'keyboard-trap|Table.': ['a'] })
    expect(shrinkBaseline(old, [], run(3)).causes).toEqual({})
  })
  it('每天那次读不到旧基线就停，不把现有问题重新认可', () => {
    expect(() => writeReport({ dirs: [], out: 'unused', mode: 'daily', knownDir: 'no-such-dir' })).toThrow('读不到')
  })
  it('新接上的检查第一次把现有问题记进来，别的检查不受影响', () => {
    const old = { checks: CHECK_GROUPS.filter((name) => name !== 'keyboard'), causes: {} }
    const now = [...causes, ...toCauses([finding('a', 'keyboard-trap', ['Table'])], index)]
    expect(Object.keys(shrinkBaseline(old, now, seen(['a', 'b'])).causes)).toEqual(['keyboard-trap|Table.kc-cell'])
  })
  it('每条规则都归到登记过的检查', () => {
    for (const rule of [
      'axe:button-name',
      'a11y-role-generic',
      'keyboard-trap',
      'skeleton-mismatch',
      'overlap',
      'page-error',
    ])
      expect(CHECK_GROUPS).toContain(checkOf(rule))
    expect(checkOf('delayed-layout-shift')).toBe('delayed-layout-shift')
  })
})

describe('没测到一律不算通过', () => {
  const good = { expected: ['a'], inventory: [row('a')], findings: [], metrics: [metric('a', 'axe')], checks: ['axe'] }
  it('查到了东西才是干净的', () => expect(unmeasured(good)).toEqual([]))
  it.each([
    ['一个面板都没查', { expected: [], inventory: [] }],
    ['没跑完', { inventory: [] }],
    ['白屏', { inventory: [row('a', { blank: ['320x300'] })] }],
    ['打不开', { inventory: [row('a', { opened: 0 })] }],
    ['一个对象都没查到', { metrics: [metric('a', 'axe', 0)] }],
    ['一个对象都没查到', { metrics: [metric('b', 'axe')], before: { axe: ['a'] } }],
  ])('%s', (message, broken) => expect(unmeasured({ ...good, ...broken }).join()).toContain(message))
})

describe('改动影响到哪些面板', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const files = new Map([
    ['src/panels/model.ts', 'export const x = 1'],
    ['src/panels/Table.tsx', "import { x } from './model'\nexport function Table() {}"],
    ['src/panels/Shell.tsx', "import { Table } from './Table'\nexport function Shell() {}"],
    ['src/styles/a.css', '.kc-cell { color: red }'],
  ])
  const graph = {
    files,
    defines: new Map([
      ['src/panels/Table.tsx', ['Table']],
      ['src/panels/Shell.tsx', ['Shell']],
    ]),
  }
  const inventory = [
    { panel: 'a', comps: ['Table', 'Shell'], classes: [] },
    { panel: 'b', comps: ['Shell'], classes: ['kc-cell'] },
  ]
  const pick = (changed: string[], budget = 9) => pickPanels(touched(changed, graph, inventory), inventory, budget)
  it('改数据模型，找到画它的组件就停，不牵连外壳', () => expect(pick(['src/panels/model.ts']).picked).toEqual(['a']))
  it('改样式，查用到那个类的面板', () => expect(pick(['src/styles/a.css']).picked).toEqual(['b']))
  it('样式规则整条删掉，也查用过那个类的面板', () => {
    const emptied = { ...graph, files: new Map(graph.files).set('src/styles/a.css', '') }
    const hit = touched(['src/styles/a.css'], emptied, inventory, () => '.kc-cell { color: red }')
    expect(pickPanels(hit, inventory, 9).picked).toEqual(['b'])
    expect(pickPanels(touched(['src/styles/a.css'], emptied, inventory), inventory, 9).picked).toEqual([])
  })
  it('只改文档不查；改了检查本身，全都算受影响', () => {
    expect(pick(['docs/a.md']).affected).toEqual([])
    expect(pick(['scripts/sweep/causes.mjs']).affected).toEqual(['a', 'b'])
  })
  it('名额不够时先盖住最多的改动，并留着受影响的总数', () => {
    const plan = pick(['src/panels/Shell.tsx', 'src/panels/Table.tsx'], 1)
    expect(plan).toMatchObject({ picked: ['a'], affected: ['a', 'b'], uncovered: 0 })
  })
  it('对着真仓库建得出索引：组件、样式、组件库都找得到', () => {
    const real = buildSourceIndex(resolve(import.meta.dirname, '..'))
    expect(real.components.size).toBeGreaterThan(500)
    expect(real.library.has('Button')).toBe(true)
    expect(real.classes.size).toBeGreaterThan(500)
  })
  it('整份报告：冒出新问题红，跟基线一样绿，读不到结果红', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sweep-report-'))
    dirs.push(dir)
    const put = (name: string, rows: unknown[]) =>
      writeFileSync(join(dir, name), rows.map((r) => JSON.stringify(r)).join('\n'))
    writeFileSync(join(dir, 'items.json'), JSON.stringify([{ kind: 'a', tool: null }]))
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ checks: ['axe'] }))
    const found = [finding('a', 'overlap', ['Table'])]
    put('findings.jsonl', found)
    put('metrics.jsonl', [metric('a', 'axe')])
    put('inventory.jsonl', [row('a')])
    const known = (causes: object) => ({ baseline: { checks: CHECK_GROUPS, causes }, latest: null, inventory: [] })
    const run = (causes: object) =>
      report({ dirs: [dir], mode: 'pr', known: known(causes), falsePositives: [], index, plan: undefined })
    expect(run({}).failed).toBe(true)
    expect(run({}).text).toContain('src/panels/Table.tsx')
    expect(run(toPairs(toCauses(found, index))).failed).toBe(false)
    put('inventory.jsonl', [])
    expect(run(toPairs(toCauses(found, index))).failed).toBe(true)
  })
  describe('每天那次没测全', () => {
    const shard = (i: number, panel: string, checked = 5) => {
      const dir = mkdtempSync(join(tmpdir(), 'sweep-shard-'))
      dirs.push(dir)
      const put = (name: string, value: unknown) => writeFileSync(join(dir, name), JSON.stringify(value))
      put('items.json', [{ kind: panel, tool: null }])
      put('run.json', { checks: ['axe'], shard: { i, n: 2 }, catalog: ['a', 'b'] })
      put('metrics.jsonl', metric(panel, 'axe', checked))
      put('inventory.jsonl', row(panel))
      return dir
    }
    const before = {
      baseline: { checks: CHECK_GROUPS, causes: { 'axe:x|Table.': ['a', 'b'] } },
      latest: { causes: {}, coverage: { axe: ['a', 'b'] } },
      inventory: [row('a'), row('b')],
    }
    const daily = (...shards: string[]) =>
      report({ dirs: shards, mode: 'daily', known: before, falsePositives: [], index, plan: undefined })
    const kept = { baseline: before.baseline, latest: before.latest, inventory: before.inventory }

    it('测全了才收紧', () => {
      const result = daily(shard(1, 'a'), shard(2, 'b'))
      expect(result).toMatchObject({ failed: false, missing: [] })
      expect(result.baseline.causes).toEqual({})
    })
    it('少一片：写明是第几片、哪几个面板，三份文件保持旧的', () => {
      const result = daily(shard(1, 'a'))
      expect(result.failed).toBe(true)
      expect(result.missing).toEqual(['第 2/2 片：没有交上来', 'b：没跑完，没有结果'])
      expect(result).toMatchObject(kept)
    })
    it('某项检查一个对象都没查到：三份文件保持旧的，第二天照样红', () => {
      const result = daily(shard(1, 'a', 0), shard(2, 'b'))
      expect(result.missing).toHaveLength(1)
      expect(result).toMatchObject(kept)
      expect(result.text).toContain('不改基线分支')
    })
    it('一片都没交', () => expect(daily().missing).toContain('一片结果都没交上来'))
  })
})

describe('命令行', () => {
  it('认得选项，写错就报错', () => {
    expect(parseArgs(['--changed', 'origin/main', '--shard', '2/4', 'dom'])).toMatchObject({
      changed: true,
      base: 'origin/main',
      shard: { i: 2, n: 4 },
      wanted: ['dom'],
    })
    expect(() => parseArgs(['--shard', '5/4'])).toThrow('--shard')
    expect(() => parseArgs(['--retries', '3'])).toThrow('不认识')
    expect(() => parseArgs(['--checks', 'axe,theme'])).toThrow('没有这项检查：theme')
    expect(parseArgs(['--checks', 'axe, reconnect']).checks).toEqual(['axe', 'reconnect'])
  })
})
