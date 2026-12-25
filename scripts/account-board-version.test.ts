// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vite-plus/test'
import { katanaUIVersion } from '../design/account-board/board-version'
import { readCurrent } from './bump-katanaui.mjs'

const board = 'design/account-board'
const read = (file: string) => readFileSync(file, 'utf8')
const sync = '白板示例与 KatanaUI 依赖不同步，请运行 node scripts/sync-board-gallery.mjs <KatanaUI git checkout>'

describe('组件白板的 KatanaUI 版本', () => {
  it('使用实装包的版本，包版本变化时无需手工改白板', async () => {
    const installed = JSON.parse(read('node_modules/@katana-ui/react/package.json'))
    expect(katanaUIVersion).toBe(installed.version)
    const next = installed.version + '-next'
    vi.resetModules()
    vi.doMock('../node_modules/@katana-ui/react/package.json', () => ({ version: next }))
    try {
      expect((await import('../design/account-board/board-version')).katanaUIVersion).toBe(next)
    } finally {
      vi.doUnmock('../node_modules/@katana-ui/react/package.json')
      vi.resetModules()
    }
  })

  it('标题和组件版本标签都不能手填版本号，出处注释及 Gallery 示例不受影响', () => {
    const html = read(`${board}/index.html`)
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
    expect(title).toBeDefined()
    const stale = ['current.tsx', 'ComponentInventory.tsx', 'pieces.ts', 'TradeExamples.tsx']
      .filter((file) => existsSync(`${board}/${file}`))
      .flatMap((file) =>
        read(`${board}/${file}`)
          .split('\n')
          .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line) && /(?:KatanaUI\s+|['"`])v?\d+\.\d+\.\d+/i.test(line))
          .map((line) => `${file}: ${line.trim()}`),
      )
    if (/\d+\.\d+\.\d+/.test(title!)) stale.push('index.html: ' + title)
    expect(stale, '显示版本请用 design/account-board/board-version.ts 导出的 katanaUIVersion').toEqual([])
    expect(read(`${board}/current.tsx`)).toMatch(/document\.title\s*=[^;\n]*\bkatanaUIVersion\b/)
  })

  it('Gallery 的来源提交与工作台锁定的 KatanaUI 提交一致', () => {
    const { ref, commit } = readCurrent({ pkg: read('package.json'), lock: read('pnpm-lock.yaml') })
    // 正式标签用锁文件解析出的提交号；临时钉住提交时，清单和锁文件也必须一致。
    if (/^[a-f0-9]{40}$/i.test(ref)) expect(ref, sync).toBe(commit)
    const revision = `${board}/gallery/revision.json`
    expect(existsSync(revision), sync).toBe(true)
    expect(JSON.parse(read(revision)).commit, sync).toBe(commit)
  })
})
