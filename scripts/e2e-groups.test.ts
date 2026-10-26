// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { APP_SPECS, HARNESS_DESCRIBE, MIXED_SPECS, inAppSpecs } from '../e2e/app-specs'

// 浏览器测试分组名单（e2e/app-specs.ts，#1171）与实际引用的一致：漏分组的 spec 会让面板组去连一个没起的整个应用服务器。
const E2E_DIR = join(import.meta.dirname, '..', 'e2e')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__screenshots__' || entry.name === 'node_modules' ? [] : walk(path)
    return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : []
  })
}

const files = walk(E2E_DIR).map((path) => ({
  path: relative(E2E_DIR, path).replaceAll('\\', '/'),
  text: readFileSync(path, 'utf8'),
}))
// 定义这两个常量的文件与名单本身不算引用方。
const users = files.filter((file) => file.path !== 'local-service-support.ts' && file.path !== 'app-specs.ts')
const covers = (entry: string, path: string) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry)
const usesApp = (text: string) => /\bAPP_(ORIGIN|PORT)\b/.test(text)
// 面板测试页的用法（字面）：PAGE_ORIGIN、panel.html、agents.html，或直接调 openPanel。
const harnessLiteral = /\bPAGE_ORIGIN\b|\bopenPanel\(|panel\.html|agents\.html/

// 直接引用，或经相对引入（./journeys/app 这类共用夹具）间接引用 APP_ORIGIN / APP_PORT 的文件：一直推到不再增加。
// 只认 `from './…'` 写法的静态引入；动态 import 与 require 在 e2e/ 里没有用。
const importsOf = (file: { path: string; text: string }) =>
  [...file.text.matchAll(/from '(\.{1,2}\/[^']+)'/g)].flatMap((match) => {
    const base = normalize(join(dirname(file.path), match[1])).replaceAll('\\', '/')
    return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]
  })
const reaching = new Set(users.filter((file) => usesApp(file.text)).map((file) => file.path))
for (let grew = true; grew;) {
  grew = false
  for (const file of users) {
    if (!reaching.has(file.path) && importsOf(file).some((target) => reaching.has(target))) {
      reaching.add(file.path)
      grew = true
    }
  }
}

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

describe('浏览器测试分组名单', () => {
  const referencing = [...reaching]

  it('直接或经共用夹具间接引用了 APP_ORIGIN / APP_PORT 的文件都在整个应用组的名单里', () => {
    expect(referencing.filter((path) => !inAppSpecs(path))).toEqual([])
  })

  it('名单里每一项都真的有文件引用了 APP_ORIGIN / APP_PORT', () => {
    const unused = APP_SPECS.filter((entry) => !referencing.some((path) => covers(entry, path)))
    expect(unused).toEqual([])
  })

  it('名单里的文件都存在', () => {
    const missing = APP_SPECS.filter((entry) => !users.some((file) => covers(entry, file.path)))
    expect(missing).toEqual([])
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

  it('混合 spec：面板测试页的用法只出现在「面板测试台」describe 里，标题只在那一处出现，块里没有截图比对', () => {
    for (const path of MIXED_SPECS) {
      const text = users.find((file) => file.path === path)?.text ?? ''
      expect(inAppSpecs(path), path).toBe(true)
      const { block, rest, found } = split(text)
      expect(found, `${path} 里没有顶层的 ${HARNESS_DESCRIBE} describe`).toBe(true)
      expect(usesHarness(code(rest)), `${path}：${HARNESS_DESCRIBE} 之外用了面板测试页`).toBe(false)
      expect(block, `${path} 的 ${HARNESS_DESCRIBE} 块`).not.toContain('toHaveScreenshot')
      expect(code(text).split(HARNESS_DESCRIBE).length - 1, `${path}：标题出现的次数`).toBe(1)
    }
  })
})
