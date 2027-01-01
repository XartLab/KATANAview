// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { firstScreenAssets, isEntrypoint, mb } from './check-first-screen.mjs'

const setupFixture = (root: string) => {
  for (const dir of ['scripts', 'dist/assets']) mkdirSync(join(root, dir), { recursive: true })
  copyFileSync('scripts/check-first-screen.mjs', join(root, 'scripts/check-first-screen.mjs'))
  writeFileSync(join(root, 'scripts/first-screen-budget.json'), '{"maxGzipBytes": 1}')
  writeFileSync(join(root, 'dist/index.html'), '<script src="./assets/a.js"></script>')
  writeFileSync(join(root, 'dist/assets/a.js'), 'export {}')
}

describe('首屏体积检查', () => {
  const html = `<script type="module" crossorigin src="./assets/index-A.js"></script>
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="modulepreload" crossorigin href="./assets/react-B.js">
<link rel="stylesheet" crossorigin href="./assets/index-C.css">
<link rel="icon" href="./favicon.svg"><a href="./assets/readme.txt">`

  it('只数 index.html 里引的 js 与 css，去重', () => {
    expect(firstScreenAssets(html)).toEqual(['assets/index-A.js', 'assets/index-C.css', 'assets/react-B.js'])
  })

  it('MB 取两位小数', () => {
    expect(mb(1_860_000)).toBe('1.86')
  })

  // Windows 的路径和带空格的路径一样，拼出来的 file:// 字符串对不上 import.meta.url：脚本曾经什么都不查就退出 0。
  it('脚本放在带空格的路径下照样检查，超了退出 1', () => {
    const root = mkdtempSync(join(tmpdir(), 'first screen '))
    try {
      setupFixture(root)
      const run = spawnSync(process.execPath, ['scripts/check-first-screen.mjs'], { cwd: root, encoding: 'utf8' })
      expect(run.stderr).toContain('首屏超了')
      expect(run.status).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('经符号链接或联接目录运行照样检查，超了退出 1', () => {
    const parent = mkdtempSync(join(tmpdir(), 'first-screen-link-'))
    try {
      const realRoot = join(parent, 'real')
      const linkRoot = join(parent, 'link')
      setupFixture(realRoot)
      symlinkSync(realRoot, linkRoot, process.platform === 'win32' ? 'junction' : 'dir')
      const entry = join(linkRoot, 'scripts/check-first-screen.mjs')
      const run = spawnSync(process.execPath, [entry], { cwd: linkRoot, encoding: 'utf8' })
      expect(run.stderr).toContain('首屏超了')
      expect(run.status).toBe(1)
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })

  it('入口判断兼容 Windows 盘符大小写、正反斜杠、空格、8.3 短路径与 UNC', () => {
    const identity = (p: string) => p
    const win = { platform: 'win32', realpath: identity }
    const winUrl = 'file:///C:/repo/scripts/check-first-screen.mjs'
    const spaceUrl = 'file:///C:/my%20repo/scripts/check-first-screen.mjs'
    const uncUrl = 'file://server/share/scripts/check-first-screen.mjs'
    const shortUrl = 'file:///C:/Users/runneradmin/repo/scripts/check-first-screen.mjs'
    const shortArg = 'C:\\Users\\RUNNER~1\\repo\\scripts\\check-first-screen.mjs'
    const shortOpt = { platform: 'win32', realpath: (p: string) => p.replace('RUNNER~1', 'runneradmin') }
    const linux = { platform: 'linux', realpath: identity }
    const linuxUrl = 'file:///repo/scripts/check-first-screen.mjs'

    expect(isEntrypoint('C:\\repo\\scripts\\check-first-screen.mjs', winUrl, win)).toBe(true)
    expect(isEntrypoint('c:\\Repo\\scripts\\check-first-screen.mjs', winUrl, win)).toBe(true)
    expect(isEntrypoint('C:/repo/scripts/./check-first-screen.mjs', winUrl, win)).toBe(true)
    expect(isEntrypoint('C:\\my repo\\scripts\\check-first-screen.mjs', spaceUrl, win)).toBe(true)
    expect(isEntrypoint('\\\\server\\share\\scripts\\check-first-screen.mjs', uncUrl, win)).toBe(true)
    expect(isEntrypoint(shortArg, shortUrl, shortOpt)).toBe(true)
    expect(isEntrypoint('C:\\repo\\scripts\\other.mjs', winUrl, win)).toBe(false)
    expect(isEntrypoint('', winUrl, win)).toBe(false)
    expect(isEntrypoint('/Repo/scripts/check-first-screen.mjs', linuxUrl, linux)).toBe(false)
  })
})
