// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { sourceHash } from './e2e-build.mjs'

const read = (files: Record<string, string>) => (path: string) => {
  if (!(path in files)) throw new Error('ENOENT')
  return files[path]
}

describe('浏览器测试打包的源码哈希（#1678）：没变就跳过打包，变了就重打', () => {
  const base = { 'src/main.tsx': 'a', 'e2e/harness/panel.tsx': 'b', 'pnpm-lock.yaml': 'c' }
  const names = Object.keys(base)

  it('同样的内容同样的哈希，与文件顺序无关', () => {
    expect(sourceHash('app', names, read(base))).toBe(sourceHash('app', [...names].reverse(), read(base)))
  })

  it('源码、测试台、依赖锁文件、目标名变了，哈希就变', () => {
    const before = sourceHash('app', names, read(base))
    for (const path of names) expect(sourceHash('app', names, read({ ...base, [path]: 'x' }))).not.toBe(before)
    expect(sourceHash('harness', names, read(base))).not.toBe(before)
  })

  it('不影响产物的文件（spec、单测、文档）变了，哈希不变', () => {
    const extra = { ...base, 'e2e/chart-bars.spec.ts': 'x', 'src/a.test.ts': 'x', 'docs/a.md': 'x' }
    const files = Object.keys(extra)
    const before = sourceHash('app', files, read(extra))
    expect(sourceHash('app', [...files, 'specs/ui/properties.ts', 'specs/ui/run.sh'], read(extra))).toBe(before)
    const changed = { ...extra, 'e2e/chart-bars.spec.ts': 'y', 'src/a.test.ts': 'y', 'docs/a.md': 'y' }
    expect(sourceHash('app', files, read(changed))).toBe(before)
  })

  it('索引里有、磁盘上已删的文件不抛错，且与没有它时的哈希不同', () => {
    const withGhost = sourceHash('app', [...names, 'src/gone.ts'], read(base))
    expect(withGhost).not.toBe(sourceHash('app', names, read(base)))
  })
})
