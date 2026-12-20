// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 单测的 shared 项目不隔离（vite.config.ts 的 isolate: false），同一 worker 里的文件共用模块缓存。
// 在那里 vi.mock 掉全局的数据源清单（connections/service-sources 的 serviceSources），先跑的那个文件 import 进来的
// connections/sources.ts 会一直读 mock 那一份；同一 worker 后面的文件 serviceSources.set 了，datasetProvider 也读不到，
// 「没有连接提供数据集」、providedSpecs 拿不到来源（#2658：my-templates.test.ts 排在 tile-source / builtin-tools 之前时必红）。
// 要 mock 它的文件得在 isolated 项目里（ISOLATED 列着的文件或目录），shared 里的直接 serviceSources.set 一份、跑完清掉。

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const VITE_CONFIG = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8')
const MOCKS_SERVICE_SOURCES = /vi\.mock\(\s*['"][^'"]*service-sources['"]/

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path)
    return /\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** ISOLATED 里写了这个文件，或写了它所在的目录（目录写成 'src/connections' 这样的字面量）。 */
function isolated(file: string): boolean {
  if (VITE_CONFIG.includes(`'${file}'`)) return true
  const parts = file.split('/')
  return parts.some((_, i) => i > 0 && VITE_CONFIG.includes(`'${parts.slice(0, i).join('/')}'`))
}

describe('shared 项目里不 vi.mock 全局的数据源清单（#2658）', () => {
  it('mock 了 service-sources 的单测都在 isolated 项目里', () => {
    const offenders = walk(join(ROOT, 'src'))
      .filter((path) => MOCKS_SERVICE_SOURCES.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path).split('\\').join('/'))
      .filter((file) => !isolated(file))
    expect(offenders).toEqual([])
  })

  it('认得出 isolated 的写法：列了文件的、在列了的目录下的', () => {
    expect(isolated('src/workspace/store.test.ts')).toBe(true)
    expect(isolated('src/connections/sources/replay.test.ts')).toBe(true)
    expect(isolated('src/workspace/my-templates.test.ts')).toBe(false)
  })
})
