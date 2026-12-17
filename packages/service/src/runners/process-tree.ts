// SPDX-License-Identifier: AGPL-3.0-only
// 给整个进程组（POSIX）或整棵进程树（Windows）发信号；做法的出处见 transport.ts 的文件头（DeepSeek Harness，MIT）。
// 进程要用 detached 起（POSIX 上自成进程组，pid 就是组号）。
import { spawnSync } from 'node:child_process'

/** 发信号与进程退出竞争，出错一律吞掉。 */
export function signalTree(pid: number, signal: NodeJS.Signals): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    return
  }
  try {
    process.kill(-pid, signal)
  } catch {
    // 进程组已经没了
  }
}
