// SPDX-License-Identifier: AGPL-3.0-only
// 测试收尾：夹具进程把 pid 记在各自测试的临时目录里（每行最后一个词是 pid）。收尾时按进程组与进程号杀掉还活着的，
// 测试正常结束、失败、被中断（Ctrl-C、SIGTERM）都不留孤儿进程（#2067 复审：中断过一次，留下 misbehaving-runner 挂在 init 下）。
// 运行器是 detached 起的，进程号 = 进程组号，所以 kill(-pid) 连它的同组孙进程一起收；自己 setsid 的孙进程在日志里单独记了 pid。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dirs = new Set<string>()
let hooked = false

function pidsIn(dir: string): number[] {
  try {
    return readdirSync(dir).flatMap((name) =>
      readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .map((line) => Number(line.trim().split(/\s+/).at(-1)))
        .filter((pid) => Number.isInteger(pid) && pid > 1),
    )
  } catch {
    return []
  }
}

function kill(target: number): void {
  try {
    process.kill(target, 'SIGKILL')
  } catch {
    // 已经退出
  }
}

/** 杀掉这个目录里记过的所有进程（及其进程组）。 */
export function sweepDir(dir: string): void {
  for (const pid of pidsIn(dir)) {
    kill(-pid)
    kill(pid)
  }
}

/** 登记一个临时目录，进程退出或被信号打断时也会收尾；返回的函数取消登记（目录已经收尾时调）。 */
export function trackDir(dir: string): () => void {
  dirs.add(dir)
  if (!hooked) {
    hooked = true
    const sweepAll = () => {
      for (const one of dirs) sweepDir(one)
    }
    process.on('exit', sweepAll)
    for (const signal of ['SIGINT', 'SIGTERM'] as const)
      process.on(signal, () => {
        sweepAll()
        process.exit(signal === 'SIGINT' ? 130 : 143)
      })
  }
  return () => void dirs.delete(dir)
}
