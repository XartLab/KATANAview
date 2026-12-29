// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { LSC, DAFNY } = process.env
if (!LSC || !DAFNY || !existsSync(LSC) || !existsSync(DAFNY)) {
  console.error('没验证：请设置 LSC（lsc.js 路径）和 DAFNY（dafny 可执行文件路径）')
  process.exit(1)
}
// lsc 在源文件旁边写生成物。隔离本次生成，避免拿上次的文件当作证明。
const dir = mkdtempSync(join(tmpdir(), 'lot-'))
try {
  const source = 'packages/ledger/src/lot-core.ts'
  copyFileSync(source, join(dir, 'lot-core.ts'))
  execFileSync(process.execPath, [resolve(LSC), 'gen', 'lot-core.ts'], { cwd: dir, stdio: 'inherit' })
  const generated = readFileSync(join(dir, 'lot-core.dfy.gen'), 'utf8')
  if (generated !== readFileSync('specs/lot/lot.dfy', 'utf8').replaceAll('\r\n', '\n'))
    throw new Error('没验证：线上 lot-core.ts 与 specs/lot/lot.dfy 不一致')
  execFileSync(DAFNY, ['verify', 'specs/lot/lot.dfy', 'specs/lot/lot-laws.dfy', '--cores:2'], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
