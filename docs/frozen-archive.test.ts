// docs/frozen-archive.test.ts —— ADR-0001 的执行闸：冻结档案必须真的冻住。
//
// ADR-0001 把 crates/（Rust/GPUI 内核，19,551 行）与其 Cargo 清单定为**冻结档案**：保留但勿读勿改。
// 只写进文档的冻结会被下一个 agent 忽略——它看不到这段对话，只看到一堆看起来能改的代码。
// 所以冻结在这里有牙：清单 docs/adr/0001-frozen-archive-manifest.json 记下每个文件的 sha256，
// 任何增删改都会让本测试变红，并指回 ADR 的解冻条件。
//
// 这不是"不许碰"的道德要求，是"碰了会被发现"的机制。解冻是合法动作——但必须走 ADR，
// 不能靠某次提交顺手改掉。

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = join(repoRoot, 'docs', 'adr', '0001-frozen-archive-manifest.json')

type Manifest = {
  adr: string
  frozenAt: string
  frozenAtCommit: string
  fileCount: number
  files: { path: string; sha256: string; bytes: number }[]
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
const THAW = `解冻必须走 ADR-0001 的解冻条件（${manifest.adr}），不能顺手改掉冻结档案。`

function sha256(relative: string): string {
  return createHash('sha256').update(readFileSync(join(repoRoot, relative))).digest('hex')
}

function trackedFrozenFiles(): string[] {
  const out = execFileSync('git', ['ls-files', 'crates', 'Cargo.toml', 'Cargo.lock'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 1 << 24,
  })
  return out.split(/\r?\n/).filter(Boolean).sort()
}

describe('ADR-0001 冻结档案', () => {
  it('清单本身完整（否则本闸形同虚设）', () => {
    expect(manifest.files.length).toBe(manifest.fileCount)
    expect(manifest.fileCount).toBeGreaterThanOrEqual(30)
    expect(existsSync(join(repoRoot, manifest.adr))).toBe(true)
  })

  it('没有新增或删除冻结文件', () => {
    const now = trackedFrozenFiles()
    const recorded = manifest.files.map((f) => f.path).sort()
    const added = now.filter((p) => !recorded.includes(p))
    const removed = recorded.filter((p) => !now.includes(p))
    expect(added, `冻结档案新增了文件：${added.join(', ')}。${THAW}`).toEqual([])
    expect(removed, `冻结档案被删除了文件：${removed.join(', ')}。${THAW}`).toEqual([])
  })

  it.each(manifest.files.map((f) => [f.path, f.sha256]))(
    '内容未被修改：%s',
    (relative, expected) => {
      expect(sha256(relative), `${relative} 的内容变了。${THAW}`).toBe(expected)
    },
  )
})
