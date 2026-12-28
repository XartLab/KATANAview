// SPDX-License-Identifier: AGPL-3.0-only
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, expect, test, vi } from 'vite-plus/test'
import { execPnpm, windowsCommandLine } from './pnpm-exec.ts'

const made: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'pnpm-exec-'))
  made.push(dir)
  return dir
}
afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('cmd 元字符留在引号里，结尾反斜杠不吃掉引号', () => {
  expect(windowsCommandLine(['add', 'demo@^1.0.0 & calc', 'C:\\a b\\'])).toBe(
    'pnpm "add" "demo@^1.0.0 & calc" "C:\\a b\\\\"',
  )
})

test.each(['a"b', '%PATH%', 'a!b', 'a\nb'])('引号挡不住的字符直接拒绝：%j', (arg) => {
  expect(() => windowsCommandLine(['add', arg])).toThrow('不能传给 pnpm')
})

test.runIf(process.platform === 'win32')('当前目录里的 pnpm.cmd 不会被执行', async () => {
  // 有些终端自带这个变量，不删掉的话没有修也会过。
  vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined)
  const cwd = tempDir()
  writeFileSync(join(cwd, 'pnpm.cmd'), '@echo HIJACKED\r\n')
  const { stdout } = await execPnpm(['--version'], { cwd })
  expect(stdout).not.toContain('HIJACKED')
})

test('超时杀掉整棵进程树，返回时 pnpm 已经不在了', async () => {
  const dir = tempDir()
  const pidFile = join(dir, 'pid')
  const script = join(dir, 'hang.cjs')
  writeFileSync(
    script,
    `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`,
  )
  writeFileSync(join(dir, 'pnpm.cmd'), `@"${process.execPath}" "${script}"\r\n`)
  writeFileSync(join(dir, 'pnpm'), `#!/bin/sh\n"${process.execPath}" "${script}"\n`)
  chmodSync(join(dir, 'pnpm'), 0o755)
  vi.stubEnv('PATH', `${dir}${delimiter}${process.env.PATH}`)
  const cwd = tempDir()
  await expect(execPnpm(['add', 'x'], { cwd, timeout: 3000 })).rejects.toThrow('没跑完')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  expect(() => process.kill(pid, 0)).toThrow()
})
