// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试的分组名单（#1171）：哪些 spec 要走整个应用（根目录的开发服务器，APP_ORIGIN / APP_PORT），其余只要面板测试台。
// playwright.config.ts 按 E2E_GROUP 只起本组要的开发服务器（两个 vite 同时在内存里要近 4GB，云端机器的上限 6.1GB 装不下，#1151），
// scripts/e2e.mjs 与 scripts/e2e-route.mjs 读它把命令行路径分给对应的组；scripts/e2e-groups.test.ts 用一份写死的期望核对算出来的结果。
// 两份名单从 spec 文件本身算出（computeSpecGroups），加 spec 不用改名单。路径相对 e2e/；以 / 结尾的是目录。
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'

export const HARNESS_DESCRIBE = '面板测试台'

const E2E_DIR = import.meta.dirname

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__screenshots__' || entry.name === 'node_modules' ? [] : walk(path)
    return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : []
  })
}

/**
 * 从 e2e/ 下的文件本身算出两份名单（不手写，#1357）：
 * - 整个应用组：直接引用 APP_ORIGIN / APP_PORT，或经相对引入（`from './journeys/app'` 这类共用夹具）间接引用的 spec；
 *   一个目录下的 spec 全在组里就写成目录项（如 `journeys/`）。定义这两个常量的 local-service-support.ts 与本文件不算引用方。
 *   只认 `from './…'` 写法的静态引入；动态 import 与 require 在 e2e/ 里没有用。
 * - 混合：其中含顶层 HARNESS_DESCRIBE describe 的。
 */
export function computeSpecGroups(dir: string = E2E_DIR): { appSpecs: string[]; mixedSpecs: string[] } {
  const files = walk(dir)
    .map((path) => ({ path: relative(dir, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
    .filter((file) => file.path !== 'local-service-support.ts' && file.path !== 'app-specs.ts')
  const importsOf = (file: { path: string; text: string }) =>
    [...file.text.matchAll(/from '(\.{1,2}\/[^']+)'/g)].flatMap((match) => {
      const base = normalize(join(dirname(file.path), match[1])).replaceAll('\\', '/')
      return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]
    })
  const reaching = new Set(files.filter((file) => /\bAPP_(ORIGIN|PORT)\b/.test(file.text)).map((file) => file.path))
  for (let grew = true; grew;) {
    grew = false
    for (const file of files) {
      if (!reaching.has(file.path) && importsOf(file).some((target) => reaching.has(target))) {
        reaching.add(file.path)
        grew = true
      }
    }
  }
  const specs = files.filter((file) => file.path.endsWith('.spec.ts'))
  const appFiles = specs.filter((file) => reaching.has(file.path))
  const dirs = new Set(
    specs.filter((file) => file.path.includes('/')).map((file) => file.path.slice(0, file.path.indexOf('/') + 1)),
  )
  const wholeDirs = [...dirs].filter((d) =>
    specs.filter((file) => file.path.startsWith(d)).every((file) => reaching.has(file.path)),
  )
  const appSpecs = [
    ...wholeDirs,
    ...appFiles.map((file) => file.path).filter((path) => !wholeDirs.some((d) => path.startsWith(d))),
  ].sort()
  const mixedSpecs = appFiles
    .filter((file) => file.text.includes(`test.describe('${HARNESS_DESCRIBE}'`))
    .map((file) => file.path)
    .sort()
  return { appSpecs, mixedSpecs }
}

const groups = computeSpecGroups()

/** 整个应用组：引用了 APP_ORIGIN / APP_PORT 的 spec（含经共用夹具间接引用的），算法见 computeSpecGroups。 */
export const APP_SPECS: readonly string[] = groups.appSpecs

/**
 * APP_SPECS 里同时也有面板测试台用例（要面板测试页的 vite：openPanel、panel.html、agents.html、PAGE_ORIGIN）的 spec。
 * 约定：这些用例都包在标题为 HARNESS_DESCRIBE 的顶层 describe 里。面板组另开项目只跑这个 describe，整个应用组用 grepInvert 跳过它，
 * 所以整个应用组不必再起面板测试页的 vite。describe 里不许有截图比对（scripts/e2e-groups.test.ts 查），多出来的项目名因此进不了截图基线路径。
 */
export const MIXED_SPECS: readonly string[] = groups.mixedSpecs

/** 路径（相对 e2e/）是不是名单里的某一项，或在名单里的目录之下。 */
export function inAppSpecs(path: string): boolean {
  return APP_SPECS.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))
}

/** Playwright 的 testMatch / testIgnore 用的 glob（目录只含其中的 spec，不含 journeys/app.ts 这类被引入的辅助文件）。 */
export const toGlobs = (entries: readonly string[]): string[] =>
  entries.map((entry) => (entry.endsWith('/') ? `**/${entry}*.spec.ts` : `**/${entry}`))
