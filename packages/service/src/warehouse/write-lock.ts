// SPDX-License-Identifier: AGPL-3.0-only
// 数据目录的写权限：只来自「这个进程拿着写入锁（lock.ts）」，和仓库开没开成无关（#2374 审查：仓库打不开曾被当成能写）。
// 先开它，再开仓库；仓库、每日存档、日序列、盘中分钟序列、板块盘中快照、日线存档与缺失表、衍生品存档都问同一份，每次写的时候现问。
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { LockProblem } from '@katanaview/market/wire/trade-archive'
import { acquireLock, NoHardLinksError, type WarehouseLock } from './lock.ts'

/** 数据目录的写权限：held 现问有没有；write 持锁做一次写（放锁前等它做完），没有权限不做、返回 undefined。 */
export type WriteLock = {
  held(): boolean
  write<T>(task: () => Promise<T>): Promise<T | undefined>
}

/** 没有别的进程要让：不经服务直接用存档的地方。 */
export const ALWAYS_WRITABLE: WriteLock = { held: () => true, write: (task) => task() }

export type ProcessLock = WriteLock & {
  /** 没拿着锁的原因；别的进程占着、或已经拿着是 undefined。 */
  readonly problem: LockProblem | undefined
  /** 还没拿着时登记：拿到的那一刻调。 */
  onTaken(listener: () => void): void
  /** 不再接新的写，等在途的写和 before 做完，放锁。 */
  close(before?: () => Promise<void>): Promise<void>
}

/** 占着锁的进程退出后多久内接手：10 秒，只读一个几十字节的文件。 */
const TAKE_OVER_MS = 10_000

/** 拿写入锁；拿不到（被占着、或建锁出了任何错）就每隔一会儿再试，磁盘不支持硬链接的除外。不抛错，原因记日志，同一条只记一次。 */
export async function openWriteLock(
  path: string,
  options: { takeOverMs?: number; log?: (message: string, error?: unknown) => void } = {},
): Promise<ProcessLock> {
  let lock: WarehouseLock | null = null
  let problem: LockProblem | undefined
  let closing = false
  let said = ''
  let timer: ReturnType<typeof setInterval> | undefined
  const listeners: (() => void)[] = []
  const writes = new Set<Promise<unknown>>()
  /** 每隔一会儿试一次，结果没变的不重复记。 */
  const log = (message: string) => {
    if (message !== said) options.log?.(message)
    said = message
  }

  /** 试一次；回 true 是不用再试了（拿到了，或磁盘明确不支持硬链接）。 */
  const attempt = async (): Promise<boolean> => {
    let stop = false
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      lock = await acquireLock(path, log)
      problem = undefined
      if (!lock)
        log(`仓库的写入锁被别的进程占着，这个进程只读：${path}（确认没有别的本机服务开着的话，可以删掉这个文件）`)
    } catch (error) {
      const unsupported = error instanceof NoHardLinksError
      problem = unsupported ? 'no_hard_links' : 'lock_failed'
      stop = unsupported && !error.retryable
      log(
        unsupported
          ? error.message
          : `仓库的写入锁建不了，这个进程先只读，每隔一会儿再试：${path}（${String(error)}）`,
      )
    }
    if (!lock) return stop
    if (timer) log(`拿到了仓库的写入锁，从现在起由这个进程写：${path}`)
    for (const listener of listeners) listener()
    return true
  }

  let trying: Promise<void> | null = null
  if (!(await attempt())) {
    timer = setInterval(() => {
      trying ??= attempt().then((done) => {
        if (done) clearInterval(timer)
        trying = null
      })
    }, options.takeOverMs ?? TAKE_OVER_MS)
    timer.unref()
  }

  const held = () => lock !== null && !closing
  return {
    held,
    get problem() {
      return problem
    },
    async write<T>(task: () => Promise<T>) {
      // 判断与登记在同一步，关闭不会漏等。
      if (!held()) return undefined
      const run = task()
      const done = run.catch(() => {})
      writes.add(done)
      void done.then(() => writes.delete(done))
      return run
    },
    onTaken: (listener) => void listeners.push(listener),
    async close(before) {
      closing = true
      clearInterval(timer)
      await trying
      await Promise.all(writes)
      await before?.()
      await lock?.release()
    },
  }
}
