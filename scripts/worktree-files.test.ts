// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { worktreeFiles } from './worktree-files.mjs'

it('没暂存的改名：只列新路径', () => {
  const dir = mkdtempSync(join(tmpdir(), 'worktree-files-'))
  try {
    writeFileSync(join(dir, 'before.ts'), 'export {}\n')
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['add', 'before.ts'], { cwd: dir })
    renameSync(join(dir, 'before.ts'), join(dir, 'after.ts'))
    expect(worktreeFiles([], dir)).toEqual(['after.ts'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
