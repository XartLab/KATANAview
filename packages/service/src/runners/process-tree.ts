// SPDX-License-Identifier: AGPL-3.0-only
// 给整个进程组（POSIX）或整棵进程树（Windows）发信号；做法的出处见 transport.ts 的文件头（DeepSeek Harness，MIT）。
// 进程要用 detached 起（POSIX 上自成进程组，pid 就是组号）。
import { spawnSync } from 'node:child_process'

/** 启动器退出后仍可探测 POSIX 进程组。Windows 的 taskkill 没有同样的查询能力。 */
export function treeAlive(pid: number): boolean | undefined {
  if (process.platform === 'win32') return undefined
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' ? false : undefined
  }
}

/** 发信号与进程退出竞争，出错一律吞掉。Windows 上返回整棵树是否都结束了（taskkill 全部成功才是 0）；POSIX 用 treeAlive 查，这里不返回。 */
export function signalTree(pid: number, signal: NodeJS.Signals): boolean | undefined {
  if (process.platform === 'win32') {
    return spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).status === 0
  }
  try {
    process.kill(-pid, signal)
  } catch {
    // 进程组已经没了
  }
  return undefined
}
