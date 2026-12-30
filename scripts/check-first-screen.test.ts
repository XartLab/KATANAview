// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { firstScreenAssets, mb } from './check-first-screen.mjs'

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
      for (const dir of ['scripts', 'dist/assets']) mkdirSync(join(root, dir), { recursive: true })
      copyFileSync('scripts/check-first-screen.mjs', join(root, 'scripts/check-first-screen.mjs'))
      writeFileSync(join(root, 'scripts/first-screen-budget.json'), '{"maxGzipBytes": 1}')
      writeFileSync(join(root, 'dist/index.html'), '<script src="./assets/a.js"></script>')
      writeFileSync(join(root, 'dist/assets/a.js'), 'export {}')
      const run = spawnSync(process.execPath, ['scripts/check-first-screen.mjs'], { cwd: root, encoding: 'utf8' })
      expect(run.stderr).toContain('首屏超了')
      expect(run.status).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
