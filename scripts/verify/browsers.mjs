// SPDX-License-Identifier: AGPL-3.0-only
// Playwright 要的浏览器版本与机器上装了哪一版（pnpm verify doctor 用）。
// 要哪个版本读 playwright-core 的 browsers.json，不写死：升级 Playwright 以后这里自己跟着变。
// 背景（#2200）：这台机器的浏览器是镜像里预装的 chromium-1243，而仓库的 Playwright 1.56 要 1194，直接跑浏览器测试会报「Executable doesn't exist」；
// 每个工作线程各自手建软链。--fix 把这件事做成一条命令：只建软链，不下载、不改已装的东西。
import { existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ROOT } from './common.mjs'

/** Playwright 要的两个浏览器：目录名前缀（Playwright 把名字里的 - 换成 _）与可执行文件在目录里的相对路径（linux x64）。 */
export const NEEDED = [
  { name: 'chromium', dir: 'chromium', exec: 'chrome-linux/chrome', alternatives: ['chrome-linux64/chrome'] },
  {
    name: 'chromium-headless-shell',
    dir: 'chromium_headless_shell',
    exec: 'chrome-linux/headless_shell',
    alternatives: ['chrome-headless-shell-linux64/headless_shell', 'chrome-linux64/headless_shell'],
  },
]

/** playwright-core 的位置、版本与 browsers.json（经 @playwright/test 解析，pnpm 的目录结构里它不在根 node_modules 下）。 */
export function playwrightCore() {
  const fromRoot = createRequire(join(ROOT, 'package.json'))
  const testPackage = fromRoot.resolve('@playwright/test/package.json')
  const corePackage = createRequire(testPackage).resolve('playwright-core/package.json')
  const dir = dirname(corePackage)
  const { version } = createRequire(corePackage)('./package.json')
  const { browsers } = createRequire(corePackage)('./browsers.json')
  return { dir, version, browsers, require: createRequire(corePackage) }
}

/** 浏览器的安装目录：PLAYWRIGHT_BROWSERS_PATH（'0' 表示装在 node_modules 里，这里不管），没设就是 ~/.cache/ms-playwright。 */
export function browsersRoot(env = process.env) {
  const given = env.PLAYWRIGHT_BROWSERS_PATH
  return given && given !== '0' ? given : join(homedir(), '.cache', 'ms-playwright')
}

/**
 * 逐个浏览器判断：要哪一版（revision）、在不在、没有的话装了别的哪一版可以软链过去。
 * listDir / has 可注入（单测用）；返回 [{ name, revision, dir, present, installed: ['1243'], link: null | { from, to } }]。
 */
export function planBrowsers({ browsers, root, listDir = (path) => readdirSync(path), has = existsSync }) {
  const entries = (() => {
    try {
      return listDir(root)
    } catch {
      return []
    }
  })()
  return NEEDED.map((need) => {
    const revision = browsers.find((entry) => entry.name === need.name)?.revision
    const target = join(root, `${need.dir}-${revision}`)
    const present = has(join(target, need.exec))
    const installed = entries
      .map((entry) => new RegExp(`^${need.dir}-(\\d+)$`).exec(entry)?.[1])
      .filter((other) => other !== undefined && other !== revision)
      .sort((a, b) => Number(b) - Number(a))
    let link = null
    if (!present) {
      for (const other of installed) {
        const alt = need.alternatives.find((path) => has(join(root, `${need.dir}-${other}`, path)))
        // 可执行文件名要一样（chrome、headless_shell），软链整个目录就够：Playwright 只认 <目录>-<版本>/chrome-linux/<可执行文件>。
        if (alt) {
          link = { from: join(root, `${need.dir}-${other}`, dirname(alt)), to: join(target, dirname(need.exec)), other }
          break
        }
      }
    }
    return { name: need.name, revision, dir: target, present, installed, link }
  })
}

/** 建软链（只建，不覆盖已有的）。返回建了哪些：[{ from, to }]。 */
export function applyLinks(plan) {
  const made = []
  for (const entry of plan) {
    if (entry.present || !entry.link) continue
    mkdirSync(dirname(entry.link.to), { recursive: true })
    if (!existsSync(entry.link.to)) symlinkSync(entry.link.from, entry.link.to, 'dir')
    made.push({ from: entry.link.from, to: entry.link.to })
  }
  return made
}
