// SPDX-License-Identifier: AGPL-3.0-only
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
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
  vi.useRealTimers()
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

function canStillRun(pid: number) {
  if (process.platform === 'linux') {
    // 孤儿进程可能还没被回收。此时 kill(pid, 0) 成功，但 Z 已不能执行任何代码。
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const [state, , , , , , flags] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      // 内核先关掉退出中的进程的管道，再把它变成 Z：close 可能落在这中间，PF_EXITING（0x4）已经说明它跑不了代码了
      return state !== 'Z' && (Number(flags) & 0x4) === 0
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw error
  }
}

test('超时杀掉整棵进程树，返回时 pnpm 已经不能再改目录', async () => {
  const dir = tempDir()
  const pidFile = join(dir, 'pid')
  const script = join(dir, 'hang.cjs')
  writeFileSync(
    script,
    `const fs = require('node:fs')
     const file = ${JSON.stringify(pidFile)}
     fs.writeFileSync(file + '.tmp', String(process.pid))
     fs.renameSync(file + '.tmp', file)
     // 只杀父进程时它必须还活着，所以不能靠标准输入保活（父进程一退就读到末尾）
     setInterval(() => {}, 1000)`,
  )
  writeFileSync(join(dir, 'pnpm.cmd'), `@"${process.execPath}" "${script}"\r\n`)
  writeFileSync(join(dir, 'pnpm'), `#!/bin/sh\n"${process.execPath}" "${script}"\nexit $?\n`)
  chmodSync(join(dir, 'pnpm'), 0o755)
  vi.stubEnv('PATH', `${dir}${delimiter}${process.env.PATH}`)
  const cwd = tempDir()
  // 先让真正的孙进程就绪，再触发超时。启动失败时直接报告 execPnpm 的错误。
  const watcher = watch(dir)
  const ready = new Promise<void>((resolve, reject) => {
    watcher.once('error', reject)
    watcher.on('change', () => {
      if (existsSync(pidFile)) resolve()
    })
  })
  const realTimeout = setTimeout
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const run = execPnpm(['add', 'x'], { cwd, timeout: 3000 })
  let pid = 0
  try {
    await Promise.race([ready, run])
    pid = Number(readFileSync(pidFile, 'utf8'))
    expect(pid).toBeGreaterThan(0)
    expect(canStillRun(pid)).toBe(true)
    vi.advanceTimersByTime(3000)
    // 没杀干净时孙进程握着输出管道，run 不会结束：到时限直接报出来，好走到下面的清理
    const stuck = new Promise<never>((_, reject) => {
      realTimeout(() => reject(new Error('整棵进程树没有杀干净')), 20_000).unref()
    })
    await expect(Promise.race([run, stuck])).rejects.toThrow('没跑完')
    expect(canStillRun(pid)).toBe(false)
  } finally {
    watcher.close()
    // 整树没杀干净时别留下孙进程：它握着输出管道，run 永远不结束
    if (pid > 0 && canStillRun(pid)) process.kill(pid, 'SIGKILL')
    vi.runOnlyPendingTimers()
    await Promise.allSettled([run])
  }
})
