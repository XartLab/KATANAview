// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { APP_SPECS, HARNESS_DESCRIBE, MIXED_SPECS, computeSpecGroups, inAppSpecs } from '../e2e/app-specs'

// 浏览器测试分组名单（e2e/app-specs.ts，#1171）从 spec 本身算出（#1357）：新加 spec 不用改任何名单。
const E2E_DIR = join(import.meta.dirname, '..', 'e2e')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path)
    return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : []
  })
}

const files = walk(E2E_DIR).map((path) => ({
  path: relative(E2E_DIR, path).replaceAll('\\', '/'),
  text: readFileSync(path, 'utf8'),
}))
// 定义这两个常量的文件与名单本身不算引用方。
const users = files.filter((file) => file.path !== 'local-service-support.ts' && file.path !== 'app-specs.ts')
// 面板测试页的用法（字面）：PAGE_ORIGIN、panel.html、agents.html，或直接调 openPanel。
const harnessLiteral = /\bPAGE_ORIGIN\b|\bopenPanel\(|panel\.html|agents\.html/

// 面板测试页的入口函数（间接用法）：夹具文件（非 spec、非 harness 目录）里导出的函数，函数体里字面用了面板测试页，
// 或调用了别的入口函数；一直推到不再增加。spec 调用这些名字等于用了面板测试页（openPanel 就是其中之一）。
const bodies = (text: string) =>
  [...text.matchAll(/(?:^|\n)(?:export )?(?:async )?function (\w+)\([\s\S]*?\n}/g)].map((match) => ({
    name: match[1],
    body: match[0],
    exported: match[0].trimStart().startsWith('export '),
  }))
const fixtures = users.filter((file) => !file.path.endsWith('.spec.ts') && !file.path.startsWith('harness/'))
const entries = new Set<string>(['openPanel'])
const callsEntry = (text: string) =>
  harnessLiteral.test(text) || [...entries].some((name) => new RegExp(`\\b${name}\\(`).test(text))
for (let grew = true; grew;) {
  grew = false
  for (const file of fixtures) {
    for (const fn of bodies(file.text).filter((entry) => entry.exported)) {
      if (!entries.has(fn.name) && callsEntry(fn.body.replace(/^[\s\S]*?\{/, ''))) {
        entries.add(fn.name)
        grew = true
      }
    }
  }
}
// 一个 spec 文件用了面板测试页：字面，或调用了入口函数，或调用了自己文件里用到这些的辅助函数（辅助函数的定义不算调用处）。
const localEntries = (text: string) =>
  bodies(text)
    .filter((fn) => callsEntry(fn.body.replace(/^[\s\S]*?\{/, '')))
    .map((fn) => fn.name)
const withoutLocalEntryBodies = (text: string) => {
  let out = text
  for (const fn of bodies(text)) if (localEntries(text).includes(fn.name)) out = out.replace(fn.body, '')
  return out
}
const usesHarness = (text: string) => {
  const flat = withoutLocalEntryBodies(text)
  return callsEntry(flat) || localEntries(text).some((name) => new RegExp(`\\b${name}\\(`).test(flat))
}

// 不写死整份名单（写死就又成了每加一个 spec 都要改的热点，#1354）：查几条不变量，再挑几个哨兵。
// 哨兵：直接引用 APP_ORIGIN 的、经 journeys/app.ts 这类夹具间接引用的、含面板测试台 describe 的，各一个；规则被改坏（比如不看间接引用）会漏掉它们。
// 算法落地时（#1357，提交 8d537121）算出的名单与原手写名单逐项相同，`playwright test --list` 前后一致，见 PR #1363。
const SENTINEL_APP = ['connect-from-empty.spec.ts', 'settings-window.spec.ts', 'journeys/']
// 冒烟集里现在没有混合 spec（#2135）；以后再有就在这里放一个哨兵。
const SENTINEL_MIXED: string[] = []

describe('浏览器测试分组名单', () => {
  it('导出的名单就是算出来的、排好序、每项都在磁盘上，哨兵都在', () => {
    const { appSpecs, mixedSpecs } = computeSpecGroups()
    expect([...APP_SPECS]).toEqual(appSpecs)
    expect([...MIXED_SPECS]).toEqual(mixedSpecs)
    expect(appSpecs).toEqual([...appSpecs].sort())
    for (const entry of appSpecs)
      expect(
        files.some((file) => (entry.endsWith('/') ? file.path.startsWith(entry) : file.path === entry)),
        entry,
      ).toBe(true)
    for (const entry of SENTINEL_APP) expect(appSpecs, entry).toContain(entry)
    for (const entry of SENTINEL_MIXED) expect(mixedSpecs, entry).toContain(entry)
    for (const entry of mixedSpecs) expect(inAppSpecs(entry), entry).toBe(true)
  })

  // 混合 spec：把顶层的「面板测试台」describe 截出来（它在第 0 列以 `})` 收尾），块内块外分别查。
  const split = (text: string) => {
    const start = text.indexOf(`test.describe('${HARNESS_DESCRIBE}'`)
    if (start < 0) return { block: '', rest: text, found: false }
    const end = text.indexOf('\n})', start)
    return { block: text.slice(start, end + 3), rest: text.slice(0, start) + text.slice(end + 3), found: true }
  }
  const code = (text: string) =>
    text
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//') && !line.startsWith('import '))
      .join('\n')

  it('用了面板测试页（openPanel、panel.html、agents.html、PAGE_ORIGIN）的整个应用组 spec 都登记为混合 spec', () => {
    const needHarness = users
      .filter((file) => file.path.endsWith('.spec.ts') && inAppSpecs(file.path) && usesHarness(code(file.text)))
      .map((file) => file.path)
    expect(new Set(needHarness)).toEqual(new Set(MIXED_SPECS))
  })

  it('混合 spec：面板测试页的用法只出现在「面板测试台」describe 里，标题只在那一处出现', () => {
    for (const path of MIXED_SPECS) {
      const text = users.find((file) => file.path === path)?.text ?? ''
      expect(inAppSpecs(path), path).toBe(true)
      const { rest, found } = split(text)
      expect(found, `${path} 里没有顶层的 ${HARNESS_DESCRIBE} describe`).toBe(true)
      expect(usesHarness(code(rest)), `${path}：${HARNESS_DESCRIBE} 之外用了面板测试页`).toBe(false)
      expect(code(text).split(HARNESS_DESCRIBE).length - 1, `${path}：标题出现的次数`).toBe(1)
    }
  })
})

// 流程测试只起整个应用的服务（#1446）：不设 E2E_GROUP 会连面板测试台的 vite 也起，两个 worker 开 Chrome 时撞上云端机器 6.1GB 的内存上限，浏览器被 OOM 杀掉。
describe('pnpm test:journeys', () => {
  it('只起整个应用组的开发服务器', () => {
    const script = readFileSync(join(import.meta.dirname, 'journeys.mjs'), 'utf8')
    expect(script).toMatch(/E2E_GROUP:\s*'app'/)
    expect(inAppSpecs('journeys/j01-first-open.spec.ts')).toBe(true)
  })
})
